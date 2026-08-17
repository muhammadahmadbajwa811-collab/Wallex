-- Optional loan interest (accrues after due date + grace).
-- Run in Supabase SQL Editor. Safe to re-run.

alter table public.loans add column if not exists interest_rate numeric(8, 4);
alter table public.loans add column if not exists interest_period text;
alter table public.loans drop constraint if exists loans_interest_period_check;
alter table public.loans
  add constraint loans_interest_period_check
  check (interest_period is null or interest_period in ('monthly', 'yearly'));

alter table public.loans add column if not exists interest_grace_days int not null default 0;
alter table public.loans
  add column if not exists accrued_interest numeric(14, 2) not null default 0;
alter table public.loans drop constraint if exists loans_accrued_interest_nonneg;
alter table public.loans
  add constraint loans_accrued_interest_nonneg check (accrued_interest >= 0);

alter table public.loans add column if not exists last_interest_calc date;

alter table public.loan_payments add column if not exists interest_amount numeric(14, 2) not null default 0;
alter table public.loan_payments add column if not exists principal_amount numeric(14, 2) not null default 0;
