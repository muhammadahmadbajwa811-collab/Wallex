import {
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';

import { BANK_FEE, isAccountLifecycleCategory, isBalanceAdjustmentCategory, isLoanLedgerCategory, isLoanMoneyInCategory } from '@/constants/Categories';
import { applyBalanceMoves, assertAccountUsable, assertSufficientFunds, roundMoney } from '@/lib/accounts';
import { cacheFindByPrefix, cacheGet, cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';
import type { Expense, ExpenseInsert, ExpenseUpdate, TxType } from '@/types/expense';

function mapExpense(row: Record<string, unknown>): Expense {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    amount: Number(row.amount),
    category: String(row.category),
    note: row.note == null ? null : String(row.note),
    spent_at: String(row.spent_at),
    spent_time: row.spent_time == null ? null : String(row.spent_time).slice(0, 5),
    created_at: String(row.created_at),
    type: (row.type as TxType) || 'expense',
    account_id: row.account_id == null ? null : String(row.account_id),
    to_account_id: row.to_account_id == null ? null : String(row.to_account_id),
    receipt_path: row.receipt_path == null ? null : String(row.receipt_path),
    counterparty_name: row.counterparty_name == null ? null : String(row.counterparty_name),
    counterparty_bank: row.counterparty_bank == null ? null : String(row.counterparty_bank),
    loan_id: row.loan_id == null ? null : String(row.loan_id),
    fee_amount: Number(row.fee_amount ?? 0),
  };
}

/** Statement-style description: note + from/to parties when present. */
export function formatTransactionDescription(
  item: Expense,
  accountNames: Record<string, string> = {},
  savingsIds: Record<string, boolean> = {}
): string {
  const note = item.note?.trim() || item.category;
  const myAccount =
    item.account_id && accountNames[item.account_id] ? accountNames[item.account_id] : null;
  const otherName = item.counterparty_name?.trim() || null;
  const otherBank = item.counterparty_bank?.trim() || null;
  const other =
    otherName && otherBank
      ? `${otherName} (${otherBank})`
      : otherName || otherBank || null;

  const type = item.type ?? 'expense';
  if (isBalanceAdjustmentCategory(item.category)) {
    const parts = [item.note?.trim() || item.category];
    if (myAccount) parts.push(myAccount);
    return parts.join(' · ');
  }
  if (type === 'loan' || isLoanLedgerCategory(item.category)) {
    const parts = [item.note?.trim() || item.category];
    if (otherName) parts.push(otherName);
    if (myAccount) parts.push(myAccount);
    return parts.join(' · ');
  }
  const parts: string[] = [note];

  if (type === 'income') {
    if (other) parts.push(`From: ${other}`);
    if (myAccount) parts.push(`To: ${myAccount}`);
  } else if (type === 'expense') {
    if (myAccount) parts.push(`From: ${myAccount}`);
    if (other) parts.push(`To: ${other}`);
  } else if (type === 'transfer') {
    if (item.category === 'Account opened' || item.category === 'Account closed') {
      return item.note?.trim() || item.category;
    }
    const toName =
      item.to_account_id && accountNames[item.to_account_id]
        ? accountNames[item.to_account_id]
        : null;
    if (myAccount) parts.push(`From: ${myAccount}`);
    if (toName) parts.push(`To: ${toName}`);
    const fromSav = Boolean(item.account_id && savingsIds[item.account_id]);
    const toSav = Boolean(item.to_account_id && savingsIds[item.to_account_id]);
    const noteLower = note.toLowerCase();
    if (!fromSav && toSav && !noteLower.includes('saved')) parts.push('Saved');
  if (fromSav && !toSav && !noteLower.includes('used savings')) parts.push('Used savings');
  }

  const fee = Number(item.fee_amount ?? 0);
  if (fee > 0) parts.push(`Fee ${fee}`);

  return parts.join(' · ');
}

export async function listExpenses(limit = 150): Promise<Expense[]> {
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .order('spent_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);
  return cacheSet(`expenses:recent:${limit}`, (data ?? []).map(mapExpense));
}

/** Full ledger for backups. Not cached. */
export async function listAllExpenses(max = 10000): Promise<Expense[]> {
  const pageSize = 1000;
  const all: Expense[] = [];
  let from = 0;
  while (all.length < max) {
    const to = Math.min(from + pageSize - 1, max - 1);
    const { data, error } = await supabase
      .from('expenses')
      .select('*')
      .order('spent_at', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw new Error(error.message);
    const rows = (data ?? []).map(mapExpense);
    all.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

export async function listExpensesInRange(startDate: string, endDate: string): Promise<Expense[]> {
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .gte('spent_at', startDate)
    .lte('spent_at', endDate)
    .order('spent_at', { ascending: true });

  if (error) throw new Error(error.message);
  return cacheSet(`expenses:${startDate}:${endDate}`, (data ?? []).map(mapExpense));
}

/** Instant paint from a previous fetch. Still refresh with listExpensesInRange. */
export function peekCachedExpensesInRange(startDate: string, endDate: string): Expense[] | undefined {
  const exact = cacheGet<Expense[]>(`expenses:${startDate}:${endDate}`);
  if (exact) return exact;
  const isDate = /^\d{4}-\d{2}-\d{2}$/;
  for (const [key, value] of cacheFindByPrefix('expenses')) {
    const parts = key.split(':');
    if (parts.length !== 3 || !isDate.test(parts[1]) || !isDate.test(parts[2])) continue;
    if (parts[1] <= startDate && parts[2] >= endDate && Array.isArray(value)) {
      return (value as Expense[]).filter(
        (row) => row.spent_at >= startDate && row.spent_at <= endDate
      );
    }
  }
  return undefined;
}

/** Recent ledger rows linked to an account (as source or transfer destination). */
export async function listExpensesForAccount(accountId: string, limit = 12): Promise<Expense[]> {
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .or(`account_id.eq.${accountId},to_account_id.eq.${accountId}`)
    .order('spent_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return cacheSet(`expenses:account:${accountId}:${limit}`, (data ?? []).map(mapExpense));
}

export async function searchExpenses(input: {
  query?: string;
  category?: string;
  type?: TxType | 'all';
  startDate?: string;
  endDate?: string;
}): Promise<Expense[]> {
  let q = supabase.from('expenses').select('*').order('spent_at', { ascending: false });
  if (input.category) q = q.eq('category', input.category);
  // Loan ledger may fall back to expense/income if type=loan is not in DB yet.
  if (input.type && input.type !== 'all' && input.type !== 'loan') q = q.eq('type', input.type);
  if (input.startDate) q = q.gte('spent_at', input.startDate);
  if (input.endDate) q = q.lte('spent_at', input.endDate);
  const { data, error } = await q.limit(300);
  if (error) throw new Error(error.message);
  let rows = (data ?? []).map(mapExpense);
  if (input.type === 'loan') {
    rows = rows.filter((r) => isLoanLedgerTx(r));
  }
  if (input.query?.trim()) {
    const needle = input.query.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.category.toLowerCase().includes(needle) ||
        (r.note ?? '').toLowerCase().includes(needle) ||
        (r.counterparty_name ?? '').toLowerCase().includes(needle) ||
        (r.counterparty_bank ?? '').toLowerCase().includes(needle) ||
        String(r.amount).includes(needle)
    );
  }
  return rows;
}

export async function getExpense(id: string): Promise<Expense | null> {
  const { data, error } = await supabase.from('expenses').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapExpense(data) : null;
}

function addDelta(map: Map<string, number>, accountId: string | null | undefined, delta: number) {
  if (!accountId || !delta) return;
  map.set(accountId, roundMoney((map.get(accountId) ?? 0) + delta));
}

function ledgerDeltas(row: {
  type?: TxType;
  amount: number;
  account_id?: string | null;
  to_account_id?: string | null;
  category?: string;
  fee_amount?: number | null;
}): Map<string, number> {
  const map = new Map<string, number>();
  const type = row.type ?? 'expense';
  const amount = roundMoney(row.amount);
  const fee = roundMoney(row.fee_amount ?? 0);
  const category = row.category ?? '';
  if (type === 'loan' || isLoanLedgerCategory(category)) {
    if (isLoanMoneyInCategory(category)) addDelta(map, row.account_id, amount);
    else addDelta(map, row.account_id, -amount);
    return map;
  }
  if (type === 'transfer') {
    // Opening/closing records are transfers with no destination — they must not move money.
    if (row.account_id && row.to_account_id) {
      addDelta(map, row.account_id, -(amount + fee));
      addDelta(map, row.to_account_id, amount);
    }
    return map;
  }
  if (type === 'expense') addDelta(map, row.account_id, -(amount + fee));
  if (type === 'income') addDelta(map, row.account_id, amount - fee);
  return map;
}

function movesFromDeltas(map: Map<string, number>): { id: string; delta: number }[] {
  return [...map.entries()].map(([id, delta]) => ({ id, delta }));
}

async function assertLedgerAffordable(
  existing: Expense | null,
  next: {
    type?: TxType;
    amount: number;
    account_id?: string | null;
    to_account_id?: string | null;
    category?: string;
    fee_amount?: number | null;
  }
) {
  const net = new Map<string, number>();
  if (existing) {
    for (const [id, delta] of ledgerDeltas(existing)) {
      addDelta(net, id, -delta);
    }
  }
  for (const [id, delta] of ledgerDeltas(next)) {
    addDelta(net, id, delta);
  }
  for (const [id, delta] of net) {
    if (Math.abs(delta) < 0.001) continue;
    await assertAccountUsable(id);
    if (delta < -0.001) {
      await assertSufficientFunds(id, -delta);
    }
  }
}

export async function createExpense(userId: string, input: ExpenseInsert): Promise<Expense> {
  const type = input.type ?? 'expense';
  if ((type === 'expense' || type === 'income' || type === 'loan') && !input.account_id) {
    throw new Error('Select an account. Every transaction must belong to an account.');
  }
  if (
    type === 'transfer' &&
    input.account_id &&
    input.to_account_id &&
    input.account_id === input.to_account_id
  ) {
    throw new Error('You cannot transfer from an account to the same account.');
  }
  await assertLedgerAffordable(null, {
    type,
    amount: input.amount,
    account_id: input.account_id,
    to_account_id: input.to_account_id,
    category: input.category,
    fee_amount: input.fee_amount,
  });
  const feeAmount = roundMoney(input.fee_amount ?? 0);
  if (feeAmount < 0) throw new Error('Fee cannot be negative.');
  if (type === 'income' && feeAmount >= roundMoney(input.amount)) {
    throw new Error('Fee must be less than the amount they sent.');
  }
  const baseRow: Record<string, unknown> = {
    user_id: userId,
    amount: input.amount,
    category: input.category,
    note: input.note?.trim() || null,
    spent_at: input.spent_at,
    type,
    account_id: input.account_id || null,
    to_account_id: input.to_account_id || null,
    receipt_path: input.receipt_path || null,
    counterparty_name: input.counterparty_name?.trim() || null,
    counterparty_bank: input.counterparty_bank?.trim() || null,
    loan_id: input.loan_id || null,
    fee_amount: feeAmount,
  };

  const undo = await applyBalanceMoves(
    movesFromDeltas(
      ledgerDeltas({
        type,
        amount: input.amount,
        account_id: input.account_id,
        to_account_id: input.to_account_id,
        category: input.category,
        fee_amount: feeAmount,
      })
    )
  );

  let data: Record<string, unknown> | null = null;
  let error: { message: string } | null = null;

  try {
    const payload: Record<string, unknown> = {
      ...baseRow,
      spent_time: input.spent_time || null,
    };
    let result = await supabase.from('expenses').insert(payload).select('*').single();
    let message = result.error?.message ?? '';

    if (result.error && /loan_id/i.test(message)) {
      delete payload.loan_id;
      result = await supabase.from('expenses').insert(payload).select('*').single();
      message = result.error?.message ?? '';
    }
    if (result.error && /fee_amount/i.test(message)) {
      delete payload.fee_amount;
      result = await supabase.from('expenses').insert(payload).select('*').single();
      message = result.error?.message ?? '';
    }
    if (result.error && /spent_time|counterparty_name|counterparty_bank/i.test(message)) {
      if (/counterparty_name|counterparty_bank/i.test(message)) {
        delete payload.counterparty_name;
        delete payload.counterparty_bank;
      }
      if (/spent_time/i.test(message)) delete payload.spent_time;
      result = await supabase.from('expenses').insert(payload).select('*').single();
      message = result.error?.message ?? '';
    }
    if (
      result.error &&
      payload.type === 'loan' &&
      /type|check/i.test(message)
    ) {
      payload.type = isLoanMoneyInCategory(String(payload.category ?? '')) ? 'income' : 'expense';
      result = await supabase.from('expenses').insert(payload).select('*').single();
    }

    data = result.data as Record<string, unknown> | null;
    error = result.error;
    if (error && /expenses_type_check|loan/i.test(error.message)) {
      throw new Error(
        'Loan transactions need a database update. Run schema_v15_loans.sql in the Supabase SQL Editor, then try again.'
      );
    }
    if (error) throw new Error(error.message);
    if (!data) throw new Error('Failed to create expense');
  } catch (err) {
    await undo();
    throw err;
  }

  cacheInvalidate('expenses');
  return mapExpense(data);
}

/** Fee-only charge when a send failed or a bank kept money with no transfer. */
export async function recordBankCharge(input: {
  userId: string;
  accountId: string;
  amount: number;
  note?: string;
  spent_at: string;
}): Promise<Expense> {
  const amount = roundMoney(input.amount);
  if (amount <= 0) throw new Error('Enter a fee greater than 0.');
  return createExpense(input.userId, {
    amount,
    category: BANK_FEE,
    note: input.note?.trim() || 'Bank fee',
    spent_at: input.spent_at,
    type: 'expense',
    account_id: input.accountId,
  });
}

export async function updateExpense(id: string, input: ExpenseUpdate): Promise<Expense> {
  const existing = await getExpense(id);
  if (!existing) throw new Error('Expense not found');
  if (
    existing.type === 'transfer' ||
    existing.type === 'loan' ||
    isAccountLifecycleCategory(existing.category) ||
    isBalanceAdjustmentCategory(existing.category) ||
    isLoanLedgerCategory(existing.category)
  ) {
    throw new Error('This record cannot be edited. Manage loans in the Loans tab.');
  }
  if (!existing.account_id) {
    throw new Error(
      'This old transaction has no account. Delete it instead — saving it would change a wallet that never recorded it.'
    );
  }

  const next = {
    type: input.type ?? existing.type,
    amount: input.amount ?? existing.amount,
    account_id: input.account_id !== undefined ? input.account_id : existing.account_id,
    to_account_id: input.to_account_id !== undefined ? input.to_account_id : existing.to_account_id,
    category: input.category ?? existing.category,
    fee_amount: input.fee_amount !== undefined ? input.fee_amount : existing.fee_amount,
  };
  const nextFee = roundMoney(next.fee_amount ?? 0);
  if (nextFee < 0) throw new Error('Fee cannot be negative.');
  if (next.type === 'income' && nextFee >= roundMoney(next.amount)) {
    throw new Error('Fee must be less than the amount they sent.');
  }
  if (
    next.type === 'transfer' &&
    next.account_id &&
    next.to_account_id &&
    next.account_id === next.to_account_id
  ) {
    throw new Error('You cannot transfer from an account to the same account.');
  }
  await assertLedgerAffordable(existing, next);

  const net = new Map<string, number>();
  for (const [accountId, delta] of ledgerDeltas(existing)) {
    addDelta(net, accountId, -delta);
  }
  for (const [accountId, delta] of ledgerDeltas(next)) {
    addDelta(net, accountId, delta);
  }
  const undo = await applyBalanceMoves(movesFromDeltas(net));

  const payload: Record<string, unknown> = {};
  if (input.amount != null) payload.amount = input.amount;
  if (input.category != null) payload.category = input.category;
  if (input.note !== undefined) payload.note = input.note?.trim() || null;
  if (input.spent_at != null) payload.spent_at = input.spent_at;
  if (input.spent_time !== undefined) payload.spent_time = input.spent_time || null;
  if (input.type != null) payload.type = input.type;
  if (input.account_id !== undefined) payload.account_id = input.account_id;
  if (input.to_account_id !== undefined) payload.to_account_id = input.to_account_id;
  if (input.receipt_path !== undefined) payload.receipt_path = input.receipt_path;
  if (input.counterparty_name !== undefined) {
    payload.counterparty_name = input.counterparty_name?.trim() || null;
  }
  if (input.counterparty_bank !== undefined) {
    payload.counterparty_bank = input.counterparty_bank?.trim() || null;
  }
  if (input.fee_amount !== undefined) payload.fee_amount = roundMoney(input.fee_amount ?? 0);

  let data: Record<string, unknown> | null = null;
  let error: { message: string } | null = null;

  try {
    const first = await supabase.from('expenses').update(payload).eq('id', id).select('*').single();
    if (
      first.error &&
      /spent_time|counterparty_name|counterparty_bank|fee_amount/i.test(first.error.message)
    ) {
      if (/spent_time/i.test(first.error.message)) delete payload.spent_time;
      if (/counterparty_name|counterparty_bank/i.test(first.error.message)) {
        delete payload.counterparty_name;
        delete payload.counterparty_bank;
      }
      if (/fee_amount/i.test(first.error.message)) delete payload.fee_amount;
      const retry = await supabase.from('expenses').update(payload).eq('id', id).select('*').single();
      data = retry.data as Record<string, unknown> | null;
      error = retry.error;
    } else {
      data = first.data as Record<string, unknown> | null;
      error = first.error;
    }

    if (error) throw new Error(error.message);
    if (!data) throw new Error('Failed to update expense');
  } catch (err) {
    await undo();
    throw err;
  }

  cacheInvalidate('expenses');
  return mapExpense(data);
}

export async function deleteExpense(id: string): Promise<void> {
  const existing = await getExpense(id);
  if (
    existing &&
    (existing.type === 'loan' || isLoanLedgerCategory(existing.category))
  ) {
    throw new Error('Loan records are managed in the Loans tab and cannot be deleted here.');
  }
  const reverseMoves = existing
    ? movesFromDeltas(
        ledgerDeltas({
          type: existing.type,
          amount: existing.amount,
          account_id: existing.account_id,
          to_account_id: existing.to_account_id,
        })
      ).map((move) => ({ id: move.id, delta: -move.delta }))
    : [];
  const undo = await applyBalanceMoves(reverseMoves, { allowArchived: true, allowMissing: true });

  try {
    const { data, error } = await supabase.from('expenses').delete().eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) {
      throw new Error(
        'Could not delete this transaction. It may already be gone, or you may not have permission.'
      );
    }
  } catch (err) {
    await undo();
    throw err;
  }
  cacheInvalidate('expenses');
}

export function onlyExpenses(rows: Expense[]) {
  return rows.filter(
    (r) =>
      (r.type ?? 'expense') === 'expense' &&
      !isBalanceAdjustmentCategory(r.category) &&
      !isLoanLedgerCategory(r.category)
  );
}

export function onlyIncome(rows: Expense[]) {
  return rows.filter(
    (r) =>
      r.type === 'income' &&
      !isBalanceAdjustmentCategory(r.category) &&
      !isLoanLedgerCategory(r.category)
  );
}

export function isLoanLedgerTx(item: { type?: string; category: string; loan_id?: string | null }) {
  return item.type === 'loan' || isLoanLedgerCategory(item.category);
}

export function transactionScreen(item: Expense): {
  pathname: '/loan-form' | '/expense-form';
  params: { id: string; mode?: string };
} {
  if (isLoanLedgerTx(item) && item.loan_id) {
    return { pathname: '/loan-form', params: { id: item.loan_id, mode: 'edit' } };
  }
  return { pathname: '/expense-form', params: { id: item.id } };
}

export function feeAmountOf(item: { fee_amount?: number | null }): number {
  return roundMoney(Number(item.fee_amount ?? 0));
}

/** Wallet-facing amount for lists (income net, expense including fee). */
export function displayedTxAmount(item: Expense): number {
  const fee = feeAmountOf(item);
  const type = item.type ?? 'expense';
  if (type === 'income') return roundMoney(Math.max(0, Number(item.amount) - fee));
  if (type === 'expense' && !isLoanLedgerCategory(item.category)) {
    return roundMoney(Number(item.amount) + fee);
  }
  return roundMoney(Number(item.amount));
}

export function spendTotalOf(item: Expense): number {
  if (isBalanceAdjustmentCategory(item.category) || isAccountLifecycleCategory(item.category)) return 0;
  if (item.type === 'loan' || isLoanLedgerCategory(item.category)) return 0;
  const fee = feeAmountOf(item);
  const type = item.type ?? 'expense';
  if (type === 'expense') return roundMoney(Number(item.amount) + fee);
  if (type === 'transfer') return fee;
  return 0;
}

export function incomeTotalOf(item: Expense): number {
  if (item.type !== 'income') return 0;
  if (isLoanLedgerCategory(item.category) || isBalanceAdjustmentCategory(item.category)) return 0;
  return roundMoney(Math.max(0, Number(item.amount) - feeAmountOf(item)));
}

export function sumAmounts(expenses: Expense[]): number {
  return expenses.reduce((total, item) => total + Number(item.amount), 0);
}

function sumSpend(rows: Expense[]): number {
  return rows.reduce((total, item) => total + spendTotalOf(item), 0);
}

function sumIncome(rows: Expense[]): number {
  return rows.reduce((total, item) => total + incomeTotalOf(item), 0);
}

export function filterByRange(expenses: Expense[], start: Date, end: Date): Expense[] {
  const startKey = format(start, 'yyyy-MM-dd');
  const endKey = format(end, 'yyyy-MM-dd');
  return expenses.filter((item) => item.spent_at >= startKey && item.spent_at <= endKey);
}

export function getPeriodTotals(expenses: Expense[], now = new Date()) {
  const todayStart = startOfDay(now);
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);

  const monthRows = filterByRange(expenses, monthStart, monthEnd);

  return {
    today: sumSpend(filterByRange(expenses, todayStart, todayStart)),
    week: sumSpend(filterByRange(expenses, weekStart, weekEnd)),
    month: sumSpend(monthRows),
    monthIncome: sumIncome(monthRows),
    monthBalance: sumIncome(monthRows) - sumSpend(monthRows),
    dailyAverage: sumSpend(monthRows) / Math.max(now.getDate(), 1),
  };
}

export function groupByCategory(expenses: Expense[]): { category: string; total: number }[] {
  const map = new Map<string, number>();
  for (const item of expenses) {
    if (isBalanceAdjustmentCategory(item.category) || isAccountLifecycleCategory(item.category)) continue;
    const type = item.type ?? 'expense';
    if (type === 'expense' && !isLoanLedgerCategory(item.category)) {
      map.set(item.category, roundMoney((map.get(item.category) ?? 0) + Number(item.amount)));
    }
    const fee = feeAmountOf(item);
    if (fee > 0 && item.category !== BANK_FEE && (type === 'expense' || type === 'transfer')) {
      map.set(BANK_FEE, roundMoney((map.get(BANK_FEE) ?? 0) + fee));
    }
  }
  return Array.from(map.entries())
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);
}

export function groupByDay(
  expenses: Expense[],
  monthDate: Date
): { label: string; value: number; date: string }[] {
  const start = startOfMonth(monthDate);
  const end = endOfMonth(monthDate);
  const daysInMonth = end.getDate();
  const totals = new Map<string, number>();

  for (const item of expenses) {
    const add = spendTotalOf(item);
    if (add <= 0) continue;
    totals.set(item.spent_at, roundMoney((totals.get(item.spent_at) ?? 0) + add));
  }

  const points: { label: string; value: number; date: string }[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), day);
    const key = format(date, 'yyyy-MM-dd');
    points.push({
      label: String(day),
      value: totals.get(key) ?? 0,
      date: key,
    });
  }
  return points;
}

export function toDateInputValue(date: Date | string): string {
  if (typeof date === 'string') {
    return format(parseISO(date), 'yyyy-MM-dd');
  }
  return format(date, 'yyyy-MM-dd');
}

export function validateExpenseInput(input: {
  amount: string;
  category: string;
  spent_at: string;
}): string | null {
  const amount = Number(input.amount);
  if (!input.amount.trim() || Number.isNaN(amount) || amount <= 0) {
    return 'Enter a valid amount greater than 0.';
  }
  if (!input.category.trim()) {
    return 'Choose a category.';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.spent_at)) {
    return 'Pick a valid date.';
  }
  if (input.spent_at > toDateInputValue(new Date())) {
    return 'Date cannot be in the future.';
  }
  return null;
}

export function toCsv(rows: Expense[]): string {
  const header = 'date,type,category,amount,fee,note';
  const lines = rows.map((r) =>
    [r.spent_at, r.type ?? 'expense', r.category, r.amount, r.fee_amount ?? 0, JSON.stringify(r.note ?? '')].join(',')
  );
  return [header, ...lines].join('\n');
}
