import {
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
} from 'date-fns';

import {
  BANK_FEE,
  GOAL_SAVINGS,
  isAccountLifecycleCategory,
  isBalanceAdjustmentCategory,
  isLoanLedgerCategory,
  isLoanMoneyInCategory,
} from '@/constants/Categories';
import {
  applyBalanceMoves,
  assertAccountUsable,
  assertSufficientFunds,
  getAccount,
  listAccounts,
  roundMoney,
} from '@/lib/accounts';
import {
  deleteDeviceExpense,
  getDeviceExpense,
  listDeviceAccounts,
  listDeviceExpenses,
  upsertDeviceExpense,
} from '@/lib/deviceLedger';
import { isGuest } from '@/lib/guest';
import { newUuid } from '@/lib/ids';
import { MAX_MONEY_AMOUNT, addDelta, ledgerDeltas, movesFromDeltas } from '@/lib/ledgerMath';
import {
  addGuestExpense,
  deleteGuestExpense,
  getGuestExpense,
  listGuestExpenses,
  updateGuestExpense,
} from '@/lib/localLedger';
import { isNetworkError } from '@/lib/network';
import {
  enqueueDelete,
  enqueuePut,
  ensureLocalHydrated,
  hasPendingOutbox,
  isLocalExpenseId,
  listOfflineDrafts,
  loadExpenseSnapshot,
  mergeLiveExpenses,
  persistExpenseSnapshot,
  requestSync,
} from '@/lib/offline';
import { deleteReceiptFiles } from '@/lib/receipts';
import {
  cacheFindByPrefix,
  cacheGet,
  cacheInvalidate,
  cacheSet,
  getSessionCacheUser,
} from '@/lib/sessionCache';
import { cloudSyncEnabled, getStorageMode } from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';
import type { Expense, ExpenseInsert, ExpenseUpdate, TxType } from '@/types/expense';

export type ExpenseWriteOpts = { skipOfflineQueue?: boolean };

/** Serialize deletes by expense ID so double-taps cannot double-reverse balances. */
const inFlightDeletes = new Set<string>();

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
    count_in_budget: Boolean(row.count_in_budget),
  };
}

function sortExpensesDesc(rows: Expense[]): Expense[] {
  return [...rows].sort((a, b) => {
    if (a.spent_at === b.spent_at) return b.created_at.localeCompare(a.created_at);
    return b.spent_at.localeCompare(a.spent_at);
  });
}

/** Statement-style description: note + from/to parties when present. */
export function formatTransactionDescription(
  item: Expense,
  accountNames: Record<string, string> = {},
  savingsIds: Record<string, boolean> = {}
): string {
  const rawNote = item.note?.trim() || null;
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
    const parts = [rawNote || item.category];
    if (myAccount) parts.push(myAccount);
    return parts.join(' · ');
  }
  if (isLoanLedgerTx(item)) {
    const parts = [rawNote || item.category];
    if (otherName && !(rawNote || '').toLowerCase().includes(otherName.toLowerCase())) {
      parts.push(otherName);
    }
    if (myAccount) parts.push(myAccount);
    return parts.join(' · ');
  }

  if (type === 'transfer') {
    if (item.category === 'Account opened' || item.category === 'Account closed') {
      return rawNote || item.category;
    }
    const toName =
      item.to_account_id && accountNames[item.to_account_id]
        ? accountNames[item.to_account_id]
        : null;
    const parts: string[] = [];
    const cleanNote = listFriendlyNote(rawNote);
    if (cleanNote) parts.push(cleanNote);
    if (myAccount) parts.push(`From: ${myAccount}`);
    if (toName) parts.push(`To: ${toName}`);
    const fromSav = Boolean(item.account_id && savingsIds[item.account_id]);
    const toSav = Boolean(item.to_account_id && savingsIds[item.to_account_id]);
    const noteLower = (rawNote || '').toLowerCase();
    if (!fromSav && toSav && !noteLower.includes('saved')) parts.push('Saved');
    if (fromSav && !toSav && !noteLower.includes('used savings')) parts.push('Used savings');
    const fee = Number(item.fee_amount ?? 0);
    if (fee > 0) parts.push(`Fee ${fee}`);
    return parts.join(' · ') || 'Transfer';
  }

  const parts: string[] = [rawNote || item.category];

  if (type === 'income') {
    if (other) parts.push(`From: ${other}`);
    if (myAccount) parts.push(`To: ${myAccount}`);
  } else if (type === 'expense') {
    if (myAccount) parts.push(`From: ${myAccount}`);
    if (other) parts.push(`To: ${other}`);
  }

  const fee = Number(item.fee_amount ?? 0);
  if (fee > 0) parts.push(`Fee ${fee}`);

  return parts.join(' · ');
}

/** Short list title — bank->bank for transfers; never show fee-only or raw SMS capture text. */
export function formatTransactionTitle(
  item: Expense,
  accountNames: Record<string, string> = {},
  savingsIds: Record<string, boolean> = {}
): string {
  const type = item.type ?? 'expense';
  const myAccount =
    item.account_id && accountNames[item.account_id] ? accountNames[item.account_id] : null;
  const toName =
    item.to_account_id && accountNames[item.to_account_id]
      ? accountNames[item.to_account_id]
      : null;

  if (isBalanceAdjustmentCategory(item.category)) {
    return item.note?.trim() || item.category;
  }

  if (isLoanLedgerTx(item)) {
    return item.note?.trim() || item.category;
  }

  if (type === 'transfer') {
    if (item.category === 'Account opened' || item.category === 'Account closed') {
      return item.note?.trim() || item.category;
    }
    if (myAccount && toName) return `${myAccount} → ${toName}`;
    if (myAccount) return `From ${myAccount}`;
    if (toName) return `To ${toName}`;
    return listFriendlyNote(item.note) || 'Transfer';
  }

  const cleaned = listFriendlyNote(item.note);
  if (cleaned) return cleaned;
  if (type === 'income' && item.counterparty_name?.trim()) {
    return `From ${item.counterparty_name.trim()}`;
  }
  if (type === 'expense' && item.counterparty_name?.trim()) {
    return `To ${item.counterparty_name.trim()}`;
  }
  if (type === 'income' && myAccount) return `To ${myAccount}`;
  if (type === 'expense' && myAccount) return `From ${myAccount}`;
  void savingsIds;
  return item.category;
}

function isFeeOrTaxOnlyNote(note: string): boolean {
  return /^(Fee|Tax)\s+[\d.,]+(\s*[·•|,]\s*(Fee|Tax)\s+[\d.,]+)*$/i.test(note.trim());
}

/** Strip capture provenance / fee-only notes for list titles. */
function listFriendlyNote(note?: string | null): string | null {
  if (!note?.trim()) return null;
  const n = note.trim();
  if (isFeeOrTaxOnlyNote(n)) return null;

  const parts = n
    .split(/\s*[·•]\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => !/^from bank notification$/i.test(p))
    .filter((p) => !isFeeOrTaxOnlyNote(p))
    .filter((p) => !/^(transfer|atm\s*\/?\s*cash)$/i.test(p));

  if (!parts.length) return null;
  const first = parts[0];
  return first.length > 42 ? `${first.slice(0, 39)}…` : first;
}

async function queueExpenseAndAccounts(userId: string, expense: Expense, isNew = false) {
  await enqueuePut('expenses', expense, userId, isNew ? { isNew: true } : undefined);
  const touched = [expense.account_id, expense.to_account_id].filter(Boolean) as string[];
  if (!touched.length) return;
  const accounts = await listDeviceAccounts(userId, true);
  for (const account of accounts) {
    if (touched.includes(account.id)) await enqueuePut('accounts', account, userId);
  }
}

export async function listExpenses(limit = 150): Promise<Expense[]> {
  if (isGuest()) {
    const rows = (await listGuestExpenses()).slice(0, limit);
    return cacheSet(`expenses:recent:${limit}`, rows);
  }
  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    const rows = (await listDeviceExpenses(userId)).slice(0, limit);
    void requestSync(userId);
    return cacheSet(`expenses:recent:${limit}`, rows);
  }
  try {
    const { data, error } = await supabase
      .from('expenses')
      .select('*')
      .order('spent_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw new Error(error.message);
    const rows = (data ?? []).map(mapExpense);
    void persistExpenseSnapshot(rows);
    return cacheSet(`expenses:recent:${limit}`, await mergeLiveExpenses(rows));
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const snap = await loadExpenseSnapshot();
    return cacheSet(`expenses:recent:${limit}`, (await mergeLiveExpenses(snap)).slice(0, limit));
  }
}

/** Full ledger for backups and exports. Not cached. */
export async function listAllExpenses(max = 100000): Promise<Expense[]> {
  if (isGuest()) return (await listGuestExpenses()).slice(0, max);
  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    const rows = (await listDeviceExpenses(userId)).slice(0, max);
    void requestSync(userId);
    return rows;
  }
  try {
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
    void persistExpenseSnapshot(all);
    return mergeLiveExpenses(all);
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const merged = await mergeLiveExpenses(await loadExpenseSnapshot());
    return merged.slice(0, max);
  }
}

export async function listExpensesInRange(startDate: string, endDate: string): Promise<Expense[]> {
  if (isGuest()) {
    const rows = (await listGuestExpenses()).filter(
      (row) => row.spent_at >= startDate && row.spent_at <= endDate
    );
    return cacheSet(`expenses:${startDate}:${endDate}`, rows);
  }
  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    const rows = (await listDeviceExpenses(userId)).filter(
      (row) => row.spent_at >= startDate && row.spent_at <= endDate
    );
    void requestSync(userId);
    return cacheSet(`expenses:${startDate}:${endDate}`, rows);
  }
  try {
    const pageSize = 1000;
    const all: Expense[] = [];
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .gte('spent_at', startDate)
        .lte('spent_at', endDate)
        .order('spent_at', { ascending: false })
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) throw new Error(error.message);
      const rows = (data ?? []).map(mapExpense);
      all.push(...rows);
      if (rows.length < pageSize) break;
      from += pageSize;
    }
    void persistExpenseSnapshot(all);
    const merged = sortExpensesDesc(
      (await mergeLiveExpenses(all)).filter(
        (row) => row.spent_at >= startDate && row.spent_at <= endDate
      )
    );
    return cacheSet(`expenses:${startDate}:${endDate}`, merged);
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const snap = await loadExpenseSnapshot();
    const merged = sortExpensesDesc(
      (await mergeLiveExpenses(snap)).filter(
        (row) => row.spent_at >= startDate && row.spent_at <= endDate
      )
    );
    return cacheSet(`expenses:${startDate}:${endDate}`, merged);
  }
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
  if (isGuest()) {
    const rows = (await listGuestExpenses())
      .filter((row) => row.account_id === accountId || row.to_account_id === accountId)
      .slice(0, limit);
    return cacheSet(`expenses:account:${accountId}:${limit}`, rows);
  }
  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    const rows = (await listDeviceExpenses(userId))
      .filter((row) => row.account_id === accountId || row.to_account_id === accountId)
      .slice(0, limit);
    void requestSync(userId);
    return cacheSet(`expenses:account:${accountId}:${limit}`, rows);
  }
  try {
    const { data, error } = await supabase
      .from('expenses')
      .select('*')
      .or(`account_id.eq.${accountId},to_account_id.eq.${accountId}`)
      .order('spent_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    const rows = (data ?? []).map(mapExpense);
    void persistExpenseSnapshot(rows);
    const merged = (await mergeLiveExpenses(rows))
      .filter((row) => row.account_id === accountId || row.to_account_id === accountId)
      .slice(0, limit);
    return cacheSet(`expenses:account:${accountId}:${limit}`, merged);
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const merged = (await mergeLiveExpenses(await loadExpenseSnapshot()))
      .filter((row) => row.account_id === accountId || row.to_account_id === accountId)
      .slice(0, limit);
    return cacheSet(`expenses:account:${accountId}:${limit}`, merged);
  }
}

export async function searchExpenses(input: {
  query?: string;
  category?: string;
  type?: TxType | 'all';
  startDate?: string;
  endDate?: string;
}): Promise<Expense[]> {
  const filterRows = async (rows: Expense[]) => {
    let next = rows;
    if (input.category) next = next.filter((r) => r.category === input.category);
    if (input.type === 'loan') next = next.filter((r) => isLoanLedgerTx(r));
    else if (input.type && input.type !== 'all') {
      next = next.filter((r) => (r.type ?? 'expense') === input.type);
    }
    if (input.startDate) next = next.filter((r) => r.spent_at >= input.startDate!);
    if (input.endDate) next = next.filter((r) => r.spent_at <= input.endDate!);
    if (input.query?.trim()) {
      const needle = input.query.trim().toLowerCase();
      const numericNeedle = needle.replace(/[,\s]+/g, '');
      const accounts = await listAccounts(true).catch(() => []);
      const accountIds = new Set(
        accounts.filter((a) => a.name.toLowerCase().includes(needle)).map((a) => a.id)
      );
      next = next.filter(
        (r) =>
          r.category.toLowerCase().includes(needle) ||
          (r.note ?? '').toLowerCase().includes(needle) ||
          (r.counterparty_name ?? '').toLowerCase().includes(needle) ||
          (r.counterparty_bank ?? '').toLowerCase().includes(needle) ||
          (numericNeedle.length > 0 && String(r.amount).includes(numericNeedle)) ||
          (r.account_id && accountIds.has(r.account_id)) ||
          (r.to_account_id && accountIds.has(r.to_account_id))
      );
    }
    return next;
  };

  if (isGuest()) return filterRows(await listGuestExpenses());

  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    void requestSync(userId);
    return filterRows(await listDeviceExpenses(userId));
  }

  try {
    let q = supabase.from('expenses').select('*').order('spent_at', { ascending: false });
    if (input.category) q = q.eq('category', input.category);
    if (input.type === 'loan') {
      q = q.or('type.eq.loan,loan_id.not.is.null');
    } else if (input.type && input.type !== 'all') {
      q = q.eq('type', input.type);
    }
    if (input.startDate) q = q.gte('spent_at', input.startDate);
    if (input.endDate) q = q.lte('spent_at', input.endDate);
    const { data, error } = await q.limit(1000);
    if (error) throw new Error(error.message);
    const rows = await mergeLiveExpenses((data ?? []).map(mapExpense));
    return filterRows(rows);
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    return filterRows(await mergeLiveExpenses(await loadExpenseSnapshot()));
  }
}

export async function getExpense(id: string): Promise<Expense | null> {
  if (isGuest()) return getGuestExpense(id);
  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    const local = await getDeviceExpense(userId, id);
    if (local) return local;
    const mode = await getStorageMode(userId);
    if (!cloudSyncEnabled(mode)) return null;
    if (await hasPendingOutbox(userId, 'expenses', id)) return null;
  }
  const drafts = await listOfflineDrafts();
  if (drafts.some((d) => d.op === 'delete' && d.expense.id === id)) return null;
  const overlay = await mergeLiveExpenses([]);
  const overlaid = overlay.find((row) => row.id === id);
  if (isLocalExpenseId(id)) return overlaid ?? null;
  if (overlaid) return overlaid;
  try {
    const { data, error } = await supabase.from('expenses').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapExpense(data) : null;
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const snap = await loadExpenseSnapshot();
    return (await mergeLiveExpenses(snap)).find((row) => row.id === id) ?? null;
  }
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

export async function createExpense(
  userId: string,
  input: ExpenseInsert,
  _opts: ExpenseWriteOpts = {}
): Promise<Expense> {
  const type = input.type ?? 'expense';
  const amount = roundMoney(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid amount greater than 0.');
  }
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
  const feeAmount = roundMoney(input.fee_amount ?? 0);
  if (!Number.isFinite(feeAmount) || feeAmount < 0 || feeAmount > MAX_MONEY_AMOUNT) {
    throw new Error('Fee cannot be negative.');
  }
  if (type === 'income' && feeAmount >= amount) {
    throw new Error('Fee must be less than the amount they sent.');
  }
  const queuedInput: ExpenseInsert = { ...input, amount, type, fee_amount: feeAmount };

  await assertLedgerAffordable(null, {
    type,
    amount,
    account_id: input.account_id,
    to_account_id: input.to_account_id,
    category: input.category,
    fee_amount: feeAmount,
  });

  const undo = await applyBalanceMoves(
    movesFromDeltas(
      ledgerDeltas({
        type,
        amount,
        account_id: input.account_id,
        to_account_id: input.to_account_id,
        category: input.category,
        fee_amount: feeAmount,
      })
    ),
    { deferSync: true, userId }
  );

  if (isGuest()) {
    try {
      const expense = await addGuestExpense(userId, queuedInput);
      cacheInvalidate('expenses');
      cacheInvalidate('accounts');
      return expense;
    } catch (err) {
      await undo();
      throw err;
    }
  }

  const createdAt = new Date().toISOString();
  const expense: Expense = {
    id: newUuid(),
    user_id: userId,
    amount,
    category: input.category,
    note: input.note?.trim() || null,
    spent_at: input.spent_at,
    spent_time: input.spent_time || null,
    created_at: createdAt,
    type,
    account_id: input.account_id || null,
    to_account_id: input.to_account_id || null,
    receipt_path: input.receipt_path || null,
    counterparty_name: input.counterparty_name?.trim() || null,
    counterparty_bank: input.counterparty_bank?.trim() || null,
    loan_id: input.loan_id || null,
    fee_amount: feeAmount,
    count_in_budget: true,
  };
  try {
    await upsertDeviceExpense(userId, expense);
    await queueExpenseAndAccounts(userId, expense, true);
    void requestSync(userId);
    cacheInvalidate('expenses');
    cacheInvalidate('accounts');
    return expense;
  } catch (err) {
    await deleteDeviceExpense(userId, expense.id).catch(() => undefined);
    await undo();
    throw err;
  }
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
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a fee greater than 0.');
  }
  return createExpense(input.userId, {
    amount,
    category: BANK_FEE,
    note: input.note?.trim() || 'Bank fee',
    spent_at: input.spent_at,
    type: 'expense',
    account_id: input.accountId,
  });
}

export async function updateExpense(
  id: string,
  input: ExpenseUpdate,
  _opts: ExpenseWriteOpts = {}
): Promise<Expense> {
  const existing = await getExpense(id);
  if (!existing) throw new Error('Expense not found');
  if (
    existing.type === 'transfer' ||
    isLoanLedgerTx(existing) ||
    isAccountLifecycleCategory(existing.category) ||
    isBalanceAdjustmentCategory(existing.category)
  ) {
    throw new Error('This record cannot be edited. Manage loans in the Loans tab.');
  }
  if (!existing.account_id) {
    throw new Error(
      'This old transaction has no account. Delete it instead — saving it would change a wallet that never recorded it.'
    );
  }

  const nextAmount = roundMoney(input.amount ?? existing.amount);
  if (!Number.isFinite(nextAmount) || nextAmount <= 0 || nextAmount > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid amount greater than 0.');
  }

  const next = {
    type: input.type ?? existing.type,
    amount: nextAmount,
    account_id: input.account_id !== undefined ? input.account_id : existing.account_id,
    to_account_id: input.to_account_id !== undefined ? input.to_account_id : existing.to_account_id,
    category: input.category ?? existing.category,
    fee_amount: input.fee_amount !== undefined ? input.fee_amount : existing.fee_amount,
  };
  const nextFee = roundMoney(next.fee_amount ?? 0);
  if (!Number.isFinite(nextFee) || nextFee < 0 || nextFee > MAX_MONEY_AMOUNT) {
    throw new Error('Fee cannot be negative.');
  }
  if (next.type === 'income' && nextFee >= nextAmount) {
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

  const merged: Expense = {
    ...existing,
    type: next.type,
    amount: nextAmount,
    account_id: next.account_id,
    to_account_id: next.to_account_id,
    category: next.category,
    fee_amount: nextFee,
    note: input.note !== undefined ? input.note?.trim() || null : existing.note,
    spent_at: input.spent_at ?? existing.spent_at,
    spent_time: input.spent_time !== undefined ? input.spent_time || null : existing.spent_time,
    receipt_path: input.receipt_path !== undefined ? input.receipt_path : existing.receipt_path,
    counterparty_name:
      input.counterparty_name !== undefined
        ? input.counterparty_name?.trim() || null
        : existing.counterparty_name,
    counterparty_bank:
      input.counterparty_bank !== undefined
        ? input.counterparty_bank?.trim() || null
        : existing.counterparty_bank,
  };

  const net = new Map<string, number>();
  for (const [accountId, delta] of ledgerDeltas(existing)) {
    addDelta(net, accountId, -delta);
  }
  for (const [accountId, delta] of ledgerDeltas(next)) {
    addDelta(net, accountId, delta);
  }

  const oldReceipt =
    input.receipt_path !== undefined &&
    existing.receipt_path &&
    existing.receipt_path !== merged.receipt_path
      ? existing.receipt_path
      : null;

  if (isGuest()) {
    const undo = await applyBalanceMoves(movesFromDeltas(net), { deferSync: true });
    try {
      const row = await updateGuestExpense(id, { ...input, amount: nextAmount, fee_amount: nextFee });
      if (oldReceipt) void deleteReceiptFiles(oldReceipt, existing.user_id);
      cacheInvalidate('expenses');
      cacheInvalidate('accounts');
      return row;
    } catch (err) {
      await undo();
      throw err;
    }
  }

  const undo = await applyBalanceMoves(movesFromDeltas(net), {
    deferSync: true,
    userId: existing.user_id,
  });
  try {
    await upsertDeviceExpense(existing.user_id, merged);
    await queueExpenseAndAccounts(existing.user_id, merged);
    void requestSync(existing.user_id);
    if (oldReceipt) void deleteReceiptFiles(oldReceipt, existing.user_id);
    cacheInvalidate('expenses');
    cacheInvalidate('accounts');
    return merged;
  } catch (err) {
    await upsertDeviceExpense(existing.user_id, existing).catch(() => undefined);
    await undo();
    throw err;
  }
}

export async function deleteExpense(id: string, _opts: ExpenseWriteOpts = {}): Promise<void> {
  if (inFlightDeletes.has(id)) return;
  inFlightDeletes.add(id);
  try {
    const existing = await getExpense(id);
    if (!existing) return;
    if (isLoanLedgerTx(existing)) {
      throw new Error('Loan records are managed in the Loans tab and cannot be deleted here.');
    }

    const reverseMoves = movesFromDeltas(
      ledgerDeltas({
        type: existing.type,
        amount: existing.amount,
        account_id: existing.account_id,
        to_account_id: existing.to_account_id,
        category: existing.category,
        fee_amount: existing.fee_amount,
      })
    ).map((move) => ({ id: move.id, delta: -move.delta }));

    // Prevent mutating archived accounts away from 0 balance (user must restore first).
    for (const move of reverseMoves) {
      const acc = await getAccount(move.id);
      if (acc?.is_archived) {
        throw new Error(
          `Restore "${acc.name}" before deleting this transaction so its balance stays accurate.`
        );
      }
    }

    const undo = await applyBalanceMoves(reverseMoves, {
      allowMissing: true,
      deferSync: true,
      userId: existing.user_id,
    });
    try {
      if (isGuest()) {
        await deleteGuestExpense(id);
        if (existing.receipt_path) void deleteReceiptFiles(existing.receipt_path, existing.user_id);
        cacheInvalidate('expenses');
        cacheInvalidate('accounts');
        return;
      }
      await deleteDeviceExpense(existing.user_id, id);
      await enqueueDelete('expenses', id, existing.user_id);
      const touched = [existing.account_id, existing.to_account_id].filter(Boolean) as string[];
      const accounts = await listDeviceAccounts(existing.user_id, true);
      for (const account of accounts) {
        if (touched.includes(account.id)) await enqueuePut('accounts', account, existing.user_id);
      }
      void requestSync(existing.user_id);
      if (existing.receipt_path) void deleteReceiptFiles(existing.receipt_path, existing.user_id);
      cacheInvalidate('expenses');
      cacheInvalidate('accounts');
    } catch (err) {
      await upsertDeviceExpense(existing.user_id, existing).catch(() => undefined);
      await undo();
      throw err;
    }
  } finally {
    inFlightDeletes.delete(id);
  }
}

export function isLoanLedgerTx(item: { type?: string; category: string; loan_id?: string | null }) {
  return item.type === 'loan' || isLoanLedgerCategory(item.category) || Boolean(item.loan_id);
}

export function onlyExpenses(rows: Expense[]) {
  return rows.filter((r) => spendTotalOf(r) > 0);
}

export function matchesAccount(item: Expense, accountId: string | null | undefined): boolean {
  if (!accountId) return true;
  return item.account_id === accountId || item.to_account_id === accountId;
}

/** Stats spending: transfer fees belong to the source account only. */
export function matchesSpendAccount(item: Expense, accountId: string | null | undefined): boolean {
  if (!accountId) return true;
  return item.account_id === accountId;
}

export function onlyIncome(rows: Expense[]) {
  return rows.filter((r) => incomeTotalOf(r) > 0);
}

export function transactionScreen(item: Expense): {
  pathname: '/loan-form' | '/transaction-detail';
  params: { id: string; mode?: string };
} {
  return { pathname: '/transaction-detail', params: { id: item.id } };
}

/** Opens the editable form (from transaction detail Edit, etc.). */
export function transactionEditScreen(item: Expense): {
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

/** Home feed: hide opening/closing and balance corrections so empty Home stays a journal. */
export function isHomeFeedTransaction(item: Expense): boolean {
  return !isAccountLifecycleCategory(item.category) && !isBalanceAdjustmentCategory(item.category);
}

/**
 * Total outflow for Stats & Home totals:
 * - Regular expenses + their fees
 * - Loan money out ('Lent', 'Repaid', 'Interest paid') — ALWAYS included (no budget toggle)
 * - Self-transfers: transferred principal is EXCLUDED, only bank fee counts as spending
 * - Savings goal transfers & balance adjustments & account lifecycle rows: excluded from spend totals
 */
export function spendTotalOf(item: Expense): number {
  if (isBalanceAdjustmentCategory(item.category) || isAccountLifecycleCategory(item.category)) {
    return 0;
  }
  if (item.category === GOAL_SAVINGS) return 0;
  const fee = feeAmountOf(item);
  if (isLoanLedgerTx(item)) {
    if (!isLoanMoneyInCategory(item.category)) {
      return roundMoney(Math.max(0, Number(item.amount)) + fee);
    }
    return 0;
  }
  const type = item.type ?? 'expense';
  if (type === 'expense') return roundMoney(Math.max(0, Number(item.amount)) + fee);
  if (type === 'transfer') return fee;
  return 0;
}

/**
 * Total inflow for Stats & Home totals:
 * - Regular income (net of fee)
 * - Loan money in ('Received', 'Interest received', 'Borrowed') — ALWAYS included (no budget toggle)
 * - Account opened starting balance
 * - Internal self-transfers: principal is EXCLUDED
 */
export function incomeTotalOf(item: Expense): number {
  if (isLoanLedgerTx(item)) {
    if (isLoanMoneyInCategory(item.category)) {
      return roundMoney(Math.max(0, Number(item.amount) - feeAmountOf(item)));
    }
    return 0;
  }
  // Starting balance when creating a wallet/bank — counts as money in for Stats.
  if (item.category === 'Account opened') {
    return roundMoney(Math.max(0, Number(item.amount)));
  }
  if (item.type !== 'income') return 0;
  if (isBalanceAdjustmentCategory(item.category)) return 0;
  return roundMoney(Math.max(0, Number(item.amount) - feeAmountOf(item)));
}

export function sumAmounts(expenses: Expense[]): number {
  return roundMoney(expenses.reduce((total, item) => total + Number(item.amount), 0));
}

function sumSpend(rows: Expense[]): number {
  return roundMoney(rows.reduce((total, item) => total + spendTotalOf(item), 0));
}

function sumIncome(rows: Expense[]): number {
  return roundMoney(rows.reduce((total, item) => total + incomeTotalOf(item), 0));
}

export function filterByRange(expenses: Expense[], start: Date, end: Date): Expense[] {
  const startKey = format(start, 'yyyy-MM-dd');
  const endKey = format(end, 'yyyy-MM-dd');
  return expenses.filter((item) => item.spent_at >= startKey && item.spent_at <= endKey);
}

export function getPeriodTotals(
  expenses: Expense[],
  now = new Date(),
  weekStartsOn: 0 | 1 = 1
) {
  const todayStart = startOfDay(now);
  const weekStart = startOfWeek(now, { weekStartsOn });
  const weekEnd = endOfWeek(now, { weekStartsOn });
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);

  const monthRows = filterByRange(expenses, monthStart, monthEnd);
  const yesterday = subDays(todayStart, 1);

  return {
    today: sumSpend(filterByRange(expenses, todayStart, todayStart)),
    yesterday: sumSpend(filterByRange(expenses, yesterday, yesterday)),
    week: sumSpend(filterByRange(expenses, weekStart, weekEnd)),
    weekBeforeToday: sumSpend(filterByRange(expenses, weekStart, yesterday)),
    month: sumSpend(monthRows),
    monthIncome: sumIncome(monthRows),
    monthBalance: roundMoney(sumIncome(monthRows) - sumSpend(monthRows)),
    dailyAverage: roundMoney(sumSpend(monthRows) / Math.max(now.getDate(), 1)),
  };
}

export function groupByCategory(expenses: Expense[]): { category: string; total: number }[] {
  const map = new Map<string, number>();
  for (const item of expenses) {
    if (isBalanceAdjustmentCategory(item.category) || isAccountLifecycleCategory(item.category)) {
      continue;
    }
    if (item.category === GOAL_SAVINGS) continue;
    const type = item.type ?? 'expense';
    const fee = feeAmountOf(item);
    const amount = roundMoney(Math.max(0, Number(item.amount)));

    if (isLoanLedgerTx(item)) {
      if (!isLoanMoneyInCategory(item.category)) {
        if (amount > 0) {
          map.set(item.category, roundMoney((map.get(item.category) ?? 0) + amount));
        }
        if (fee > 0) {
          map.set(BANK_FEE, roundMoney((map.get(BANK_FEE) ?? 0) + fee));
        }
      }
      continue;
    }

    if (type === 'expense') {
      if (amount > 0) {
        map.set(item.category, roundMoney((map.get(item.category) ?? 0) + amount));
      }
      if (fee > 0) {
        map.set(BANK_FEE, roundMoney((map.get(BANK_FEE) ?? 0) + fee));
      }
    } else if (type === 'transfer' && fee > 0) {
      map.set(BANK_FEE, roundMoney((map.get(BANK_FEE) ?? 0) + fee));
    }
  }
  return Array.from(map.entries())
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);
}

export function groupIncomeByCategory(expenses: Expense[]): { category: string; total: number }[] {
  const map = new Map<string, number>();
  for (const item of expenses) {
    const total = incomeTotalOf(item);
    if (total <= 0) continue;
    map.set(item.category, roundMoney((map.get(item.category) ?? 0) + total));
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
    const parsed = parseISO(date);
    if (Number.isNaN(parsed.getTime())) return format(new Date(), 'yyyy-MM-dd');
    return format(parsed, 'yyyy-MM-dd');
  }
  return format(date, 'yyyy-MM-dd');
}

export function validateExpenseInput(input: {
  amount: string;
  category: string;
  spent_at: string;
}): string | null {
  const amount = Number(input.amount);
  if (!input.amount.trim() || !Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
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

/** RFC-4180 CSV cell escaping with spreadsheet formula-injection neutralization. */
export function csvCell(value: unknown): string {
  if (value == null) return '""';
  let str = String(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function toCsv(rows: Expense[], accountNames: Record<string, string> = {}): string {
  const header = [
    'date',
    'time',
    'type',
    'category',
    'amount',
    'fee',
    'account',
    'to_account',
    'counterparty',
    'note',
  ].join(',');
  const lines = rows.map((r) => {
    const accountName = r.account_id ? accountNames[r.account_id] ?? '' : '';
    const toAccountName = r.to_account_id ? accountNames[r.to_account_id] ?? '' : '';
    const counterparty = [r.counterparty_name, r.counterparty_bank].filter(Boolean).join(' · ');
    return [
      csvCell(r.spent_at),
      csvCell(r.spent_time ?? ''),
      csvCell(r.type ?? 'expense'),
      csvCell(r.category),
      csvCell(roundMoney(Number(r.amount)).toFixed(2)),
      csvCell(roundMoney(Number(r.fee_amount ?? 0)).toFixed(2)),
      csvCell(accountName),
      csvCell(toAccountName),
      csvCell(counterparty),
      csvCell(r.note ?? ''),
    ].join(',');
  });
  // Prefix UTF-8 BOM so Excel opens international/Urdu names cleanly without mojibake.
  return `\uFEFF${[header, ...lines].join('\n')}`;
}
