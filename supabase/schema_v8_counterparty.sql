-- Counterparty (other person / bank) for expense & income statements
alter table public.expenses
  add column if not exists counterparty_name text;

alter table public.expenses
  add column if not exists counterparty_bank text;
