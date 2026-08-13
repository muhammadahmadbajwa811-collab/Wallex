-- Clear remaining Security Advisor warnings for delete_own_account.
-- App behavior unchanged: signed-in users can still delete their own account.
--
-- Approach: the RPC runs as the user (SECURITY INVOKER) and only deletes
-- their public rows. Deleting auth.users is done by a trigger that guests
-- and signed-in users cannot call as an RPC.

-- Trigger: when a profile row is deleted, remove the matching auth user.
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

-- RPC used by the app: no longer SECURITY DEFINER (that was the warning).
create or replace function public.delete_own_account()
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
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
  -- Last: deleting profile fires the trigger, which deletes auth.users
  delete from public.profiles where user_id = uid;
end;
$$;

revoke all on function public.delete_own_account() from public;
revoke all on function public.delete_own_account() from anon;
grant execute on function public.delete_own_account() to authenticated;
