-- Expense Tracker V2 schema
-- Run this in Supabase SQL Editor (after schema.sql, or on a fresh project).

create extension if not exists "pgcrypto";

-- Profiles / settings
create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  currency text not null default 'PKR',
  onboarding_done boolean not null default false,
  notify_daily boolean not null default false,
  notify_budget boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- Accounts (banks, wallets, cash, custom)
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  kind text not null default 'bank' check (kind in ('bank', 'wallet', 'cash', 'custom')),
  balance numeric(14, 2) not null default 0,
  is_archived boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists accounts_user_id_idx on public.accounts (user_id);

-- Custom categories
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  color text not null default '#0F766E',
  icon text not null default 'tag',
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, name)
);

-- Extend expenses for V2
alter table public.expenses add column if not exists type text not null default 'expense';
alter table public.expenses add column if not exists account_id uuid references public.accounts (id) on delete set null;
alter table public.expenses add column if not exists to_account_id uuid references public.accounts (id) on delete set null;
alter table public.expenses add column if not exists receipt_path text;

do $$ begin
  alter table public.expenses drop constraint if exists expenses_type_check;
  alter table public.expenses add constraint expenses_type_check
    check (type in ('expense', 'income', 'transfer'));
exception when others then null;
end $$;

-- Monthly budgets (null category_id = overall monthly budget)
create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  month_key text not null,
  amount numeric(14, 2) not null check (amount > 0),
  category text,
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, month_key, category)
);

-- Loans
create table if not exists public.loans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  person_name text not null,
  direction text not null check (direction in ('lent', 'borrowed')),
  amount numeric(14, 2) not null check (amount > 0),
  remaining numeric(14, 2) not null check (remaining >= 0),
  note text,
  due_date date,
  account_id uuid references public.accounts (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'partial', 'paid')),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists loans_user_id_idx on public.loans (user_id);

create table if not exists public.loan_payments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0),
  paid_at date not null default (timezone('utc', now()))::date,
  account_id uuid references public.accounts (id) on delete set null,
  note text,
  created_at timestamptz not null default timezone('utc', now())
);

-- Recurring rules
create table if not exists public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  amount numeric(12, 2) not null check (amount > 0),
  category text not null,
  account_id uuid references public.accounts (id) on delete set null,
  type text not null default 'expense' check (type in ('expense', 'income')),
  day_of_month int not null default 1 check (day_of_month between 1 and 28),
  active boolean not null default true,
  last_generated_month text,
  created_at timestamptz not null default timezone('utc', now())
);

-- Offline draft sync helper is client-side; optional cloud drafts:
create table if not exists public.expense_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default timezone('utc', now())
);

-- RLS helper
create or replace function public.is_owner(uid uuid)
returns boolean language sql stable as $$
  select auth.uid() = uid
$$;

alter table public.profiles enable row level security;
alter table public.accounts enable row level security;
alter table public.categories enable row level security;
alter table public.budgets enable row level security;
alter table public.loans enable row level security;
alter table public.loan_payments enable row level security;
alter table public.recurring_rules enable row level security;
alter table public.expense_drafts enable row level security;

-- Profiles policies
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select using (auth.uid() = user_id);
drop policy if exists "profiles_upsert" on public.profiles;
create policy "profiles_insert" on public.profiles for insert with check (auth.uid() = user_id);
drop policy if exists "profiles_update" on public.profiles;
create policy "profiles_update" on public.profiles for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Generic owner policies
drop policy if exists "accounts_all" on public.accounts;
create policy "accounts_select" on public.accounts for select using (auth.uid() = user_id);
create policy "accounts_insert" on public.accounts for insert with check (auth.uid() = user_id);
create policy "accounts_update" on public.accounts for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "accounts_delete" on public.accounts for delete using (auth.uid() = user_id);

drop policy if exists "categories_select" on public.categories;
create policy "categories_select" on public.categories for select using (auth.uid() = user_id);
create policy "categories_insert" on public.categories for insert with check (auth.uid() = user_id);
create policy "categories_update" on public.categories for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "categories_delete" on public.categories for delete using (auth.uid() = user_id);

create policy "budgets_select" on public.budgets for select using (auth.uid() = user_id);
create policy "budgets_insert" on public.budgets for insert with check (auth.uid() = user_id);
create policy "budgets_update" on public.budgets for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "budgets_delete" on public.budgets for delete using (auth.uid() = user_id);

create policy "loans_select" on public.loans for select using (auth.uid() = user_id);
create policy "loans_insert" on public.loans for insert with check (auth.uid() = user_id);
create policy "loans_update" on public.loans for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "loans_delete" on public.loans for delete using (auth.uid() = user_id);

create policy "loan_payments_select" on public.loan_payments for select using (auth.uid() = user_id);
create policy "loan_payments_insert" on public.loan_payments for insert with check (auth.uid() = user_id);
create policy "loan_payments_delete" on public.loan_payments for delete using (auth.uid() = user_id);

create policy "recurring_select" on public.recurring_rules for select using (auth.uid() = user_id);
create policy "recurring_insert" on public.recurring_rules for insert with check (auth.uid() = user_id);
create policy "recurring_update" on public.recurring_rules for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "recurring_delete" on public.recurring_rules for delete using (auth.uid() = user_id);

create policy "drafts_select" on public.expense_drafts for select using (auth.uid() = user_id);
create policy "drafts_insert" on public.expense_drafts for insert with check (auth.uid() = user_id);
create policy "drafts_delete" on public.expense_drafts for delete using (auth.uid() = user_id);

-- Storage bucket for receipts (run in SQL; also create bucket in Dashboard if needed)
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do nothing;

drop policy if exists "receipts_upload" on storage.objects;
create policy "receipts_upload" on storage.objects
  for insert with check (bucket_id = 'receipts' and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "receipts_read" on storage.objects;
create policy "receipts_read" on storage.objects
  for select using (bucket_id = 'receipts' and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "receipts_delete" on storage.objects;
create policy "receipts_delete" on storage.objects
  for delete using (bucket_id = 'receipts' and auth.uid()::text = (storage.foldername(name))[1]);
