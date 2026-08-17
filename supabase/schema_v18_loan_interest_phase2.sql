-- Loan interest phase 2: cap, freeze, lifetime interest paid.
-- Run in Supabase SQL Editor. Safe to re-run.

alter table public.loans add column if not exists interest_cap_pct numeric(8, 4);
alter table public.loans add column if not exists interest_frozen boolean not null default false;
alter table public.loans add column if not exists interest_paid_total numeric(14, 2) not null default 0;
alter table public.loans drop constraint if exists loans_interest_paid_total_nonneg;
alter table public.loans
  add constraint loans_interest_paid_total_nonneg check (interest_paid_total >= 0);
