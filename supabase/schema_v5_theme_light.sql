-- Default new profiles to light theme (existing rows keep their current theme).
alter table public.profiles
  alter column theme set default 'light';
