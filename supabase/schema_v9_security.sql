-- Security advisor hardening (run in SQL Editor)
-- Does not remove app features. Delete-account still works for signed-in users.

-- 1) Lock search_path on the RLS helper
create or replace function public.is_owner(uid uuid)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select auth.uid() = uid
$$;

revoke all on function public.is_owner(uuid) from public;
grant execute on function public.is_owner(uuid) to authenticated;

-- 2) Keep delete-account as SECURITY DEFINER (needed to delete auth.users),
--    but only signed-in users may call it. Guests cannot.
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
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
  delete from public.profiles where user_id = uid;

  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_own_account() from public;
revoke all on function public.delete_own_account() from anon;
grant execute on function public.delete_own_account() to authenticated;
