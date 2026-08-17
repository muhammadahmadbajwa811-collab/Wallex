import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import type { Account } from '@/constants/Banks';
import { GUEST_USER_ID, isGuest, isGuestUserId } from '@/lib/guest';
import { applyDeltasToAccounts, newDeviceId } from '@/lib/localLedger';
import { getSessionCacheUser } from '@/lib/sessionCache';
import type { Expense, ExpenseInsert, ExpenseUpdate } from '@/types/expense';

const LEGACY_DRAFTS_KEY = 'expense_tracker_offline_drafts';
const OUTBOX_KEY = (userId: string) => `expense_tracker_outbox:${userId}`;
const SNAP_ACCOUNTS_KEY = (userId: string) => `expense_tracker_snap_accounts:${userId}`;
const SNAP_EXPENSES_KEY = (userId: string) => `expense_tracker_snap_expenses:${userId}`;
const SNAP_BUDGETS_KEY = (userId: string) => `expense_tracker_snap_budgets:${userId}`;

export type OfflineDraft = {
  id: string;
  createdAt: string;
  op: 'create' | 'update' | 'delete';
  expense: Expense;
  previous?: Expense;
};

type LegacyDraft = ExpenseInsert & { id: string; createdAt: string; op?: string; expense?: Expense };

const syncListeners = new Set<() => void>();
let syncing = false;
let syncStarted = false;
let syncUserId: string | null = null;

function notifySync() {
  syncListeners.forEach((listener) => listener());
}

export function subscribeOfflineSync(listener: () => void) {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

export function setOfflineSyncUser(userId: string | null) {
  syncUserId = userId && !isGuestUserId(userId) ? userId : null;
}

function ownerId(): string | null {
  return syncUserId ?? getSessionCacheUser();
}

function expenseFromInsert(userId: string, input: ExpenseInsert, id: string, createdAt: string): Expense {
  return {
    id,
    user_id: userId,
    amount: Number(input.amount),
    category: input.category,
    note: input.note?.trim() || null,
    spent_at: input.spent_at,
    spent_time: input.spent_time || null,
    created_at: createdAt,
    type: input.type ?? 'expense',
    account_id: input.account_id || null,
    to_account_id: input.to_account_id || null,
    receipt_path: input.receipt_path || null,
    counterparty_name: input.counterparty_name?.trim() || null,
    counterparty_bank: input.counterparty_bank?.trim() || null,
    loan_id: input.loan_id || null,
    fee_amount: Number(input.fee_amount ?? 0),
    count_in_budget: Boolean(input.count_in_budget),
  };
}

function normalizeDraft(raw: LegacyDraft, userId: string): OfflineDraft | null {
  if (raw?.expense && raw.op) {
    return raw as OfflineDraft;
  }
  if (!raw || typeof raw !== 'object') return null;
  const createdAt = raw.createdAt || new Date().toISOString();
  const id = String(raw.id || newDeviceId('local'));
  if (raw.op === 'delete' && raw.expense) {
    return { id, createdAt, op: 'delete', expense: raw.expense };
  }
  const { id: _i, createdAt: _c, op: _o, expense: _e, ...payload } = raw;
  return {
    id,
    createdAt,
    op: 'create',
    expense: expenseFromInsert(userId, payload as ExpenseInsert, id, createdAt),
  };
}

async function readOutbox(userId: string): Promise<OfflineDraft[]> {
  const parse = (raw: string | null) => {
    if (!raw) return [] as LegacyDraft[];
    try {
      const list = JSON.parse(raw);
      return Array.isArray(list) ? (list as LegacyDraft[]) : [];
    } catch {
      return [];
    }
  };
  const own = parse(await AsyncStorage.getItem(OUTBOX_KEY(userId)));
  if (own.length) return own.map((row) => normalizeDraft(row, userId)).filter(Boolean) as OfflineDraft[];
  const legacy = parse(await AsyncStorage.getItem(LEGACY_DRAFTS_KEY));
  if (!legacy.length) return [];
  const migrated = legacy.map((row) => normalizeDraft(row, userId)).filter(Boolean) as OfflineDraft[];
  await AsyncStorage.setItem(OUTBOX_KEY(userId), JSON.stringify(migrated));
  await AsyncStorage.removeItem(LEGACY_DRAFTS_KEY);
  return migrated;
}

async function writeOutbox(userId: string, drafts: OfflineDraft[]) {
  await AsyncStorage.setItem(OUTBOX_KEY(userId), JSON.stringify(drafts));
}

export async function listOfflineDrafts(userId?: string): Promise<OfflineDraft[]> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) return [];
  return readOutbox(id);
}

export async function clearOfflineDrafts(userId?: string): Promise<void> {
  const id = userId ?? ownerId();
  if (!id) {
    await AsyncStorage.removeItem(LEGACY_DRAFTS_KEY);
    return;
  }
  await AsyncStorage.removeItem(OUTBOX_KEY(id));
  await AsyncStorage.removeItem(LEGACY_DRAFTS_KEY);
}

export async function saveOfflineDraft(draft: ExpenseInsert, userId?: string): Promise<Expense> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) {
    throw new Error('Sign in to save offline drafts.');
  }
  return enqueueCreateExpense(id, draft);
}

export async function persistAccountSnapshot(accounts: Account[], userId?: string) {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) return;
  await AsyncStorage.setItem(SNAP_ACCOUNTS_KEY(id), JSON.stringify(accounts));
}

export async function persistExpenseSnapshot(rows: Expense[], userId?: string) {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id) || !rows.length) return;
  const prev = await loadExpenseSnapshot(id);
  const map = new Map(prev.map((row) => [row.id, row]));
  for (const row of rows) map.set(row.id, row);
  const next = [...map.values()].sort((a, b) => {
    if (a.spent_at === b.spent_at) return b.created_at.localeCompare(a.created_at);
    return b.spent_at.localeCompare(a.spent_at);
  });
  await AsyncStorage.setItem(SNAP_EXPENSES_KEY(id), JSON.stringify(next.slice(0, 2000)));
}

export async function persistBudgetSnapshot(rows: unknown[], userId?: string) {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) return;
  await AsyncStorage.setItem(SNAP_BUDGETS_KEY(id), JSON.stringify(rows));
}

export async function loadAccountSnapshot(userId?: string): Promise<Account[]> {
  const id = userId ?? ownerId();
  if (!id) return [];
  try {
    const raw = await AsyncStorage.getItem(SNAP_ACCOUNTS_KEY(id));
    return raw ? (JSON.parse(raw) as Account[]) : [];
  } catch {
    return [];
  }
}

export async function loadExpenseSnapshot(userId?: string): Promise<Expense[]> {
  const id = userId ?? ownerId();
  if (!id) return [];
  try {
    const raw = await AsyncStorage.getItem(SNAP_EXPENSES_KEY(id));
    return raw ? (JSON.parse(raw) as Expense[]) : [];
  } catch {
    return [];
  }
}

export async function loadBudgetSnapshot<T>(userId?: string): Promise<T[]> {
  const id = userId ?? ownerId();
  if (!id) return [];
  try {
    const raw = await AsyncStorage.getItem(SNAP_BUDGETS_KEY(id));
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

export function mergeOutboxIntoExpenses(base: Expense[], drafts: OfflineDraft[]): Expense[] {
  const map = new Map(base.map((row) => [row.id, row]));
  for (const draft of drafts) {
    if (draft.op === 'delete') {
      map.delete(draft.expense.id);
      continue;
    }
    map.set(draft.expense.id, draft.expense);
  }
  return [...map.values()].sort((a, b) => {
    if (a.spent_at === b.spent_at) return b.created_at.localeCompare(a.created_at);
    return b.spent_at.localeCompare(a.spent_at);
  });
}

export function applyOutboxToAccounts(accounts: Account[], drafts: OfflineDraft[]): Account[] {
  let next = accounts.map((a) => ({ ...a }));
  for (const draft of drafts) {
    if (draft.op === 'update' && draft.previous) {
      next = applyDeltasToAccounts(next, draft.previous, true);
      next = applyDeltasToAccounts(next, draft.expense);
    } else if (draft.op === 'delete') {
      next = applyDeltasToAccounts(next, draft.expense, true);
    } else {
      next = applyDeltasToAccounts(next, draft.expense);
    }
  }
  return next;
}

export async function mergeLiveExpenses(rows: Expense[], userId?: string): Promise<Expense[]> {
  const drafts = await listOfflineDrafts(userId);
  return mergeOutboxIntoExpenses(rows, drafts);
}

export async function mergeLiveAccounts(accounts: Account[], userId?: string): Promise<Account[]> {
  const drafts = await listOfflineDrafts(userId);
  return applyOutboxToAccounts(accounts, drafts);
}

export async function enqueueCreateExpense(userId: string, input: ExpenseInsert): Promise<Expense> {
  const createdAt = new Date().toISOString();
  const id = newDeviceId('local');
  const expense = expenseFromInsert(userId, input, id, createdAt);
  const drafts = await readOutbox(userId);
  drafts.push({ id, createdAt, op: 'create', expense });
  await writeOutbox(userId, drafts);
  notifySync();
  return expense;
}

export async function enqueueUpdateExpense(
  userId: string,
  existing: Expense,
  next: Expense
): Promise<Expense> {
  const drafts = await readOutbox(userId);
  const local = drafts.find((d) => d.expense.id === existing.id && d.op !== 'delete');
  if (local && local.op === 'create') {
    local.expense = next;
    await writeOutbox(userId, drafts);
    notifySync();
    return next;
  }
  drafts.push({
    id: newDeviceId('local'),
    createdAt: new Date().toISOString(),
    op: 'update',
    expense: next,
    previous: existing,
  });
  await writeOutbox(userId, drafts);
  notifySync();
  return next;
}

export async function enqueueDeleteExpense(userId: string, existing: Expense): Promise<void> {
  const drafts = await readOutbox(userId);
  const localCreate = drafts.find((d) => d.expense.id === existing.id && d.op === 'create');
  if (localCreate) {
    await writeOutbox(
      userId,
      drafts.filter((d) => d !== localCreate)
    );
    notifySync();
    return;
  }
  drafts.push({
    id: newDeviceId('local'),
    createdAt: new Date().toISOString(),
    op: 'delete',
    expense: existing,
  });
  await writeOutbox(userId, drafts);
  notifySync();
}

function insertPayload(expense: Expense): ExpenseInsert {
  return {
    amount: expense.amount,
    category: expense.category,
    note: expense.note,
    spent_at: expense.spent_at,
    spent_time: expense.spent_time,
    type: expense.type,
    account_id: expense.account_id,
    to_account_id: expense.to_account_id,
    receipt_path: expense.receipt_path,
    counterparty_name: expense.counterparty_name,
    counterparty_bank: expense.counterparty_bank,
    loan_id: expense.loan_id,
    fee_amount: expense.fee_amount,
    count_in_budget: expense.count_in_budget,
  };
}

export async function syncOfflineDrafts(userId: string): Promise<number> {
  if (!userId || isGuestUserId(userId) || isGuest()) return 0;
  if (syncing) return 0;
  const drafts = await readOutbox(userId);
  if (!drafts.length) return 0;
  syncing = true;
  const remaining: OfflineDraft[] = [];
  let synced = 0;
  try {
    const expenses = await import('@/lib/expenses');
    for (const draft of drafts) {
      try {
        if (draft.op === 'create') {
          await expenses.createExpense(userId, insertPayload(draft.expense), { skipOfflineQueue: true });
        } else if (draft.op === 'update') {
          await expenses.updateExpense(draft.expense.id, insertPayload(draft.expense), {
            skipOfflineQueue: true,
          });
        } else {
          await expenses.deleteExpense(draft.expense.id, { skipOfflineQueue: true });
        }
        synced += 1;
      } catch {
        remaining.push(draft);
        // Stop so order stays FIFO (later items may depend on earlier accounts/balances).
        remaining.push(...drafts.slice(drafts.indexOf(draft) + 1));
        break;
      }
    }
    await writeOutbox(userId, remaining);
    if (synced > 0) notifySync();
    return synced;
  } finally {
    syncing = false;
  }
}

export function startBackgroundSync() {
  if (syncStarted) return;
  syncStarted = true;
  const tick = () => {
    const id = ownerId();
    if (!id || isGuestUserId(id)) return;
    void syncOfflineDrafts(id).catch(() => undefined);
  };
  AppState.addEventListener('change', (state) => {
    if (state === 'active') tick();
  });
  setInterval(tick, 25000);
  setTimeout(tick, 1500);
}

export function isLocalExpenseId(id: string) {
  return id.startsWith('local-') || id.startsWith('guest-');
}
