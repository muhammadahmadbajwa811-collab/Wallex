-- Loan UX/data improvements.
-- Run in Supabase SQL Editor. Safe to re-run.

alter table public.loans add column if not exists originated_at date;
update public.loans
set originated_at = created_at::date
where originated_at is null;
alter table public.loans alter column originated_at set default (timezone('utc', now()))::date;

alter table public.loans add column if not exists written_off boolean not null default false;
