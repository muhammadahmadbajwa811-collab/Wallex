import type { Loan } from '@/types/expense';
import { adjustAccountBalance } from '@/lib/accounts';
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
  return (data ?? []).map(mapLoan);
}

export async function createLoan(input: {
  userId: string;
  person_name: string;
  direction: 'lent' | 'borrowed';
  amount: number;
  note?: string;
  due_date?: string | null;
  account_id?: string | null;
}): Promise<Loan> {
  const { data, error } = await supabase
    .from('loans')
    .insert({
      user_id: input.userId,
      person_name: input.person_name.trim(),
      direction: input.direction,
      amount: input.amount,
      remaining: input.amount,
      note: input.note?.trim() || null,
      due_date: input.due_date || null,
      account_id: input.account_id || null,
      status: 'open',
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  // Adjust account: lent = money left account; borrowed = money entered account
  if (input.account_id) {
    const delta = input.direction === 'lent' ? -input.amount : input.amount;
    await adjustAccountBalance(input.account_id, delta);
  }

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

  const { error: payError } = await supabase.from('loan_payments').insert({
    loan_id: input.loan.id,
    user_id: input.userId,
    amount: input.amount,
    account_id: input.account_id || null,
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

  if (input.account_id) {
    // lent repaid => money comes back; borrowed repaid => money leaves
    const delta = input.loan.direction === 'lent' ? input.amount : -input.amount;
    await adjustAccountBalance(input.account_id, delta);
  }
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
