-- Allow billing days 1–31 (short months clamp to last day in the app).
alter table public.recurring_rules
  drop constraint if exists recurring_rules_day_of_month_check;

alter table public.recurring_rules
  add constraint recurring_rules_day_of_month_check
  check (day_of_month between 1 and 31);
