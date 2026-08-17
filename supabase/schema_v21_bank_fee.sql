-- Optional bank/wallet fee on transactions.
-- Run in Supabase SQL Editor. Safe to re-run.

alter table public.expenses add column if not exists fee_amount numeric(14, 2) not null default 0;
alter table public.expenses drop constraint if exists expenses_fee_amount_nonneg;
alter table public.expenses
  add constraint expenses_fee_amount_nonneg check (fee_amount >= 0);

alter table public.loan_payments add column if not exists fee_amount numeric(14, 2) not null default 0;
alter table public.loan_payments drop constraint if exists loan_payments_fee_amount_nonneg;
alter table public.loan_payments
  add constraint loan_payments_fee_amount_nonneg check (fee_amount >= 0);
