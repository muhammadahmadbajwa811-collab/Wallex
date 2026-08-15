-- Savings flag on a real account (parked money, not a second balance).
-- Run in Supabase SQL Editor. Safe to re-run.

alter table public.accounts
  add column if not exists is_savings boolean not null default false;
