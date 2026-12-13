import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { AppState, Platform } from 'react-native';

import type { Account } from '@/constants/Banks';
import {
  applyDeviceExpenseDeltas,
  deleteDeviceAccount,
  deleteDeviceExpense,
  getDeviceExpense,
  listDeviceAccounts,
  listDeviceBudgets,
  listDeviceExpenses,
  loadLegacySnapshots,
  mergeById,
  mutateDeviceLedger,
  peekDeviceLedger,
  seedDeviceLedger,
  upsertDeviceAccount,
  upsertDeviceExpense,
  type LegacyFinancialTask,
} from '@/lib/deviceLedger';
import {
  ensureOnline,
  getLastOnline,
  startConnectivityWatcher,
  subscribeConnectivity,
} from '@/lib/connectivity';
import type { Goal } from '@/lib/goals';
import { isGuest, isGuestUserId } from '@/lib/guest';
import { isLocalExpenseId, isUuid, newUuid } from '@/lib/ids';
import { applyDeltasToAccounts, newDeviceId } from '@/lib/localLedger';
import { isTransientSyncError } from '@/lib/network';
import { cloudReceiptPath, isLocalReceiptPath, receiptDisplayUri } from '@/lib/receipts';
import { getSessionCacheUser } from '@/lib/sessionCache';
import {
  cloudSyncEnabled,
  getStorageMode,
  preferCloudCanonical,
  type StorageMode,
} from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';
import type {
  Budget,
  Expense,
  ExpenseInsert,
  Loan,
  LoanPayment,
  Profile,
  RecurringRule,
} from '@/types/expense';

export { isLocalExpenseId };

const LEGACY_DRAFTS_KEY = 'wallex_offline_drafts';
const OUTBOX_KEY = (userId: string) => `wallex_outbox:${userId}`;
const QUARANTINE_KEY = (userId: string) => `wallex_outbox_quarantine:${userId}`;
const SNAP_ACCOUNTS_KEY = (userId: string) => `wallex_snap_accounts:${userId}`;
const SNAP_EXPENSES_KEY = (userId: string) => `wallex_snap_expenses:${userId}`;
const SNAP_BUDGETS_KEY = (userId: string) => `wallex_snap_budgets:${userId}`;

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
  /** True only when the row was created locally and has never reached the cloud. */
  isNew?: boolean;
};

export type QuarantinedOutboxItem = {
  item: OutboxItem;
  error: string;
  quarantinedAt: string;
};

export type OfflineDraft = {
  id: string;
  createdAt: string;
  op: 'create' | 'update' | 'delete';
  expense: Expense;
  previous?: Expense;
};

type LegacyDraft = ExpenseInsert & { id: string; createdAt: string; op?: string; expense?: Expense };

const PUT_ORDER: Record<SyncCollection, number> = {
  profiles: 0,
  accounts: 1,
  loans: 2,
  expenses: 3,
  loan_payments: 4,
  budgets: 5,
  goals: 6,
  financial_tasks: 7,
  recurring_rules: 8,
  receipts: 9,
};

const DELETE_ORDER: Record<SyncCollection, number> = {
  receipts: 0,
  recurring_rules: 1,
  financial_tasks: 2,
  goals: 3,
  budgets: 4,
  loan_payments: 5,
  expenses: 6,
  loans: 7,
  accounts: 8,
  profiles: 9,
};

const syncListeners = new Set<() => void>();
let syncing = false;
let syncStarted = false;
let syncUserId: string | null = null;
let lastSyncError: string | null = null;
let hydratedUsers = new Set<string>();
const inFlightHydration = new Map<string, Promise<void>>();
/** Per-user promise chain serializing all outbox read-modify-write operations. */
const outboxChains = new Map<string, Promise<void>>();
/** Prevent read-triggered sync storms (home load fires several list* -> requestSync). */
let lastSyncAttemptAt = 0;
let lastSyncFailAt = 0;
const SYNC_MIN_GAP_MS = 4_000;
const SYNC_FAIL_COOLDOWN_MS = 12_000;
/** Quarantine rows that keep failing with permanent non-transient errors so one poison item can't block the queue. */
const itemFailCounts = new Map<string, number>();
const POISON_DROP_AFTER = 4;

function notifySync() {
  syncListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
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
  inFlightHydration.clear();
}

/** Full in-memory reset on sign-out or cross-account switch. */
export function resetOfflineRuntimeState() {
  syncUserId = null;
  lastSyncError = null;
  lastSyncAttemptAt = 0;
  lastSyncFailAt = 0;
  hydratedUsers = new Set();
  inFlightHydration.clear();
  itemFailCounts.clear();
  notifySync();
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
    isNew: draft.op === 'create' ? true : undefined,
  }));
}

async function readOutboxUnlocked(userId: string): Promise<OutboxItem[]> {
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

async function writeOutboxUnlocked(userId: string, items: OutboxItem[]) {
  if (!items.length) {
    await AsyncStorage.removeItem(OUTBOX_KEY(userId));
    return;
  }
  await AsyncStorage.setItem(OUTBOX_KEY(userId), JSON.stringify(items));
}

function mutateOutbox<T>(
  userId: string,
  fn: (items: OutboxItem[]) => Promise<{ next?: OutboxItem[]; result: T }> | { next?: OutboxItem[]; result: T }
): Promise<T> {
  const prev = outboxChains.get(userId) ?? Promise.resolve();
  const run = prev.then(async () => {
    const items = await readOutboxUnlocked(userId);
    const out = await fn(items);
    if (out.next !== undefined) {
      await writeOutboxUnlocked(userId, out.next);
    }
    return out.result;
  });
  outboxChains.set(
    userId,
    run.then(
      () => undefined,
      () => undefined
    )
  );
  return run;
}

async function readOutbox(userId: string): Promise<OutboxItem[]> {
  return mutateOutbox(userId, (items) => ({ result: items }));
}

async function quarantineItem(userId: string, item: OutboxItem, error: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(QUARANTINE_KEY(userId));
    const list: QuarantinedOutboxItem[] = raw ? JSON.parse(raw) : [];
    const safeList = Array.isArray(list) ? list : [];
    safeList.push({
      item,
      error: error.slice(0, 400),
      quarantinedAt: new Date().toISOString(),
    });
    await AsyncStorage.setItem(QUARANTINE_KEY(userId), JSON.stringify(safeList.slice(-50)));
  } catch {
    // ignore quarantine persistence failures
  }
}

export async function listPendingSync(userId?: string): Promise<OutboxItem[]> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) return [];
  return readOutbox(id);
}

export async function hasPendingOutbox(
  userId: string,
  collection?: SyncCollection,
  rowId?: string
): Promise<boolean> {
  if (!userId || isGuestUserId(userId)) return false;
  const items = await readOutbox(userId);
  return items.some((item) => {
    if (collection && item.collection !== collection) return false;
    if (rowId && item.rowId !== rowId) return false;
    return true;
  });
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
  await mutateOutbox(id, () => ({ next: [], result: undefined }));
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
  const matching = items.filter(same);
  const rest = items.filter((item) => !same(item));

  if (next.op === 'delete') {
    // Only drop without sending a cloud delete when the row was created locally and NEVER synced.
    const onlyUnsyncedCreate =
      matching.length > 0 && matching.every((item) => item.op === 'put' && item.isNew === true);
    if (onlyUnsyncedCreate) {
      return rest;
    }
    return [...rest, next];
  }

  // Put: preserve isNew if replacing an unsynced local creation, and supersede any queued delete.
  const wasUnsyncedCreate =
    matching.length > 0 && matching.every((item) => item.op === 'put' && item.isNew === true);
  const merged: OutboxItem = wasUnsyncedCreate ? { ...next, isNew: true } : next;
  return [...rest, merged];
}

function sortOutboxForPush(items: OutboxItem[]): OutboxItem[] {
  return [...items].sort((a, b) => {
    if (a.op !== b.op) return a.op === 'put' ? -1 : 1;
    const order =
      a.op === 'put'
        ? (PUT_ORDER[a.collection] ?? 50) - (PUT_ORDER[b.collection] ?? 50)
        : (DELETE_ORDER[a.collection] ?? 50) - (DELETE_ORDER[b.collection] ?? 50);
    if (order !== 0) return order;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export async function enqueuePut(
  collection: SyncCollection,
  row: object,
  userId?: string,
  opts?: { isNew?: boolean }
): Promise<void> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id)) return;
  const mode = await getStorageMode(id);
  if (!cloudSyncEnabled(mode)) return;
  const record = asRecord(row);
  const rowId = String(record.id ?? record.user_id ?? '');
  if (!rowId) return;
  await mutateOutbox(id, (items) => ({
    next: coalesceOutbox(items, {
      id: newUuid(),
      createdAt: new Date().toISOString(),
      collection,
      op: 'put',
      rowId,
      row: record,
      isNew: opts?.isNew,
    }),
    result: undefined,
  }));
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
  await mutateOutbox(id, (items) => ({
    next: coalesceOutbox(items, {
      id: newUuid(),
      createdAt: new Date().toISOString(),
      collection,
      op: 'delete',
      rowId,
    }),
    result: undefined,
  }));
  notifySync();
}

export async function enqueueReceipt(expenseId: string, localUri: string, userId?: string): Promise<void> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id) || !localUri) return;
  const mode = await getStorageMode(id);
  if (!cloudSyncEnabled(mode)) return;
  await mutateOutbox(id, (items) => ({
    next: coalesceOutbox(items, {
      id: newUuid(),
      createdAt: new Date().toISOString(),
      collection: 'receipts',
      op: 'put',
      rowId: expenseId,
      localUri,
    }),
    result: undefined,
  }));
  notifySync();
}

export async function enqueueFullBackup(userId: string): Promise<void> {
  if (!userId || isGuestUserId(userId)) return;
  const mode = await getStorageMode(userId);
  if (!cloudSyncEnabled(mode)) return;
  const ledger = await peekDeviceLedger(userId);
  const now = new Date().toISOString();

  await mutateOutbox(userId, (existing) => {
    let items = existing;
    const addPut = (collection: SyncCollection, row: object) => {
      const record = asRecord(row);
      const rowId = String(record.id ?? record.user_id ?? '');
      if (!rowId) return;
      items = coalesceOutbox(items, {
        id: newUuid(),
        createdAt: now,
        collection,
        op: 'put',
        rowId,
        row: record,
      });
    };

    if (ledger.profile) addPut('profiles', ledger.profile);
    for (const row of ledger.accounts) addPut('accounts', row);
    for (const row of ledger.loans) addPut('loans', row);
    for (const row of ledger.expenses) {
      addPut('expenses', row);
      if (isLocalReceiptPath(row.receipt_path) && row.receipt_path) {
        items = coalesceOutbox(items, {
          id: newUuid(),
          createdAt: now,
          collection: 'receipts',
          op: 'put',
          rowId: row.id,
          localUri: row.receipt_path,
        });
      }
    }
    for (const row of ledger.payments) addPut('loan_payments', row);
    for (const row of ledger.budgets) addPut('budgets', row);
    for (const row of ledger.goals) addPut('goals', row);
    for (const row of ledger.tasks) addPut('financial_tasks', row);
    for (const row of ledger.recurring) addPut('recurring_rules', row);
    return { next: items, result: undefined };
  });

  notifySync();
}

export async function onStorageModeChanged(
  userId: string,
  next: StorageMode,
  previous: StorageMode
): Promise<void> {
  if (!cloudSyncEnabled(next)) {
    // Switching to phone-only: drop pending cloud uploads so stale items never fire unexpectedly later.
    await clearOfflineDrafts(userId);
    lastSyncError = null;
    return;
  }
  if (cloudSyncEnabled(next) && !cloudSyncEnabled(previous)) {
    await enqueueFullBackup(userId);
  }
  if (cloudSyncEnabled(next)) void requestSync(userId, { force: true });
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
  const local = !isGuestUserId(id) ? await listDeviceAccounts(id, true).catch(() => []) : [];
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
  await enqueuePut('expenses', expense, userId, { isNew: true });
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
  const inflight = inFlightHydration.get(id);
  if (inflight) return inflight;

  const task = (async () => {
    const ledger = await peekDeviceLedger(id);
    if (ledger.seeded && (ledger.accounts.length || ledger.expenses.length || ledger.profile)) {
      hydratedUsers.add(id);
      return;
    }
    const snaps = await loadLegacySnapshots(id);
    const drafts = await listOfflineDrafts(id);
    if (
      snaps.accounts.length ||
      snaps.expenses.length ||
      snaps.budgets.length ||
      drafts.length ||
      !ledger.seeded
    ) {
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
    }
    hydratedUsers.add(id);
  })().finally(() => {
    inFlightHydration.delete(id);
  });

  inFlightHydration.set(id, task);
  return task;
}

async function fetchTable<T>(table: string, map: (row: Record<string, unknown>) => T): Promise<T[]> {
  const pageSize = 1000;
  const all: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) {
      if (/does not exist|schema cache|relation/i.test(error.message)) {
        return all;
      }
      throw new Error(error.message);
    }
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
    balance: Number(row.balance ?? 0),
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
      amount: Number(row.amount ?? 0),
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

function mapLoan(row: Record<string, unknown>): Loan {
  const rateRaw = row.interest_rate;
  const rawOrigin = row.originated_at ?? row.created_at;
  const originStr =
    typeof rawOrigin === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawOrigin)
      ? rawOrigin.slice(0, 10)
      : new Date().toISOString().slice(0, 10);
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    direction: row.direction === 'borrowed' ? 'borrowed' : 'lent',
    person_name: String(row.person_name ?? ''),
    amount: Number(row.amount ?? 0),
    remaining: Number(row.remaining ?? 0),
    account_id: row.account_id == null ? null : String(row.account_id),
    due_date: row.due_date == null ? null : String(row.due_date),
    note: row.note == null ? null : String(row.note),
    originated_at: originStr,
    status: row.status === 'paid' || row.status === 'partial' ? row.status : 'open',
    created_at: String(row.created_at),
    written_off: Boolean(row.written_off),
    written_off_principal: Number(row.written_off_principal ?? 0),
    written_off_interest: Number(row.written_off_interest ?? 0),
    interest_rate: rateRaw == null ? null : Number(rateRaw),
    interest_period:
      row.interest_period === 'monthly' || row.interest_period === 'yearly'
        ? row.interest_period
        : null,
    interest_grace_days: Number(row.interest_grace_days ?? 0),
    accrued_interest: Number(row.accrued_interest ?? 0),
    last_interest_calc: row.last_interest_calc == null ? null : String(row.last_interest_calc),
    interest_cap_pct: row.interest_cap_pct == null ? null : Number(row.interest_cap_pct),
    interest_frozen: Boolean(row.interest_frozen),
    interest_paid_total: Number(row.interest_paid_total ?? 0),
  };
}

function mapLoanPayment(row: Record<string, unknown>): LoanPayment {
  const amount = Number(row.amount ?? 0);
  const interestAmount = Number(row.interest_amount ?? 0);
  const rawPrincipal = row.principal_amount;
  const parsedPrincipal = rawPrincipal == null || rawPrincipal === '' ? NaN : Number(rawPrincipal);
  const principalAmount =
    !Number.isFinite(parsedPrincipal) || (parsedPrincipal === 0 && amount > interestAmount + 0.001)
      ? Math.max(0, amount - interestAmount)
      : parsedPrincipal;
  return {
    id: String(row.id),
    loan_id: String(row.loan_id),
    user_id: String(row.user_id),
    amount,
    interest_amount: interestAmount,
    principal_amount: principalAmount,
    account_id: row.account_id == null ? null : String(row.account_id),
    paid_at: String(row.paid_at),
    note: row.note == null ? null : String(row.note),
    created_at: String(row.created_at),
    fee_amount: Number(row.fee_amount ?? 0),
  };
}

function mapGoal(row: Record<string, unknown>): Goal {
  const target = Number(row.target_amount ?? 0);
  const saved = Number(row.saved_amount ?? 0);
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    title: String(row.title ?? ''),
    target_amount: target,
    saved_amount: saved,
    deadline: row.deadline == null ? null : String(row.deadline),
    note: row.note == null ? null : String(row.note),
    status: row.status === 'done' || (target > 0 && saved >= target) ? 'done' : 'open',
    created_at: String(row.created_at),
  };
}

function mapRecurring(row: Record<string, unknown>): RecurringRule {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    title: String(row.title ?? ''),
    amount: Number(row.amount ?? 0),
    category: String(row.category ?? 'Other'),
    type: row.type === 'income' ? 'income' : 'expense',
    account_id: row.account_id == null ? null : String(row.account_id),
    day_of_month: Number(row.day_of_month ?? 1),
    active: row.active !== false,
    is_subscription: Boolean(row.is_subscription),
    last_generated_month:
      row.last_generated_month == null ? null : String(row.last_generated_month),
  };
}

function mapLegacyTask(row: Record<string, unknown>): LegacyFinancialTask {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    title: String(row.title ?? ''),
    due_date: row.due_date == null ? null : String(row.due_date),
    amount: row.amount == null ? null : Number(row.amount),
    is_done: Boolean(row.is_done),
    created_at: String(row.created_at),
  };
}

export async function pullFromCloud(userId: string): Promise<void> {
  if (isGuestUserId(userId) || isGuest()) return;
  const mode = await getStorageMode(userId);
  if (!cloudSyncEnabled(mode)) return;
  const online = await ensureOnline({ force: getLastOnline() !== true });
  if (!online) return;

  // Guard: verify live authenticated session matches userId before pulling (prevents expired JWT
  // causing RLS to return empty tables and wiping local data in 'cloud' mode).
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr || !sessionData.session || sessionData.session.user?.id !== userId) {
    return;
  }

  const itemsBefore = await readOutbox(userId);

  const [accounts, expenses, budgets, loans, payments, goals, tasks, recurring, profileRes] =
    await Promise.all([
      fetchTable('accounts', mapAccount),
      fetchTable('expenses', mapExpense),
      fetchTable('budgets', (row) => ({
        id: String(row.id),
        user_id: String(row.user_id),
        month_key: String(row.month_key),
        amount: Number(row.amount ?? 0),
        category: row.category == null ? null : String(row.category),
      })),
      fetchTable('loans', mapLoan),
      fetchTable('loan_payments', mapLoanPayment),
      fetchTable('goals', mapGoal),
      fetchTable('financial_tasks', mapLegacyTask),
      fetchTable('recurring_rules', mapRecurring),
      supabase.from('profiles').select('*').eq('user_id', userId).maybeSingle(),
    ]);

  if (profileRes.error && !/does not exist|schema cache|relation/i.test(profileRes.error.message)) {
    throw new Error(profileRes.error.message);
  }

  // Merge atomically inside the ledger write lock using a fresh outbox snapshot so any local
  // writes performed while cloud tables were downloading are never clobbered.
  await mutateDeviceLedger(userId, async (current) => {
    const latestItems = await readOutbox(userId);
    const drop = preferCloudCanonical(mode) && itemsBefore.length === 0 && latestItems.length === 0;
    const pendingProfile = latestItems.some((item) => item.collection === 'profiles');
    const profile: Profile | null = profileRes.data
      ? {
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
        }
      : current.profile;

    return {
      seeded: true,
      accounts: mergeById(current.accounts, accounts, pendingRowIds(latestItems, 'accounts'), drop),
      expenses: mergeById(current.expenses, expenses, pendingRowIds(latestItems, 'expenses'), drop),
      budgets: mergeById(
        current.budgets,
        budgets as Budget[],
        pendingRowIds(latestItems, 'budgets'),
        drop
      ),
      loans: mergeById(current.loans, loans, pendingRowIds(latestItems, 'loans'), drop),
      payments: mergeById(
        current.payments,
        payments,
        pendingRowIds(latestItems, 'loan_payments'),
        drop
      ),
      goals: mergeById(current.goals, goals, pendingRowIds(latestItems, 'goals'), drop),
      tasks: mergeById(
        current.tasks,
        tasks,
        pendingRowIds(latestItems, 'financial_tasks'),
        drop
      ),
      recurring: mergeById(
        current.recurring,
        recurring,
        pendingRowIds(latestItems, 'recurring_rules'),
        drop
      ),
      profile: pendingProfile ? current.profile : profile,
    };
  });

  notifySync();
}

const DROPPABLE_CLOUD_COLUMNS = [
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
] as const;

async function upsertCloud(table: string, row: Record<string, unknown>) {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value !== undefined) payload[key] = value;
  }
  // profiles PK is user_id (no id column) — selecting id breaks profile sync.
  const selectCol = table === 'profiles' ? 'user_id' : 'id';
  const upsertOpts =
    table === 'profiles'
      ? { onConflict: 'user_id' }
      : table === 'budgets'
        ? { onConflict: 'user_id,month_key,category' }
        : undefined;

  let result = await supabase
    .from(table)
    .upsert(payload, upsertOpts)
    .select(selectCol)
    .maybeSingle();

  for (let attempt = 0; attempt < 12 && result.error; attempt += 1) {
    const message = result.error.message ?? '';
    // Only drop columns when Postgres/PostgREST complains about an unknown/missing column.
    if (!/column|schema cache|could not find/i.test(message)) break;
    let droppedAny = false;
    for (const col of DROPPABLE_CLOUD_COLUMNS) {
      if (col in payload && new RegExp(`\\b${col}\\b`, 'i').test(message)) {
        delete payload[col];
        droppedAny = true;
      }
    }
    if (!droppedAny) break;
    result = await supabase
      .from(table)
      .upsert(payload, upsertOpts)
      .select(selectCol)
      .maybeSingle();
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
    if (Platform.OS !== 'web' && uri.startsWith('file://')) {
      const info = await FileSystem.getInfoAsync(uri).catch(() => ({ exists: false }));
      if (!info.exists) return;
    }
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
    // Safety belt: never delete profiles row via generic outbox (could cascade-delete auth on legacy schemas).
    if (table === 'profiles') return;
    // Skip legacy non-UUID local IDs — they never existed in Postgres UUID columns.
    if (!isUuid(item.rowId)) return;
    const { error } = await supabase.from(table).delete().eq('id', item.rowId);
    if (error) {
      if (/does not exist|schema cache|relation/i.test(error.message)) return;
      throw new Error(error.message);
    }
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

  // Verify live session belongs to userId before attempting cloud pushes.
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr || !sessionData.session || sessionData.session.user?.id !== userId) {
    lastSyncError = 'Session expired. Please sign in again to sync.';
    lastSyncFailAt = Date.now();
    return 0;
  }

  lastSyncAttemptAt = Date.now();
  const snapshot = sortOutboxForPush(await readOutbox(userId));
  if (!snapshot.length) {
    syncing = true;
    try {
      await pullFromCloud(userId);
      lastSyncError = null;
    } catch (err) {
      if (!isTransientSyncError(err)) {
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
  const completedIds = new Set<string>();
  let synced = 0;
  try {
    for (let i = 0; i < snapshot.length; i += 1) {
      const item = snapshot[i];
      const failKey = `${item.collection}:${item.rowId}:${item.op}`;
      try {
        await pushItem(userId, item);
        completedIds.add(item.id);
        synced += 1;
        lastSyncError = null;
        lastSyncFailAt = 0;
        itemFailCounts.delete(failKey);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Transient network / 5xx / 429 / Abort / JWT errors MUST NEVER drop or quarantine rows.
        if (isTransientSyncError(err)) {
          lastSyncError = message;
          lastSyncFailAt = Date.now();
          break;
        }
        const fails = (itemFailCounts.get(failKey) ?? 0) + 1;
        itemFailCounts.set(failKey, fails);
        lastSyncError = message;
        lastSyncFailAt = Date.now();
        // Quarantine permanent 4xx poison items after repeated failures instead of silently losing them.
        if (fails >= POISON_DROP_AFTER) {
          itemFailCounts.delete(failKey);
          await quarantineItem(userId, item, message);
          completedIds.add(item.id);
          lastSyncError = `Skipped a change that could not upload (${item.collection}).`;
        }
      }
    }

    // Remove ONLY the exact item IDs processed in this pass so concurrent user edits stay intact!
    const remainingCount = await mutateOutbox(userId, (latest) => {
      const next = latest.filter((item) => !completedIds.has(item.id));
      return { next, result: next.length };
    });

    if (remainingCount === 0) {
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
