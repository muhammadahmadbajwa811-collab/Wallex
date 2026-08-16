import {
  LOAN_BORROWED,
  LOAN_LENT,
  LOAN_RECEIVED,
  LOAN_REPAID,
} from '@/constants/Categories';
import { assertAccountUsable, assertSufficientFunds, roundMoney } from '@/lib/accounts';
import { createExpense, toDateInputValue } from '@/lib/expenses';
import { cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';
import type { Loan, LoanPayment } from '@/types/expense';

function mapLoan(row: Record<string, unknown>): Loan {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    person_name: String(row.person_name),
    direction: row.direction as Loan['direction'],
    amount: Number(row.amount),
    remaining: Number(row.remaining),
    note: row.note == null ? null : String(row.note),
    due_date: row.due_date == null ? null : String(row.due_date),
    account_id: row.account_id == null ? null : String(row.account_id),
    status: row.status as Loan['status'],
    created_at: String(row.created_at),
  };
}

function mapPayment(row: Record<string, unknown>): LoanPayment {
  return {
    id: String(row.id),
    loan_id: String(row.loan_id),
    user_id: String(row.user_id),
    amount: Number(row.amount),
    account_id: row.account_id == null ? null : String(row.account_id),
    note: row.note == null ? null : String(row.note),
    paid_at: String(row.paid_at),
    created_at: String(row.created_at),
  };
}

function nowHm() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function loanStatus(amount: number, remaining: number): Loan['status'] {
  if (remaining <= 0) return 'paid';
  if (remaining < amount) return 'partial';
  return 'open';
}

async function postLoanLedger(input: {
  userId: string;
  loanId: string;
  personName: string;
  accountId: string;
  amount: number;
  category: string;
  spentAt: string;
  note?: string | null;
}) {
  await createExpense(input.userId, {
    amount: roundMoney(input.amount),
    category: input.category,
    note: input.note?.trim() || `${input.category} · ${input.personName}`,
    spent_at: input.spentAt,
    spent_time: nowHm(),
    type: 'loan',
    account_id: input.accountId,
    counterparty_name: input.personName,
    loan_id: input.loanId,
  });
}

export async function listLoans(): Promise<Loan[]> {
  const { data, error } = await supabase
    .from('loans')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return cacheSet('loans', (data ?? []).map(mapLoan));
}

export async function getLoan(id: string): Promise<Loan | null> {
  const { data, error } = await supabase.from('loans').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapLoan(data) : null;
}

export async function listLoanPayments(loanId: string): Promise<LoanPayment[]> {
  const { data, error } = await supabase
    .from('loan_payments')
    .select('*')
    .eq('loan_id', loanId)
    .order('paid_at', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapPayment);
}

/** Update loan details only (name, note, due date, default linked account). Amount/remaining change via payments. */
export async function updateLoan(input: {
  id: string;
  person_name: string;
  note?: string | null;
  due_date?: string | null;
  account_id?: string | null;
}): Promise<void> {
  const person = input.person_name.trim();
  if (!person) throw new Error('Enter a person name.');

  const { error } = await supabase
    .from('loans')
    .update({
      person_name: person,
      note: input.note?.trim() || null,
      due_date: input.due_date || null,
      account_id: input.account_id || null,
    })
    .eq('id', input.id);
  if (error) throw new Error(error.message);
  cacheInvalidate('loans');
}

export async function createLoan(input: {
  userId: string;
  person_name: string;
  direction: 'lent' | 'borrowed';
  amount: number;
  remaining?: number;
  note?: string;
  due_date?: string | null;
  account_id?: string | null;
  /** When false, skip wallet + Home ledger (past loans already settled outside the app). */
  adjustBalance?: boolean;
}): Promise<Loan> {
  const person = input.person_name.trim();
  if (!person) throw new Error('Enter a person name.');
  const amount = roundMoney(input.amount);
  if (amount <= 0) throw new Error('Enter a valid amount.');
  const remaining = roundMoney(input.remaining ?? amount);
  if (remaining < 0 || remaining > amount) {
    throw new Error('Remaining must be between 0 and the original amount.');
  }
  if (!input.account_id) throw new Error('Choose an account linked to this loan.');

  const moveWallet = input.adjustBalance !== false;
  if (moveWallet) {
    await assertAccountUsable(input.account_id);
    if (input.direction === 'lent') {
      await assertSufficientFunds(input.account_id, amount);
    }
  }

  const status = loanStatus(amount, remaining);
  const { data, error } = await supabase
    .from('loans')
    .insert({
      user_id: input.userId,
      person_name: person,
      direction: input.direction,
      amount,
      remaining,
      note: input.note?.trim() || null,
      due_date: input.due_date || null,
      account_id: input.account_id,
      status,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  const loan = mapLoan(data);

  if (moveWallet) {
    try {
      await postLoanLedger({
        userId: input.userId,
        loanId: loan.id,
        personName: person,
        accountId: input.account_id,
        amount,
        category: input.direction === 'lent' ? LOAN_LENT : LOAN_BORROWED,
        spentAt: toDateInputValue(new Date()),
        note: input.note,
      });
    } catch (err) {
      await supabase.from('loans').delete().eq('id', loan.id);
      throw err;
    }
  }

  cacheInvalidate('loans');
  cacheInvalidate('expenses');
  return loan;
}

export async function addLoanPayment(input: {
  userId: string;
  loan: Loan;
  amount: number;
  account_id?: string | null;
  note?: string;
  paid_at: string;
}): Promise<void> {
  const amount = roundMoney(input.amount);
  if (amount <= 0) throw new Error('Enter a valid amount.');
  if (!input.account_id) {
    throw new Error('Choose an account for this payment.');
  }

  const fresh = await getLoan(input.loan.id);
  if (!fresh) throw new Error('Loan not found.');
  if (fresh.status === 'paid' || fresh.remaining <= 0) {
    throw new Error('This loan is already settled.');
  }
  if (amount > fresh.remaining) {
    throw new Error('Payment cannot exceed remaining amount.');
  }

  await assertAccountUsable(input.account_id);
  const moneyOut = fresh.direction === 'borrowed';
  if (moneyOut) {
    await assertSufficientFunds(input.account_id, amount);
  }

  const remaining = roundMoney(fresh.remaining - amount);
  const status = loanStatus(fresh.amount, remaining);
  const { data: locked, error: lockError } = await supabase
    .from('loans')
    .update({ remaining, status })
    .eq('id', fresh.id)
    .eq('remaining', fresh.remaining)
    .select('id');
  if (lockError) throw new Error(lockError.message);
  if (!locked?.length) {
    throw new Error('This loan was just updated. Try again.');
  }

  const { data: payment, error: payError } = await supabase
    .from('loan_payments')
    .insert({
      loan_id: fresh.id,
      user_id: input.userId,
      amount,
      account_id: input.account_id,
      note: input.note?.trim() || null,
      paid_at: input.paid_at,
    })
    .select('*')
    .single();
  if (payError || !payment) {
    await supabase
      .from('loans')
      .update({ remaining: fresh.remaining, status: fresh.status })
      .eq('id', fresh.id);
    throw new Error(payError?.message ?? 'Could not save the payment.');
  }

  try {
    await postLoanLedger({
      userId: input.userId,
      loanId: fresh.id,
      personName: fresh.person_name,
      accountId: input.account_id,
      amount,
      category: fresh.direction === 'lent' ? LOAN_RECEIVED : LOAN_REPAID,
      spentAt: input.paid_at,
      note: input.note,
    });
  } catch (err) {
    await supabase.from('loan_payments').delete().eq('id', payment.id);
    await supabase
      .from('loans')
      .update({ remaining: fresh.remaining, status: fresh.status })
      .eq('id', fresh.id);
    throw err;
  }

  cacheInvalidate('loans');
  cacheInvalidate('expenses');
}

/** Forgive remaining. Wallet does not change. Delete is blocked — use this instead. */
export async function writeOffLoan(id: string): Promise<void> {
  const loan = await getLoan(id);
  if (!loan) throw new Error('Loan not found.');
  if (loan.status === 'paid' || loan.remaining <= 0) {
    throw new Error('This loan is already settled.');
  }
  const { data, error } = await supabase
    .from('loans')
    .update({ remaining: 0, status: 'paid' })
    .eq('id', id)
    .eq('remaining', loan.remaining)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) {
    throw new Error('This loan was just updated. Try again.');
  }
  cacheInvalidate('loans');
}

export function loanTotals(loans: Loan[]) {
  const open = loans.filter((l) => l.status !== 'paid');
  const owedToMe = open
    .filter((l) => l.direction === 'lent')
    .reduce((s, l) => s + l.remaining, 0);
  const iOwe = open
    .filter((l) => l.direction === 'borrowed')
    .reduce((s, l) => s + l.remaining, 0);
  return { owedToMe, iOwe, net: owedToMe - iOwe };
}

/** Open loan whose due date is before today (calendar day). */
export function isLoanOverdue(loan: Pick<Loan, 'due_date' | 'status'>, today = toDateInputValue(new Date())) {
  if (loan.status === 'paid' || !loan.due_date) return false;
  return loan.due_date < today;
}
