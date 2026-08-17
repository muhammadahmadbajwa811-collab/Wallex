-- Loan interest fixes: cap check, backfill paid interest, clamp accrued over cap.
-- Run in Supabase SQL Editor after schema_v18. Safe to re-run.

alter table public.loans drop constraint if exists loans_interest_cap_pct_range;
alter table public.loans
  add constraint loans_interest_cap_pct_range
  check (interest_cap_pct is null or (interest_cap_pct > 0 and interest_cap_pct <= 100));

update public.loans l
set interest_paid_total = coalesce((
  select round(sum(coalesce(p.interest_amount, 0))::numeric, 2)
  from public.loan_payments p
  where p.loan_id = l.id
), 0);

update public.loans
set accrued_interest = greatest(
  0,
  least(
    accrued_interest,
    round((amount * interest_cap_pct / 100.0) - interest_paid_total, 2)
  )
)
where interest_cap_pct is not null
  and interest_cap_pct > 0
  and (accrued_interest + interest_paid_total) > (amount * interest_cap_pct / 100.0);

update public.loans
set status = 'paid'
where status <> 'paid'
  and remaining <= 0
  and accrued_interest <= 0;
