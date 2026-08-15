-- Optional custom icon for Other / Custom accounts.
-- Run in Supabase SQL Editor. Safe to re-run.
-- Icons are stored in the existing avatars bucket.

alter table public.accounts
  add column if not exists icon_path text;
