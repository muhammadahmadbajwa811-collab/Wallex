-- Account holder name (child using a parent/sibling card, etc.)
-- Run in Supabase SQL Editor. Safe to re-run.

alter table public.accounts
  add column if not exists holder_name text;
