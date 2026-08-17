-- Restore write-off amounts so a write-off can be undone.
-- Run in Supabase SQL Editor after schema_v19. Safe to re-run.

alter table public.loans add column if not exists written_off_principal numeric(14, 2) not null default 0;
alter table public.loans add column if not exists written_off_interest numeric(14, 2) not null default 0;
alter table public.loans drop constraint if exists loans_written_off_principal_nonneg;
alter table public.loans
  add constraint loans_written_off_principal_nonneg check (written_off_principal >= 0);
alter table public.loans drop constraint if exists loans_written_off_interest_nonneg;
alter table public.loans
  add constraint loans_written_off_interest_nonneg check (written_off_interest >= 0);
