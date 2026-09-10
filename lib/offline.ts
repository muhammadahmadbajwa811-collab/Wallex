import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import type { Account } from '@/constants/Banks';
import {
  applyDeviceExpenseDeltas,
  deleteDeviceAccount,
  deleteDeviceBudget,
  deleteDeviceExpense,
  deleteDeviceGoal,
  deleteDeviceLoan,
  deleteDevicePayment,
  deleteDeviceRecurring,
  deleteDeviceTask,
  getDeviceExpense,
  listDeviceAccounts,
  listDeviceBudgets,
  listDeviceExpenses,
  listDeviceGoals,
  listDeviceLoans,
  listDevicePayments,
  listDeviceRecurring,
  listDeviceTasks,
  loadLegacySnapshots,
  markDeviceLedgerSeeded,
  mergeById,
  peekDeviceLedger,
  replaceDeviceLedger,
  seedDeviceLedger,
  setDeviceProfile,
  upsertDeviceAccount,
  upsertDeviceExpense,
} from '@/lib/deviceLedger';
import { getLastOnline, ensureOnline, startConnectivityWatcher, subscribeConnectivity } from '@/lib/connectivity';
import { GUEST_USER_ID, isGuest, isGuestUserId } from '@/lib/guest';
import { isLocalExpenseId, isUuid, newUuid } from '@/lib/ids';
import { applyDeltasToAccounts, newDeviceId } from '@/lib/localLedger';
import { isNetworkError } from '@/lib/network';
import { cloudReceiptPath, isLocalReceiptPath, receiptDisplayUri } from '@/lib/receipts';
import { getSessionCacheUser } from '@/lib/sessionCache';
import {
  cloudSyncEnabled,
  getStorageMode,
  preferCloudCanonical,
  type StorageMode,
} from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';
import type { Budget, Expense, ExpenseInsert, Loan, LoanPayment, Profile, RecurringRule } from '@/types/expense';
import type { Goal } from '@/lib/goals';
import type { FinancialTask } from '@/lib/tasks';

export { isLocalExpenseId };

const LEGACY_DRAFTS_KEY = 'expense_tracker_offline_drafts';
const OUTBOX_KEY = (userId: string) => `expense_tracker_outbox:${userId}`;
const SNAP_ACCOUNTS_KEY = (userId: string) => `expense_tracker_snap_accounts:${userId}`;
const SNAP_EXPENSES_KEY = (userId: string) => `expense_tracker_snap_expenses:${userId}`;
const SNAP_BUDGETS_KEY = (userId: string) => `expense_tracker_snap_budgets:${userId}`;

export type SyncCollection =
  | 'accounts'
  | 'expenses'
  | 'budgets'
  | 'loans'
  | 'loan_payments'
  | 'goals'
  | 'financial_tasks'
  | 'recurring_rules'
  | 'profiles'
  | 'receipts';

export type OutboxItem = {
  id: string;
  createdAt: string;
  collection: SyncCollection;
  op: 'put' | 'delete';
  rowId: string;
  row?: Record<string, unknown>;
  localUri?: string;
};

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
let lastSyncError: string | null = null;
let hydratedUsers = new Set<string>();
/** Prevent read-triggered sync storms (home load fires several list* → requestSync). */
let lastSyncAttemptAt = 0;
let lastSyncFailAt = 0;
const SYNC_MIN_GAP_MS = 4_000;
const SYNC_FAIL_COOLDOWN_MS = 12_000;
/** Drop / skip rows that keep failing with non-network errors so one poison item can't block the queue. */
const itemFailCounts = new Map<string, number>();
const POISON_DROP_AFTER = 4;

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

/** Drop hydration markers so the next account session reloads its own ledger. */
export function clearOfflineHydration() {
  hydratedUsers = new Set();
}

function ownerId(): string | null {
  return syncUserId ?? getSessionCacheUser();
}

export function isSyncing() {
  return syncing;
}

export function getLastSyncError() {
  return lastSyncError;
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

function asRecord(row: object): Record<string, unknown> {
  return { ...(row as Record<string, unknown>) };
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

function isOutboxItem(value: unknown): value is OutboxItem {
  if (!value || typeof value !== 'object') return false;
  const row = value as OutboxItem;
  return Boolean(row.collection && row.op && row.rowId);
}

function draftsToOutbox(drafts: OfflineDraft[]): OutboxItem[] {
  return drafts.map((draft) => ({
    id: draft.id,
    createdAt: draft.createdAt,
    collection: 'expenses' as const,
    op: draft.op === 'delete' ? 'delete' : 'put',
    rowId: draft.expense.id,
    row: draft.op === 'delete' ? undefined : asRecord(draft.expense),
  }));
}

async function readOutbox(userId: string): Promise<OutboxItem[]> {
  const parse = async (key: string): Promise<unknown[]> => {
    try {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) return [];
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };
  const own = await parse(OUTBOX_KEY(userId));
  if (own.length) {
    if (own.every(isOutboxItem)) return own as OutboxItem[];
    const drafts = (own as LegacyDraft[])
      .map((row) => normalizeDraft(row, userId))
      .filter(Boolean) as OfflineDraft[];
    const migrated = draftsToOutbox(drafts);
    await AsyncStorage.setItem(OUTBOX_KEY(userId), JSON.stringify(migrated));
    return migrated;
  }
  const legacy = await parse(LEGACY_DRAFTS_KEY);
  if (!legacy.length) return [];
  const drafts = (legacy as LegacyDraft[])
    .map((row) => normalizeDraft(row, userId))
    .filter(Boolean) as OfflineDraft[];
  const migrated = draftsToOutbox(drafts);
  await AsyncStorage.setItem(OUTBOX_KEY(userId), JSON.stringify(migrated));
  await AsyncStorage.removeItem(LEGACY_DRAFTS_KEY);
  return migrated;
}

async function writeOutbox(userId: string, items: OutboxItem[]) {
  await AsyncStorage.setItem(OUTBOX_KEY(userId), JSON.stringify(items));
}

export async function listPendingSync(userId?: string): Promise<OutboxItem[]> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) return [];
  return readOutbox(id);
}

export async function listOfflineDrafts(userId?: string): Promise<OfflineDraft[]> {
  const items = await listPendingSync(userId);
  return items
    .filter((item) => item.collection === 'expenses')
    .map((item) => ({
      id: item.id,
      createdAt: item.createdAt,
      op: item.op === 'delete' ? 'delete' : 'create',
      expense: (item.row ?? { id: item.rowId }) as Expense,
    }));
}

export async function clearOfflineDrafts(userId?: string): Promise<void> {
  const id = userId ?? ownerId();
  if (!id) {
    await AsyncStorage.removeItem(LEGACY_DRAFTS_KEY);
    return;
  }
  await AsyncStorage.removeItem(OUTBOX_KEY(id));
  await AsyncStorage.removeItem(LEGACY_DRAFTS_KEY);
  notifySync();
}

export function pendingRowIds(items: OutboxItem[], collection?: SyncCollection): Set<string> {
  const ids = new Set<string>();
  for (const item of items) {
    if (collection && item.collection !== collection) continue;
    ids.add(item.rowId);
  }
  return ids;
}

function coalesceOutbox(items: OutboxItem[], next: OutboxItem): OutboxItem[] {
  const same = (item: OutboxItem) => item.collection === next.collection && item.rowId === next.rowId;
  if (next.op === 'delete') {
    const hadUnsyncedPut = items.some((item) => same(item) && item.op === 'put');
    const rest = items.filter((item) => !same(item));
    if (hadUnsyncedPut && !items.some((item) => same(item) && item.op === 'delete')) {
      // Drop create+delete that never left the phone.
      const putOnly = items.filter(same).every((item) => item.op === 'put');
      if (putOnly) return rest;
    }
    return [...rest, next];
  }
  const rest = items.filter((item) => !(same(item) && item.op === 'put'));
  return [...rest, next];
}

export async function enqueuePut(
  collection: SyncCollection,
  row: object,
  userId?: string
): Promise<void> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) return;
  const mode = await getStorageMode(id);
  if (!cloudSyncEnabled(mode)) return;
  const record = asRecord(row);
  const rowId = String(record.id ?? record.user_id ?? '');
  if (!rowId) return;
  const items = coalesceOutbox(await readOutbox(id), {
    id: newUuid(),
    createdAt: new Date().toISOString(),
    collection,
    op: 'put',
    rowId,
    row: record,
  });
  await writeOutbox(id, items);
  notifySync();
}

export async function enqueueDelete(
  collection: Exclude<SyncCollection, 'receipts' | 'profiles'>,
  rowId: string,
  userId?: string
): Promise<void> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id) || !rowId) return;
  const mode = await getStorageMode(id);
  if (!cloudSyncEnabled(mode)) return;
  const items = coalesceOutbox(await readOutbox(id), {
    id: newUuid(),
    createdAt: new Date().toISOString(),
    collection,
    op: 'delete',
    rowId,
  });
  await writeOutbox(id, items);
  notifySync();
}

export async function enqueueReceipt(expenseId: string, localUri: string, userId?: string): Promise<void> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id) || !localUri) return;
  const mode = await getStorageMode(id);
  if (!cloudSyncEnabled(mode)) return;
  const items = coalesceOutbox(await readOutbox(id), {
    id: newUuid(),
    createdAt: new Date().toISOString(),
    collection: 'receipts',
    op: 'put',
    rowId: expenseId,
    localUri,
  });
  await writeOutbox(id, items);
  notifySync();
}

export async function enqueueFullBackup(userId: string): Promise<void> {
  const ledger = await peekDeviceLedger(userId);
  for (const row of ledger.accounts) await enqueuePut('accounts', row, userId);
  for (const row of ledger.expenses) {
    await enqueuePut('expenses', row, userId);
    if (isLocalReceiptPath(row.receipt_path)) {
      await enqueueReceipt(row.id, row.receipt_path!, userId);
    }
  }
  for (const row of ledger.budgets) await enqueuePut('budgets', row, userId);
  for (const row of ledger.loans) await enqueuePut('loans', row, userId);
  for (const row of ledger.payments) await enqueuePut('loan_payments', row, userId);
  for (const row of ledger.goals) await enqueuePut('goals', row, userId);
  for (const row of ledger.tasks) await enqueuePut('financial_tasks', row, userId);
  for (const row of ledger.recurring) await enqueuePut('recurring_rules', row, userId);
  if (ledger.profile) await enqueuePut('profiles', ledger.profile, userId);
}

export async function onStorageModeChanged(
  userId: string,
  next: StorageMode,
  previous: StorageMode
): Promise<void> {
  if (cloudSyncEnabled(next) && !cloudSyncEnabled(previous)) {
    await enqueueFullBackup(userId);
  }
  if (cloudSyncEnabled(next)) void requestSync(userId);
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
  const local = id && !isGuestUserId(id) ? await listDeviceAccounts(id, true).catch(() => []) : [];
  if (local.length) return local;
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
  if (!isGuestUserId(id)) {
    const local = await listDeviceExpenses(id).catch(() => []);
    if (local.length) return local;
  }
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
  if (!isGuestUserId(id)) {
    const local = await listDeviceBudgets(id).catch(() => []);
    if (local.length) return local as T[];
  }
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
  const id = userId ?? ownerId();
  if (id && !isGuestUserId(id)) {
    const local = await listDeviceExpenses(id);
    if (local.length) {
      const pending = pendingRowIds(await readOutbox(id), 'expenses');
      return mergeById(local, rows, pending, false);
    }
  }
  const drafts = await listOfflineDrafts(userId);
  return mergeOutboxIntoExpenses(rows, drafts);
}

export async function mergeLiveAccounts(accounts: Account[], userId?: string): Promise<Account[]> {
  const id = userId ?? ownerId();
  if (id && !isGuestUserId(id)) {
    const local = await listDeviceAccounts(id, true);
    if (local.length) {
      const pending = pendingRowIds(await readOutbox(id), 'accounts');
      return mergeById(local, accounts, pending, false);
    }
  }
  const drafts = await listOfflineDrafts(userId);
  return applyOutboxToAccounts(accounts, drafts);
}

export async function saveOfflineDraft(draft: ExpenseInsert, userId?: string): Promise<Expense> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) {
    throw new Error('Sign in to save offline drafts.');
  }
  return enqueueCreateExpense(id, draft);
}

export async function enqueueCreateExpense(userId: string, input: ExpenseInsert): Promise<Expense> {
  const createdAt = new Date().toISOString();
  const expense = expenseFromInsert(userId, input, newUuid(), createdAt);
  const existing = await getDeviceExpense(userId, expense.id);
  if (!existing) {
    await upsertDeviceExpense(userId, expense);
    await applyDeviceExpenseDeltas(userId, expense).catch(() => undefined);
  }
  await enqueuePut('expenses', expense, userId);
  const accountIds = [expense.account_id, expense.to_account_id].filter(Boolean) as string[];
  const accounts = await listDeviceAccounts(userId, true);
  for (const account of accounts.filter((a) => accountIds.includes(a.id))) {
    await enqueuePut('accounts', account, userId);
  }
  return expense;
}

export async function enqueueUpdateExpense(
  userId: string,
  existing: Expense,
  next: Expense
): Promise<Expense> {
  await upsertDeviceExpense(userId, next);
  await applyDeviceExpenseDeltas(userId, existing, true).catch(() => undefined);
  await applyDeviceExpenseDeltas(userId, next).catch(() => undefined);
  await enqueuePut('expenses', next, userId);
  return next;
}

export async function enqueueDeleteExpense(userId: string, existing: Expense): Promise<void> {
  await deleteDeviceExpense(userId, existing.id);
  await applyDeviceExpenseDeltas(userId, existing, true).catch(() => undefined);
  await enqueueDelete('expenses', existing.id, userId);
}

export async function ensureLocalHydrated(userId?: string | null): Promise<void> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id) || isGuest()) return;
  if (hydratedUsers.has(id)) return;
  const ledger = await peekDeviceLedger(id);
  if (ledger.seeded && (ledger.accounts.length || ledger.expenses.length || ledger.profile)) {
    hydratedUsers.add(id);
    return;
  }
  const snaps = await loadLegacySnapshots(id);
  const drafts = await listOfflineDrafts(id);
  await seedDeviceLedger(id, {
    accounts: drafts.length ? applyOutboxToAccounts(snaps.accounts, drafts) : snaps.accounts,
    expenses: drafts.length ? mergeOutboxIntoExpenses(snaps.expenses, drafts) : snaps.expenses,
    budgets: snaps.budgets,
    profile: ledger.profile,
    loans: ledger.loans,
    payments: ledger.payments,
    goals: ledger.goals,
    tasks: ledger.tasks,
    recurring: ledger.recurring,
  });
  hydratedUsers.add(id);
}

async function fetchTable<T>(table: string, map: (row: Record<string, unknown>) => T): Promise<T[]> {
  const pageSize = 1000;
  const all: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase.from(table).select('*').range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Record<string, unknown>[];
    all.push(...rows.map(map));
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

function mapAccount(row: Record<string, unknown>): Account {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    kind: row.kind as Account['kind'],
    balance: Number(row.balance),
    is_archived: Boolean(row.is_archived),
    holder_name: row.holder_name == null ? null : String(row.holder_name),
    is_savings: Boolean(row.is_savings),
    icon_path: row.icon_path == null ? null : String(row.icon_path),
    created_at: String(row.created_at),
  };
}

function mapExpense(row: Record<string, unknown>): Expense {
  return expenseFromInsert(
    String(row.user_id),
    {
      amount: Number(row.amount),
      category: String(row.category),
      note: row.note == null ? null : String(row.note),
      spent_at: String(row.spent_at),
      spent_time: row.spent_time == null ? null : String(row.spent_time).slice(0, 5),
      type: (row.type as Expense['type']) || 'expense',
      account_id: row.account_id == null ? null : String(row.account_id),
      to_account_id: row.to_account_id == null ? null : String(row.to_account_id),
      receipt_path: row.receipt_path == null ? null : String(row.receipt_path),
      counterparty_name: row.counterparty_name == null ? null : String(row.counterparty_name),
      counterparty_bank: row.counterparty_bank == null ? null : String(row.counterparty_bank),
      loan_id: row.loan_id == null ? null : String(row.loan_id),
      fee_amount: Number(row.fee_amount ?? 0),
      count_in_budget: Boolean(row.count_in_budget),
    },
    String(row.id),
    String(row.created_at)
  );
}

export async function pullFromCloud(userId: string): Promise<void> {
  if (isGuestUserId(userId) || isGuest()) return;
  const mode = await getStorageMode(userId);
  if (!cloudSyncEnabled(mode)) return;
  const online = await ensureOnline({ force: getLastOnline() !== true });
  if (!online) return;

  const items = await readOutbox(userId);
  const drop = preferCloudCanonical(mode) && items.length === 0;
  const pending = pendingRowIds(items);

  const [accounts, expenses, budgets, loans, payments, goals, tasks, recurring, profileRes] =
    await Promise.all([
      fetchTable('accounts', mapAccount),
      fetchTable('expenses', mapExpense),
      fetchTable('budgets', (row) => ({
        id: String(row.id),
        user_id: String(row.user_id),
        month_key: String(row.month_key),
        amount: Number(row.amount),
        category: row.category == null ? null : String(row.category),
      })),
      fetchTable('loans', (row) => row as unknown as Loan),
      fetchTable('loan_payments', (row) => row as unknown as LoanPayment),
      fetchTable('goals', (row) => row as unknown as Goal),
      fetchTable('financial_tasks', (row) => row as unknown as FinancialTask),
      fetchTable('recurring_rules', (row) => row as unknown as RecurringRule),
      supabase.from('profiles').select('*').eq('user_id', userId).maybeSingle(),
    ]);

  const current = await peekDeviceLedger(userId);
  const profile = profileRes.data
    ? ({
        user_id: String(profileRes.data.user_id),
        display_name: profileRes.data.display_name ?? null,
        theme: profileRes.data.theme || 'light',
        currency: profileRes.data.currency || 'PKR',
        onboarding_done: Boolean(profileRes.data.onboarding_done),
        notify_daily: Boolean(profileRes.data.notify_daily),
        notify_budget: profileRes.data.notify_budget !== false,
        avatar_path: profileRes.data.avatar_path ?? null,
        phone: profileRes.data.phone ?? null,
        age: profileRes.data.age == null ? null : Number(profileRes.data.age),
      } as Profile)
    : current.profile;

  await replaceDeviceLedger(userId, {
    seeded: true,
    accounts: mergeById(current.accounts, accounts, pendingRowIds(items, 'accounts'), drop),
    expenses: mergeById(current.expenses, expenses, pendingRowIds(items, 'expenses'), drop),
    budgets: mergeById(current.budgets, budgets as Budget[], pendingRowIds(items, 'budgets'), drop),
    loans: mergeById(current.loans, loans, pendingRowIds(items, 'loans'), drop),
    payments: mergeById(current.payments, payments, pendingRowIds(items, 'loan_payments'), drop),
    goals: mergeById(current.goals, goals, pendingRowIds(items, 'goals'), drop),
    tasks: mergeById(current.tasks, tasks, pendingRowIds(items, 'financial_tasks'), drop),
    recurring: mergeById(current.recurring, recurring, pendingRowIds(items, 'recurring_rules'), drop),
    profile: pending.has(userId) ? current.profile : profile,
  });
  notifySync();
}

async function upsertCloud(table: string, row: Record<string, unknown>) {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value !== undefined) payload[key] = value;
  }
  // profiles PK is user_id (no id column) — selecting id breaks profile sync.
  const selectCol = table === 'profiles' ? 'user_id' : 'id';
  const upsertOpts = table === 'profiles' ? { onConflict: 'user_id' } : undefined;
  let result = await supabase
    .from(table)
    .upsert(payload, upsertOpts)
    .select(selectCol)
    .maybeSingle();
  let message = result.error?.message ?? '';
  const droppable = [
    'loan_id',
    'fee_amount',
    'count_in_budget',
    'spent_time',
    'counterparty_name',
    'counterparty_bank',
    'holder_name',
    'is_savings',
    'icon_path',
    'written_off',
    'originated_at',
    'interest_rate',
    'interest_period',
    'interest_grace_days',
    'accrued_interest',
    'last_interest_calc',
    'interest_cap_pct',
    'interest_frozen',
    'interest_paid_total',
    'written_off_principal',
    'written_off_interest',
    'principal_amount',
    'interest_amount',
    'is_subscription',
    'avatar_path',
    'phone',
    'age',
    'notify_budget',
    'notify_daily',
    'custom_categories',
  ];
  while (result.error && droppable.some((col) => new RegExp(col, 'i').test(message))) {
    for (const col of droppable) {
      if (new RegExp(col, 'i').test(message)) delete payload[col];
    }
    result = await supabase
      .from(table)
      .upsert(payload, upsertOpts)
      .select(selectCol)
      .maybeSingle();
    message = result.error?.message ?? '';
  }
  if (result.error) throw new Error(result.error.message);
}

async function remapId(
  userId: string,
  collection: SyncCollection,
  localId: string,
  cloudId: string
) {
  if (localId === cloudId) return;
  const ledger = await peekDeviceLedger(userId);
  if (collection === 'accounts') {
    const account = ledger.accounts.find((a) => a.id === localId);
    if (account) {
      await deleteDeviceAccount(userId, localId);
      await upsertDeviceAccount(userId, { ...account, id: cloudId });
      for (const expense of ledger.expenses) {
        if (expense.account_id === localId || expense.to_account_id === localId) {
          await upsertDeviceExpense(userId, {
            ...expense,
            account_id: expense.account_id === localId ? cloudId : expense.account_id,
            to_account_id: expense.to_account_id === localId ? cloudId : expense.to_account_id,
          });
        }
      }
    }
  }
  if (collection === 'expenses') {
    const expense = ledger.expenses.find((e) => e.id === localId);
    if (expense) {
      await deleteDeviceExpense(userId, localId);
      await upsertDeviceExpense(userId, { ...expense, id: cloudId });
    }
  }
}

async function pushItem(userId: string, item: OutboxItem) {
  if (item.collection === 'receipts') {
    const expense = await getDeviceExpense(userId, item.rowId);
    const localPath = item.localUri || expense?.receipt_path || '';
    const uri = receiptDisplayUri(localPath) ?? localPath;
    if (!uri || !expense) return;
    const response = await fetch(uri);
    const blob = await response.blob();
    const path = cloudReceiptPath(userId, expense.id, uri);
    const ext = path.split('.').pop() || 'jpg';
    const { error } = await supabase.storage.from('receipts').upload(path, blob, {
      contentType: blob.type || `image/${ext}`,
      upsert: true,
    });
    if (error) throw new Error(error.message);
    const next = { ...expense, receipt_path: path };
    await upsertDeviceExpense(userId, next);
    await upsertCloud('expenses', asRecord(next));
    return;
  }

  const table =
    item.collection === 'profiles'
      ? 'profiles'
      : item.collection === 'loan_payments'
        ? 'loan_payments'
        : item.collection === 'financial_tasks'
          ? 'financial_tasks'
          : item.collection === 'recurring_rules'
            ? 'recurring_rules'
            : item.collection;

  if (item.op === 'delete') {
    const { error } =
      table === 'profiles'
        ? await supabase.from('profiles').delete().eq('user_id', userId)
        : await supabase.from(table).delete().eq('id', item.rowId);
    if (error) throw new Error(error.message);
    return;
  }

  const payload = { ...(item.row ?? {}) };
  if (item.collection === 'profiles') {
    const cleaned: Record<string, unknown> = { ...payload, user_id: userId };
    delete cleaned.id;
    cleaned.updated_at = new Date().toISOString();
    await upsertCloud('profiles', cleaned);
    return;
  }

  // Every cloud row must carry the owner — missing user_id is a common silent fail.
  if (!payload.user_id) payload.user_id = userId;

  if (payload.id && !isUuid(String(payload.id))) {
    const localId = String(payload.id);
    delete payload.id;
    const inserted = await supabase.from(table).insert(payload).select('id').single();
    if (inserted.error) {
      // Already uploaded earlier under a different id — treat as done.
      const msg = inserted.error.message.toLowerCase();
      if (msg.includes('duplicate') || msg.includes('unique')) return;
      throw new Error(inserted.error.message);
    }
    const cloudId = String(inserted.data?.id ?? '');
    if (cloudId) await remapId(userId, item.collection, localId, cloudId);
    return;
  }

  await upsertCloud(table, payload);
}

export async function syncOfflineDrafts(userId: string, opts?: { force?: boolean }): Promise<number> {
  if (!userId || isGuestUserId(userId) || isGuest()) return 0;
  const mode = await getStorageMode(userId);
  if (!cloudSyncEnabled(mode)) {
    lastSyncError = 'Cloud backup is off. Turn it on in Settings → Storage.';
    return 0;
  }
  if (syncing) return 0;
  const force = Boolean(opts?.force);
  const now = Date.now();
  if (!force && now - lastSyncFailAt < SYNC_FAIL_COOLDOWN_MS) return 0;
  if (!force && now - lastSyncAttemptAt < SYNC_MIN_GAP_MS) return 0;

  // Always re-probe when forced or previously offline — stale false blocked Sync forever.
  const online = await ensureOnline({ force: force || getLastOnline() !== true });
  if (!online) {
    lastSyncError = 'You appear offline. Check your connection and try again.';
    return 0;
  }

  lastSyncAttemptAt = Date.now();
  const items = await readOutbox(userId);
  if (!items.length) {
    syncing = true;
    try {
      await pullFromCloud(userId);
      lastSyncError = null;
    } catch (err) {
      if (!isNetworkError(err)) {
        lastSyncError = err instanceof Error ? err.message : String(err);
        lastSyncFailAt = Date.now();
      }
    } finally {
      syncing = false;
      notifySync();
    }
    return 0;
  }

  syncing = true;
  const remaining: OutboxItem[] = [];
  let synced = 0;
  try {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const failKey = `${item.collection}:${item.rowId}:${item.op}`;
      try {
        await pushItem(userId, item);
        synced += 1;
        lastSyncError = null;
        lastSyncFailAt = 0;
        itemFailCounts.delete(failKey);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (isNetworkError(err)) {
          remaining.push(item, ...items.slice(i + 1));
          lastSyncError = message;
          lastSyncFailAt = Date.now();
          break;
        }
        const fails = (itemFailCounts.get(failKey) ?? 0) + 1;
        itemFailCounts.set(failKey, fails);
        lastSyncError = message;
        lastSyncFailAt = Date.now();
        // One bad row must not freeze the whole outbox — keep trying others.
        if (fails < POISON_DROP_AFTER) {
          remaining.push(item);
        } else {
          itemFailCounts.delete(failKey);
          // Drop poison after repeated non-network failures so the banner can clear.
          lastSyncError = `Skipped a change that could not upload (${item.collection}).`;
        }
      }
    }
    await writeOutbox(userId, remaining);
    if (remaining.length === 0) {
      try {
        await pullFromCloud(userId);
      } catch {
        // Local copy is already the live ledger.
      }
    }
    return synced;
  } finally {
    syncing = false;
    // One notify at the end — never from mid-sync — so UI refresh can't re-enter sync.
    notifySync();
  }
}

export async function requestSync(userId?: string, opts?: { force?: boolean }) {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) return 0;
  await ensureLocalHydrated(id);
  return syncOfflineDrafts(id, opts).catch(() => 0);
}

export function startBackgroundSync() {
  if (syncStarted) return;
  syncStarted = true;
  startConnectivityWatcher();
  const tick = (force = false) => {
    const id = ownerId();
    if (!id || isGuestUserId(id)) return;
    void requestSync(id, force ? { force: true } : undefined);
  };
  AppState.addEventListener('change', (state) => {
    if (state === 'active') tick(true);
  });
  subscribeConnectivity((online) => {
    if (online) tick(true);
  });
  setInterval(() => tick(false), 15000);
  setTimeout(() => tick(true), 600);
}
