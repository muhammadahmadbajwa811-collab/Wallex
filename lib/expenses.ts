import {
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';

import { adjustAccountBalance } from '@/lib/accounts';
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
  };
}

/** Statement-style description: note + from/to parties when present. */
export function formatTransactionDescription(
  item: Expense,
  accountNames: Record<string, string> = {}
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
  const parts: string[] = [note];

  if (type === 'income') {
    if (other) parts.push(`From: ${other}`);
    if (myAccount) parts.push(`To: ${myAccount}`);
  } else if (type === 'expense') {
    if (myAccount) parts.push(`From: ${myAccount}`);
    if (other) parts.push(`To: ${other}`);
  } else if (type === 'transfer') {
    const toName =
      item.to_account_id && accountNames[item.to_account_id]
        ? accountNames[item.to_account_id]
        : null;
    if (myAccount) parts.push(`From: ${myAccount}`);
    if (toName) parts.push(`To: ${toName}`);
  }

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
  if (input.type && input.type !== 'all') q = q.eq('type', input.type);
  if (input.startDate) q = q.gte('spent_at', input.startDate);
  if (input.endDate) q = q.lte('spent_at', input.endDate);
  const { data, error } = await q.limit(300);
  if (error) throw new Error(error.message);
  let rows = (data ?? []).map(mapExpense);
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

async function applyAccountDelta(type: TxType, accountId: string | null | undefined, amount: number, reverse = false) {
  if (!accountId) return;
  const sign = reverse ? -1 : 1;
  if (type === 'expense') await adjustAccountBalance(accountId, -amount * sign);
  if (type === 'income') await adjustAccountBalance(accountId, amount * sign);
}

export async function createExpense(userId: string, input: ExpenseInsert): Promise<Expense> {
  const type = input.type ?? 'expense';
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
  };

  let data: Record<string, unknown> | null = null;
  let error: { message: string } | null = null;

  const withTime = await supabase
    .from('expenses')
    .insert({ ...baseRow, spent_time: input.spent_time || null })
    .select('*')
    .single();

  if (
    withTime.error &&
    /spent_time|counterparty_name|counterparty_bank/i.test(withTime.error.message)
  ) {
    const slim = { ...baseRow };
    if (/spent_time/i.test(withTime.error.message)) {
      // already omitted from slim
    }
    if (/counterparty_name|counterparty_bank/i.test(withTime.error.message)) {
      delete slim.counterparty_name;
      delete slim.counterparty_bank;
    }
    const payload = /spent_time/i.test(withTime.error.message)
      ? slim
      : { ...slim, spent_time: input.spent_time || null };
    const fallback = await supabase.from('expenses').insert(payload).select('*').single();
    data = fallback.data as Record<string, unknown> | null;
    error = fallback.error;
  } else {
    data = withTime.data as Record<string, unknown> | null;
    error = withTime.error;
  }

  if (error) throw new Error(error.message);
  if (!data) throw new Error('Failed to create expense');

  try {
    if (type === 'transfer' && input.account_id && input.to_account_id) {
      await adjustAccountBalance(input.account_id, -input.amount);
      await adjustAccountBalance(input.to_account_id, input.amount);
    } else {
      await applyAccountDelta(type, input.account_id, input.amount);
    }
  } catch {
    // Keep the saved transaction even if balance sync fails
  }

  cacheInvalidate('expenses');
  return mapExpense(data);
}

async function applyExpenseAccountEffects(expense: Expense, reverse = false) {
  if (expense.type === 'transfer' && expense.account_id && expense.to_account_id) {
    const sign = reverse ? -1 : 1;
    await adjustAccountBalance(expense.account_id, -expense.amount * sign);
    await adjustAccountBalance(expense.to_account_id, expense.amount * sign);
    return;
  }
  await applyAccountDelta(expense.type ?? 'expense', expense.account_id, expense.amount, reverse);
}

export async function updateExpense(id: string, input: ExpenseUpdate): Promise<Expense> {
  const existing = await getExpense(id);
  if (!existing) throw new Error('Expense not found');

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

  // Persist first so a failed update never leaves balances reversed.
  let data: Record<string, unknown> | null = null;
  let error: { message: string } | null = null;

  const first = await supabase.from('expenses').update(payload).eq('id', id).select('*').single();
  if (
    first.error &&
    /spent_time|counterparty_name|counterparty_bank/i.test(first.error.message)
  ) {
    if (/spent_time/i.test(first.error.message)) delete payload.spent_time;
    if (/counterparty_name|counterparty_bank/i.test(first.error.message)) {
      delete payload.counterparty_name;
      delete payload.counterparty_bank;
    }
    const retry = await supabase.from('expenses').update(payload).eq('id', id).select('*').single();
    data = retry.data as Record<string, unknown> | null;
    error = retry.error;
  } else {
    data = first.data as Record<string, unknown> | null;
    error = first.error;
  }

  if (error) throw new Error(error.message);
  if (!data) throw new Error('Failed to update expense');

  const updated = mapExpense(data);
  try {
    await applyExpenseAccountEffects(existing, true);
    await applyExpenseAccountEffects(updated);
  } catch {
    // Keep the saved transaction even if balance sync fails
  }

  cacheInvalidate('expenses');
  return updated;
}

export async function deleteExpense(id: string): Promise<void> {
  const existing = await getExpense(id);

  // Delete first so UI always succeeds even if balance reverse fails
  const { data, error } = await supabase.from('expenses').delete().eq('id', id).select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) {
    throw new Error('Could not delete this transaction. It may already be gone, or you may not have permission.');
  }

  if (existing) {
    try {
      if (existing.type === 'transfer' && existing.account_id && existing.to_account_id) {
        await adjustAccountBalance(existing.account_id, existing.amount);
        await adjustAccountBalance(existing.to_account_id, -existing.amount);
      } else {
        await applyAccountDelta(existing.type ?? 'expense', existing.account_id, existing.amount, true);
      }
    } catch {
      // Balance reverse is best-effort
    }
  }
  cacheInvalidate('expenses');
}

export function onlyExpenses(rows: Expense[]) {
  return rows.filter((r) => (r.type ?? 'expense') === 'expense');
}

export function onlyIncome(rows: Expense[]) {
  return rows.filter((r) => r.type === 'income');
}

export function sumAmounts(expenses: Expense[]): number {
  return expenses.reduce((total, item) => total + Number(item.amount), 0);
}

export function filterByRange(expenses: Expense[], start: Date, end: Date): Expense[] {
  const startKey = format(start, 'yyyy-MM-dd');
  const endKey = format(end, 'yyyy-MM-dd');
  return expenses.filter((item) => item.spent_at >= startKey && item.spent_at <= endKey);
}

export function getPeriodTotals(expenses: Expense[], now = new Date()) {
  const spend = onlyExpenses(expenses);
  const todayStart = startOfDay(now);
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);

  const monthSpend = filterByRange(spend, monthStart, monthEnd);
  const monthIncome = filterByRange(onlyIncome(expenses), monthStart, monthEnd);

  return {
    today: sumAmounts(filterByRange(spend, todayStart, todayStart)),
    week: sumAmounts(filterByRange(spend, weekStart, weekEnd)),
    month: sumAmounts(monthSpend),
    monthIncome: sumAmounts(monthIncome),
    monthBalance: sumAmounts(monthIncome) - sumAmounts(monthSpend),
    dailyAverage: sumAmounts(monthSpend) / Math.max(now.getDate(), 1),
  };
}

export function groupByCategory(expenses: Expense[]): { category: string; total: number }[] {
  const map = new Map<string, number>();
  for (const item of onlyExpenses(expenses)) {
    map.set(item.category, (map.get(item.category) ?? 0) + Number(item.amount));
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

  for (const item of onlyExpenses(expenses)) {
    totals.set(item.spent_at, (totals.get(item.spent_at) ?? 0) + Number(item.amount));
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
  const header = 'date,type,category,amount,note';
  const lines = rows.map((r) =>
    [r.spent_at, r.type ?? 'expense', r.category, r.amount, JSON.stringify(r.note ?? '')].join(',')
  );
  return [header, ...lines].join('\n');
}
