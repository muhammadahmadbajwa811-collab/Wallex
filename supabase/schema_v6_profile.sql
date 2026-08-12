-- Profile avatars + self-serve account deletion
-- Run after schema_v5_theme_light.sql

alter table public.profiles
  add column if not exists avatar_path text;

-- Storage bucket for profile photos (private; app uses signed URLs)
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', false)
on conflict (id) do nothing;

drop policy if exists "avatars_upload" on storage.objects;
create policy "avatars_upload" on storage.objects
  for insert with check (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "avatars_update" on storage.objects;
create policy "avatars_update" on storage.objects
  for update using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "avatars_read" on storage.objects;
create policy "avatars_read" on storage.objects
  for select using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "avatars_delete" on storage.objects;
create policy "avatars_delete" on storage.objects
  for delete using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

-- Deletes the signed-in user's data and auth account.
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  delete from public.expenses where user_id = uid;
  delete from public.loan_payments where loan_id in (select id from public.loans where user_id = uid);
  delete from public.loans where user_id = uid;
  delete from public.accounts where user_id = uid;
  delete from public.budgets where user_id = uid;
  delete from public.recurring_rules where user_id = uid;
  delete from public.goals where user_id = uid;
  delete from public.financial_tasks where user_id = uid;
  delete from public.expense_drafts where user_id = uid;
  delete from public.profiles where user_id = uid;

  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_own_account() from public;
grant execute on function public.delete_own_account() to authenticated;
