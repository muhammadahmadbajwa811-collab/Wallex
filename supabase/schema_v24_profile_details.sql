-- Profile contact details (phone required in the app, age optional).
-- Run in Supabase SQL Editor after schema_v23. Safe to re-run.

alter table public.profiles
  add column if not exists phone text,
  add column if not exists age integer;

alter table public.profiles
  drop constraint if exists profiles_age_range;

alter table public.profiles
  add constraint profiles_age_range
  check (age is null or (age >= 13 and age <= 120));
