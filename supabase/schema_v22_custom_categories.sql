-- Custom categories synced on the profile (run after schema_v21_bank_fee.sql)

alter table public.profiles
  add column if not exists custom_categories jsonb default '[]'::jsonb;
