import type { Loan } from '@/types/expense';
import { adjustAccountBalance, assertSufficientFunds } from '@/lib/accounts';
import { cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';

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

/** Update loan details only (name, note, due date, linked account). Amount/remaining change via payments. */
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
  /** Outstanding balance; defaults to full amount. Use for past loans already partly paid. */
  remaining?: number;
  note?: string;
  due_date?: string | null;
  account_id?: string | null;
  /** When false, skip wallet balance change (past loans already settled outside the app). Default true. */
  adjustBalance?: boolean;
}): Promise<Loan> {
  const remaining = Number((input.remaining ?? input.amount).toFixed(2));
  if (remaining < 0 || remaining > input.amount) {
    throw new Error('Remaining must be between 0 and the original amount.');
  }
  const status: Loan['status'] =
    remaining <= 0 ? 'paid' : remaining < input.amount ? 'partial' : 'open';

  if (input.account_id && input.adjustBalance !== false && input.direction === 'lent') {
    await assertSufficientFunds(input.account_id, input.amount);
  }

  const { data, error } = await supabase
    .from('loans')
    .insert({
      user_id: input.userId,
      person_name: input.person_name.trim(),
      direction: input.direction,
      amount: input.amount,
      remaining,
      note: input.note?.trim() || null,
      due_date: input.due_date || null,
      account_id: input.account_id || null,
      status,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  // New loans: lent = money left account; borrowed = money entered account.
  // Past loans: do not adjust (money already moved before tracking in the app).
  if (input.account_id && input.adjustBalance !== false) {
    try {
      const delta = input.direction === 'lent' ? -input.amount : input.amount;
      await adjustAccountBalance(input.account_id, delta);
    } catch {
      // Keep the loan even if balance sync fails
    }
  }

  cacheInvalidate('loans');
  return mapLoan(data);
}

export async function addLoanPayment(input: {
  userId: string;
  loan: Loan;
  amount: number;
  account_id?: string | null;
  note?: string;
  paid_at: string;
}): Promise<void> {
  if (input.amount <= 0) throw new Error('Enter a valid amount.');
  if (input.amount > input.loan.remaining) {
    throw new Error('Payment cannot exceed remaining amount.');
  }
  if (!input.account_id) {
    throw new Error('Choose an account for this payment.');
  }
  if (input.loan.direction === 'borrowed') {
    await assertSufficientFunds(input.account_id, input.amount);
  }

  const { error: payError } = await supabase.from('loan_payments').insert({
    loan_id: input.loan.id,
    user_id: input.userId,
    amount: input.amount,
    account_id: input.account_id,
    note: input.note?.trim() || null,
    paid_at: input.paid_at,
  });
  if (payError) throw new Error(payError.message);

  const remaining = Number((input.loan.remaining - input.amount).toFixed(2));
  const status = remaining <= 0 ? 'paid' : 'partial';
  const { error } = await supabase
    .from('loans')
    .update({ remaining, status })
    .eq('id', input.loan.id);
  if (error) throw new Error(error.message);

  try {
    const delta = input.loan.direction === 'lent' ? input.amount : -input.amount;
    await adjustAccountBalance(input.account_id, delta);
  } catch {
    // Keep the payment even if balance sync fails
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
