-- Wallet lifecycle rows (opened with 0, account closed) need amount 0.
-- Run in Supabase SQL Editor. Safe to re-run.

alter table public.expenses drop constraint if exists expenses_amount_check;
alter table public.expenses drop constraint if exists expenses_amount_nonnegative;

alter table public.expenses
  add constraint expenses_amount_nonnegative check (amount >= 0);
