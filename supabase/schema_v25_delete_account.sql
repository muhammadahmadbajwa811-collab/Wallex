-- Fix account deletion: auth.users was not removed, so deleted accounts could log in again.
--
-- Cause (schema_v10): delete_own_account ran as SECURITY INVOKER and deleted
-- public.profiles last. There was never a profiles DELETE RLS policy, so that
-- delete removed 0 rows, the auth-cleanup trigger never fired, and the RPC
-- still returned success.
--
-- Run this in the Supabase SQL Editor after prior migrations.

-- 1) Allow the signed-in user to delete their own profile row (RLS).
drop policy if exists "profiles_delete" on public.profiles;
create policy "profiles_delete" on public.profiles
  for delete using (auth.uid() = user_id);

-- 2) SECURITY DEFINER RPC that actually removes auth.users.
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  still_there boolean;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Related rows first (each block tolerates a missing table on older projects).
  begin
    delete from public.loan_payments where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.loan_payments
      where loan_id in (select id from public.loans where user_id = uid);
  exception when undefined_table then null;
  end;

  begin
    delete from public.expenses where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.loans where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.budgets where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.recurring_rules where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.goals where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.financial_tasks where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.expense_drafts where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.categories where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.accounts where user_id = uid;
  exception when undefined_table then null;
  end;

  begin
    delete from public.profiles where user_id = uid;
  exception when undefined_table then null;
  end;

  -- Storage objects under this user's folder (best-effort).
  begin
    delete from storage.objects
    where bucket_id in ('avatars', 'receipts')
      and (storage.foldername(name))[1] = uid::text;
  exception when others then
    null;
  end;

  -- Remove the auth identity so email/Google login cannot return.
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

-- 3) Keep / refresh the profile→auth trigger as a safety net.
create or replace function public.delete_auth_user_for_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.user_id is not null then
    delete from auth.users where id = old.user_id;
  end if;
  return old;
end;
$$;

revoke all on function public.delete_auth_user_for_profile() from public;
revoke all on function public.delete_auth_user_for_profile() from anon;
revoke all on function public.delete_auth_user_for_profile() from authenticated;

drop trigger if exists on_profile_deleted_delete_auth_user on public.profiles;
create trigger on_profile_deleted_delete_auth_user
  after delete on public.profiles
  for each row
  execute function public.delete_auth_user_for_profile();
