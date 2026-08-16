-- Loan integrity + Home ledger link.
-- Run in Supabase SQL Editor. Safe to re-run.

update public.loans
set remaining = amount
where remaining > amount;

alter table public.loans drop constraint if exists loans_remaining_lte_amount;
alter table public.loans
  add constraint loans_remaining_lte_amount check (remaining <= amount);

alter table public.expenses drop constraint if exists expenses_type_check;
alter table public.expenses
  add constraint expenses_type_check
  check (type in ('expense', 'income', 'transfer', 'loan'));

alter table public.expenses add column if not exists loan_id uuid references public.loans (id) on delete set null;

create index if not exists expenses_loan_id_idx on public.expenses (loan_id);
