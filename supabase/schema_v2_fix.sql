-- Run this AFTER schema_v2.sql if anything is broken (policies, budgets unique, etc.)
-- Safe to re-run.

-- Fix budgets unique constraint: NULL categories don't uniquify in Postgres
alter table public.budgets drop constraint if exists budgets_user_id_month_key_category_key;
update public.budgets set category = '' where category is null;
alter table public.budgets alter column category set default '';
alter table public.budgets alter column category set not null;
alter table public.budgets drop constraint if exists budgets_user_month_category_unique;
alter table public.budgets add constraint budgets_user_month_category_unique unique (user_id, month_key, category);

-- Recreate policies safely (drop then create)
do $$ begin
  -- profiles
  drop policy if exists "profiles_select" on public.profiles;
  drop policy if exists "profiles_insert" on public.profiles;
  drop policy if exists "profiles_update" on public.profiles;
  create policy "profiles_select" on public.profiles for select using (auth.uid() = user_id);
  create policy "profiles_insert" on public.profiles for insert with check (auth.uid() = user_id);
  create policy "profiles_update" on public.profiles for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

  -- accounts
  drop policy if exists "accounts_select" on public.accounts;
  drop policy if exists "accounts_insert" on public.accounts;
  drop policy if exists "accounts_update" on public.accounts;
  drop policy if exists "accounts_delete" on public.accounts;
  create policy "accounts_select" on public.accounts for select using (auth.uid() = user_id);
  create policy "accounts_insert" on public.accounts for insert with check (auth.uid() = user_id);
  create policy "accounts_update" on public.accounts for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
  create policy "accounts_delete" on public.accounts for delete using (auth.uid() = user_id);

  -- budgets
  drop policy if exists "budgets_select" on public.budgets;
  drop policy if exists "budgets_insert" on public.budgets;
  drop policy if exists "budgets_update" on public.budgets;
  drop policy if exists "budgets_delete" on public.budgets;
  create policy "budgets_select" on public.budgets for select using (auth.uid() = user_id);
  create policy "budgets_insert" on public.budgets for insert with check (auth.uid() = user_id);
  create policy "budgets_update" on public.budgets for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
  create policy "budgets_delete" on public.budgets for delete using (auth.uid() = user_id);

  -- loans
  drop policy if exists "loans_select" on public.loans;
  drop policy if exists "loans_insert" on public.loans;
  drop policy if exists "loans_update" on public.loans;
  drop policy if exists "loans_delete" on public.loans;
  create policy "loans_select" on public.loans for select using (auth.uid() = user_id);
  create policy "loans_insert" on public.loans for insert with check (auth.uid() = user_id);
  create policy "loans_update" on public.loans for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
  create policy "loans_delete" on public.loans for delete using (auth.uid() = user_id);

  -- loan_payments
  drop policy if exists "loan_payments_select" on public.loan_payments;
  drop policy if exists "loan_payments_insert" on public.loan_payments;
  drop policy if exists "loan_payments_delete" on public.loan_payments;
  create policy "loan_payments_select" on public.loan_payments for select using (auth.uid() = user_id);
  create policy "loan_payments_insert" on public.loan_payments for insert with check (auth.uid() = user_id);
  create policy "loan_payments_delete" on public.loan_payments for delete using (auth.uid() = user_id);

  -- recurring
  drop policy if exists "recurring_select" on public.recurring_rules;
  drop policy if exists "recurring_insert" on public.recurring_rules;
  drop policy if exists "recurring_update" on public.recurring_rules;
  drop policy if exists "recurring_delete" on public.recurring_rules;
  create policy "recurring_select" on public.recurring_rules for select using (auth.uid() = user_id);
  create policy "recurring_insert" on public.recurring_rules for insert with check (auth.uid() = user_id);
  create policy "recurring_update" on public.recurring_rules for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
  create policy "recurring_delete" on public.recurring_rules for delete using (auth.uid() = user_id);

  -- categories
  drop policy if exists "categories_select" on public.categories;
  drop policy if exists "categories_insert" on public.categories;
  drop policy if exists "categories_update" on public.categories;
  drop policy if exists "categories_delete" on public.categories;
  create policy "categories_select" on public.categories for select using (auth.uid() = user_id);
  create policy "categories_insert" on public.categories for insert with check (auth.uid() = user_id);
  create policy "categories_update" on public.categories for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
  create policy "categories_delete" on public.categories for delete using (auth.uid() = user_id);

  -- drafts
  drop policy if exists "drafts_select" on public.expense_drafts;
  drop policy if exists "drafts_insert" on public.expense_drafts;
  drop policy if exists "drafts_delete" on public.expense_drafts;
  create policy "drafts_select" on public.expense_drafts for select using (auth.uid() = user_id);
  create policy "drafts_insert" on public.expense_drafts for insert with check (auth.uid() = user_id);
  create policy "drafts_delete" on public.expense_drafts for delete using (auth.uid() = user_id);
end $$;

-- Ensure expenses V2 columns exist
alter table public.expenses add column if not exists type text not null default 'expense';
alter table public.expenses add column if not exists account_id uuid references public.accounts (id) on delete set null;
alter table public.expenses add column if not exists to_account_id uuid references public.accounts (id) on delete set null;
alter table public.expenses add column if not exists receipt_path text;

-- Ensure expenses RLS still allows delete
drop policy if exists "Users can delete own expenses" on public.expenses;
create policy "Users can delete own expenses"
  on public.expenses for delete using (auth.uid() = user_id);

drop policy if exists "Users can update own expenses" on public.expenses;
create policy "Users can update own expenses"
  on public.expenses for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can select own expenses" on public.expenses;
create policy "Users can select own expenses"
  on public.expenses for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own expenses" on public.expenses;
create policy "Users can insert own expenses"
  on public.expenses for insert with check (auth.uid() = user_id);
