-- Opt-in: count a loan or loan payment toward monthly spend/income.
-- Run in Supabase SQL Editor after schema_v22. Safe to re-run.

alter table public.expenses
  add column if not exists count_in_budget boolean not null default false;
