-- Wallex v1.2.0 Play Store Launch Security, RLS, Storage & Integrity Fixes
-- Safe to run multiple times (idempotent) in the Supabase SQL Editor.

-- 1) Fix missing UPDATE RLS policy + enforce cross-table loan_id ownership on loan_payments
drop policy if exists "loan_payments_insert" on public.loan_payments;
create policy "loan_payments_insert"
  on public.loan_payments for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.loans l
      where l.id = loan_id and l.user_id = auth.uid()
    )
  );

drop policy if exists "loan_payments_update" on public.loan_payments;
create policy "loan_payments_update"
  on public.loan_payments for update
  to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.loans l
      where l.id = loan_id and l.user_id = auth.uid()
    )
  );

-- 2) Fix missing UPDATE RLS policy on storage.objects for receipts upsert + explicit WITH CHECK on avatars
drop policy if exists "receipts_update" on storage.objects;
create policy "receipts_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'receipts' and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'receipts' and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "avatars_update" on storage.objects;
create policy "avatars_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

-- 3) Restrict avatars & receipts buckets to safe image MIME types and 5 MB max file size
update storage.buckets
set
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
where id in ('avatars', 'receipts');

-- 4) Align numeric precision on expenses.amount & recurring_rules.amount to numeric(14, 2)
alter table public.expenses alter column amount type numeric(14, 2);
alter table public.recurring_rules alter column amount type numeric(14, 2);

-- 5) Prevent accidental auth.users deletion when clearing/updating profiles:
--    Drop the dangerous AFTER DELETE trigger and profiles_delete RLS policy, keeping
--    delete_own_account() as the single explicit self-serve account deletion RPC.
drop trigger if exists on_profile_deleted_delete_auth_user on public.profiles;
drop function if exists public.delete_auth_user_for_profile();
drop policy if exists "profiles_delete" on public.profiles;

-- Drop unused helper function if still present
drop function if exists public.is_owner(uuid);

-- Harden delete_own_account() with empty search_path (all tables fully schema-qualified).
-- Note: S3 Storage objects in 'avatars' and 'receipts' are removed via the Supabase Storage API
-- by the client before calling this RPC (direct SQL DELETE on storage.objects is blocked by Supabase).
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  still_there boolean := false;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  begin delete from public.loan_payments where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.expenses where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.loans where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.budgets where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.recurring_rules where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.goals where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.financial_tasks where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.expense_drafts where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.categories where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.accounts where user_id = uid; exception when undefined_table then null; end;
  begin delete from public.profiles where user_id = uid; exception when undefined_table then null; end;

  delete from auth.users where id = uid;

  select exists(select 1 from auth.users where id = uid) into still_there;
  if still_there then
    raise exception 'Account auth row could not be deleted. Contact support.';
  end if;
end;
$$;

revoke all on function public.delete_own_account() from public;
revoke all on function public.delete_own_account() from anon;
grant execute on function public.delete_own_account() to authenticated;

-- 6) Missing performance indexes on hot RLS & FK columns
create index if not exists loan_payments_user_id_idx on public.loan_payments (user_id);
create index if not exists loan_payments_loan_id_idx on public.loan_payments (loan_id);
create index if not exists recurring_rules_user_id_idx on public.recurring_rules (user_id);
create index if not exists expenses_account_id_idx on public.expenses (account_id) where account_id is not null;
create index if not exists expenses_to_account_id_idx on public.expenses (to_account_id) where to_account_id is not null;
create index if not exists loans_account_id_idx on public.loans (account_id) where account_id is not null;

-- 7) Sanitize & add lightweight financial integrity checks
update public.loans set interest_cap_pct = null where interest_cap_pct is not null and interest_cap_pct <= 0;
update public.loans set interest_cap_pct = 100 where interest_cap_pct is not null and interest_cap_pct > 100;
update public.loans set interest_rate = null where interest_rate is not null and (interest_rate <= 0 or interest_rate > 100);
update public.loans set interest_grace_days = 0 where interest_grace_days is null or interest_grace_days < 0;
update public.loans set interest_grace_days = 365 where interest_grace_days > 365;
update public.loans set originated_at = coalesce(originated_at, (created_at at time zone 'utc')::date) where originated_at is null;
update public.profiles set custom_categories = '[]'::jsonb where custom_categories is null or jsonb_typeof(custom_categories) <> 'array';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'loans_interest_rate_range') then
    alter table public.loans add constraint loans_interest_rate_range
      check (interest_rate is null or (interest_rate > 0 and interest_rate <= 100));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'loans_grace_days_range') then
    alter table public.loans add constraint loans_grace_days_range
      check (interest_grace_days >= 0 and interest_grace_days <= 365);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'loan_payments_split_nonneg') then
    alter table public.loan_payments add constraint loan_payments_split_nonneg
      check (coalesce(interest_amount, 0) >= 0 and coalesce(principal_amount, 0) >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_custom_categories_array') then
    alter table public.profiles add constraint profiles_custom_categories_array
      check (custom_categories is null or jsonb_typeof(custom_categories) = 'array');
  end if;
end $$;
