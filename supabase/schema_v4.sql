-- Expense Tracker V4: transaction time
-- Run after schema_v3.sql

alter table public.expenses
  add column if not exists spent_time text;

comment on column public.expenses.spent_time is 'Local time as HH:mm (24h), e.g. 14:30';

-- Optional backfill: leave null for older rows (app treats null as unknown)
