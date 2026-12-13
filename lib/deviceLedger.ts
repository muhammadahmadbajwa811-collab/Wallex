import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import type { Account } from '@/constants/Banks';
import type { Goal } from '@/lib/goals';
import { GUEST_USER_ID, isGuestUserId } from '@/lib/guest';
import { roundMoney } from '@/lib/ledgerMath';
import { applyDeltasToAccounts } from '@/lib/localLedger';
import { getSessionCacheUser } from '@/lib/sessionCache';
import type { Budget, Expense, Loan, LoanPayment, Profile, RecurringRule } from '@/types/expense';

export type LegacyFinancialTask = {
  id: string;
  user_id: string;
  title: string;
  due_date: string | null;
  amount: number | null;
  is_done: boolean;
  created_at: string;
};

const LEDGER_KEY = (userId: string) => `wallex_ledger:${userId}`;
const GUEST_EXTRAS_KEY = 'wallex_guest_extras_v1';
const SNAP_ACCOUNTS_KEY = (userId: string) => `wallex_snap_accounts:${userId}`;
const SNAP_EXPENSES_KEY = (userId: string) => `wallex_snap_expenses:${userId}`;
const SNAP_BUDGETS_KEY = (userId: string) => `wallex_snap_budgets:${userId}`;

export type DeviceLedger = {
  seeded: boolean;
  accounts: Account[];
  expenses: Expense[];
  budgets: Budget[];
  loans: Loan[];
  payments: LoanPayment[];
  goals: Goal[];
  tasks: LegacyFinancialTask[];
  recurring: RecurringRule[];
  profile: Profile | null;
};

const emptyLedger = (): DeviceLedger => ({
  seeded: false,
  accounts: [],
  expenses: [],
  budgets: [],
  loans: [],
  payments: [],
  goals: [],
  tasks: [],
  recurring: [],
  profile: null,
});

const memory = new Map<string, DeviceLedger>();
const writeChains = new Map<string, Promise<void>>();

function storageKey(userId: string) {
  if (isGuestUserId(userId)) return GUEST_EXTRAS_KEY;
  return LEDGER_KEY(userId);
}

/** File-backed ledger path on native (avoids Android AsyncStorage 2 MB CursorWindow limit). */
function ledgerFilePath(userId: string): string | null {
  if (Platform.OS === 'web' || !FileSystem.documentDirectory) return null;
  const safe = userId.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${FileSystem.documentDirectory}wallex_ledgers/${safe}.json`;
}

async function ensureLedgerDir(): Promise<void> {
  if (Platform.OS === 'web' || !FileSystem.documentDirectory) return;
  const dir = `${FileSystem.documentDirectory}wallex_ledgers`;
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  }
}

function ownerId(userId?: string | null) {
  return userId ?? getSessionCacheUser();
}

function sortExpenses(rows: Expense[]) {
  return [...rows].sort((a, b) => {
    if (a.spent_at === b.spent_at) return b.created_at.localeCompare(a.created_at);
    return b.spent_at.localeCompare(a.spent_at);
  });
}

function hydrateParsed(raw: string): DeviceLedger {
  const parsed = JSON.parse(raw) as Partial<DeviceLedger> & {
    accounts?: Account[];
    expenses?: Expense[];
    budgets?: Budget[];
  };
  return {
    seeded: Boolean(parsed.seeded) || Boolean(parsed.accounts?.length || parsed.expenses?.length),
    accounts: parsed.accounts ?? [],
    expenses: parsed.expenses ?? [],
    budgets: parsed.budgets ?? [],
    loans: parsed.loans ?? [],
    payments: parsed.payments ?? [],
    goals: parsed.goals ?? [],
    tasks: parsed.tasks ?? [],
    recurring: parsed.recurring ?? [],
    profile: parsed.profile ?? null,
  };
}

async function readRaw(userId: string): Promise<DeviceLedger> {
  const cached = memory.get(userId);
  if (cached) return cached;

  // 1) Prefer native FileSystem JSON (no 2 MB SQLite CursorWindow ceiling).
  const filePath = ledgerFilePath(userId);
  if (filePath) {
    try {
      const info = await FileSystem.getInfoAsync(filePath);
      if (info.exists) {
        const raw = await FileSystem.readAsStringAsync(filePath);
        if (raw) {
          const next = hydrateParsed(raw);
          memory.set(userId, next);
          return next;
        }
      }
    } catch {
      // Fall through to AsyncStorage legacy key below.
    }
  }

  // 2) Legacy AsyncStorage fallback (migrates transparently to FileSystem on next write).
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    if (!raw) {
      const empty = emptyLedger();
      memory.set(userId, empty);
      return empty;
    }
    const next = hydrateParsed(raw);
    memory.set(userId, next);
    return next;
  } catch (err) {
    // NEVER cache emptyLedger() on read failure — otherwise the next write wipes the user's ledger!
    if (__DEV__) {
      console.warn('deviceLedger read error:', err);
    }
    return emptyLedger();
  }
}

async function writeRaw(userId: string, next: DeviceLedger) {
  const serialized = JSON.stringify(next);
  const filePath = ledgerFilePath(userId);
  if (filePath) {
    await ensureLedgerDir();
    const tmp = `${filePath}.tmp`;
    await FileSystem.writeAsStringAsync(tmp, serialized);
    await FileSystem.moveAsync({ from: tmp, to: filePath });
    // Keep AsyncStorage lightweight: drop old bulky monolithic key once file write succeeds.
    void AsyncStorage.removeItem(storageKey(userId)).catch(() => undefined);
    if (!isGuestUserId(userId)) {
      void AsyncStorage.multiRemove([
        SNAP_ACCOUNTS_KEY(userId),
        SNAP_EXPENSES_KEY(userId),
        SNAP_BUDGETS_KEY(userId),
      ]).catch(() => undefined);
    }
  } else {
    await AsyncStorage.setItem(storageKey(userId), serialized);
  }
  // Update RAM cache ONLY after disk persistence succeeds.
  memory.set(userId, next);
}

export function mutateDeviceLedger(
  userId: string,
  fn: (state: DeviceLedger) => Promise<DeviceLedger | void> | DeviceLedger | void
): Promise<DeviceLedger> {
  const prev = writeChains.get(userId) ?? Promise.resolve();
  const run = prev.then(async () => {
    const state = await readRaw(userId);
    const next = (await fn(state)) ?? state;
    await writeRaw(userId, next);
    return next;
  });
  writeChains.set(
    userId,
    run.then(
      () => undefined,
      () => undefined
    )
  );
  return run;
}

export async function peekDeviceLedger(userId?: string | null): Promise<DeviceLedger> {
  const id = ownerId(userId);
  if (!id) return emptyLedger();
  return readRaw(id);
}

export async function replaceDeviceLedger(userId: string, next: DeviceLedger): Promise<DeviceLedger> {
  return mutateDeviceLedger(userId, () => ({ ...next, seeded: true }));
}

export async function markDeviceLedgerSeeded(userId: string) {
  await mutateDeviceLedger(userId, (s) => ({ ...s, seeded: true }));
}

export async function seedDeviceLedger(
  userId: string,
  patch: Partial<DeviceLedger>
): Promise<DeviceLedger> {
  return mutateDeviceLedger(userId, (s) => ({
    ...s,
    ...patch,
    seeded: true,
    accounts: patch.accounts ?? s.accounts,
    expenses: patch.expenses ?? s.expenses,
    budgets: patch.budgets ?? s.budgets,
    loans: patch.loans ?? s.loans,
    payments: patch.payments ?? s.payments,
    goals: patch.goals ?? s.goals,
    tasks: patch.tasks ?? s.tasks,
    recurring: patch.recurring ?? s.recurring,
    profile: patch.profile !== undefined ? patch.profile : s.profile,
  }));
}

export async function loadLegacySnapshots(userId: string): Promise<{
  accounts: Account[];
  expenses: Expense[];
  budgets: Budget[];
}> {
  const parse = async <T>(key: string): Promise<T[]> => {
    try {
      const raw = await AsyncStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T[]) : [];
    } catch {
      return [];
    }
  };
  const [accounts, expenses, budgets] = await Promise.all([
    parse<Account>(SNAP_ACCOUNTS_KEY(userId)),
    parse<Expense>(SNAP_EXPENSES_KEY(userId)),
    parse<Budget>(SNAP_BUDGETS_KEY(userId)),
  ]);
  return { accounts, expenses, budgets };
}

export async function listDeviceAccounts(userId: string, includeArchived = false): Promise<Account[]> {
  const state = await readRaw(userId);
  return includeArchived ? state.accounts : state.accounts.filter((a) => !a.is_archived);
}

export async function getDeviceAccount(userId: string, id: string): Promise<Account | null> {
  const state = await readRaw(userId);
  return state.accounts.find((a) => a.id === id) ?? null;
}

export async function upsertDeviceAccount(userId: string, account: Account): Promise<Account> {
  await mutateDeviceLedger(userId, (s) => {
    const exists = s.accounts.some((a) => a.id === account.id);
    return {
      ...s,
      accounts: exists
        ? s.accounts.map((a) => (a.id === account.id ? account : a))
        : [...s.accounts, account],
    };
  });
  return account;
}

export async function deleteDeviceAccount(userId: string, id: string): Promise<Account | null> {
  let removed: Account | null = null;
  await mutateDeviceLedger(userId, (s) => {
    removed = s.accounts.find((a) => a.id === id) ?? null;
    return { ...s, accounts: s.accounts.filter((a) => a.id !== id) };
  });
  return removed;
}

export async function applyDeviceBalanceDelta(
  userId: string,
  id: string,
  delta: number,
  opts: { allowMissing?: boolean; allowArchived?: boolean } = {}
): Promise<Account | null> {
  const amount = roundMoney(delta);
  if (!id || Math.abs(amount) < 0.001) return getDeviceAccount(userId, id);
  let nextAccount: Account | null = null;
  await mutateDeviceLedger(userId, (s) => {
    const account = s.accounts.find((a) => a.id === id);
    if (!account) {
      if (opts.allowMissing) return s;
      throw new Error('Account not found.');
    }
    if (account.is_archived && !opts.allowArchived) {
      throw new Error('This account is archived. Restore it before using it.');
    }
    const current = roundMoney(account.balance);
    const next = roundMoney(current + amount);
    if (next < -0.001) {
      throw new Error(`Insufficient balance. Available ${current.toFixed(2)}.`);
    }
    nextAccount = { ...account, balance: next };
    return {
      ...s,
      accounts: s.accounts.map((a) => (a.id === id ? nextAccount! : a)),
    };
  });
  return nextAccount;
}

export async function applyDeviceExpenseDeltas(
  userId: string,
  expense: Expense,
  reverse = false
): Promise<Account[]> {
  let next: Account[] = [];
  await mutateDeviceLedger(userId, (s) => {
    next = applyDeltasToAccounts(s.accounts, expense, reverse);
    return { ...s, accounts: next };
  });
  return next;
}

export async function listDeviceExpenses(userId: string): Promise<Expense[]> {
  return sortExpenses((await readRaw(userId)).expenses);
}

export async function getDeviceExpense(userId: string, id: string): Promise<Expense | null> {
  const state = await readRaw(userId);
  return state.expenses.find((e) => e.id === id) ?? null;
}

export async function upsertDeviceExpense(userId: string, expense: Expense): Promise<Expense> {
  await mutateDeviceLedger(userId, (s) => {
    const exists = s.expenses.some((e) => e.id === expense.id);
    return {
      ...s,
      expenses: exists
        ? s.expenses.map((e) => (e.id === expense.id ? expense : e))
        : [expense, ...s.expenses],
    };
  });
  return expense;
}

export async function deleteDeviceExpense(userId: string, id: string): Promise<Expense | null> {
  let removed: Expense | null = null;
  await mutateDeviceLedger(userId, (s) => {
    removed = s.expenses.find((e) => e.id === id) ?? null;
    return { ...s, expenses: s.expenses.filter((e) => e.id !== id) };
  });
  return removed;
}

export async function listDeviceBudgets(userId: string): Promise<Budget[]> {
  return (await readRaw(userId)).budgets;
}

export async function upsertDeviceBudget(userId: string, budget: Budget): Promise<Budget> {
  let saved: Budget = budget;
  await mutateDeviceLedger(userId, (s) => {
    const match =
      s.budgets.find((b) => b.id === budget.id) ??
      s.budgets.find(
        (b) => b.month_key === budget.month_key && (b.category ?? '') === (budget.category ?? '')
      );
    saved = match ? { ...budget, id: match.id } : budget;
    const budgets = match
      ? s.budgets.map((b) => (b.id === match.id ? saved : b))
      : [...s.budgets, saved];
    return { ...s, budgets };
  });
  return saved;
}

export async function deleteDeviceBudget(userId: string, id: string): Promise<void> {
  await mutateDeviceLedger(userId, (s) => ({ ...s, budgets: s.budgets.filter((b) => b.id !== id) }));
}

export async function deleteDeviceBudgetByKey(
  userId: string,
  monthKey: string,
  category: string | null
): Promise<Budget | null> {
  let removed: Budget | null = null;
  await mutateDeviceLedger(userId, (s) => {
    removed =
      s.budgets.find(
        (b) => b.month_key === monthKey && (b.category ?? '') === (category ?? '')
      ) ?? null;
    return {
      ...s,
      budgets: s.budgets.filter(
        (b) => !(b.month_key === monthKey && (b.category ?? '') === (category ?? ''))
      ),
    };
  });
  return removed;
}

export async function listDeviceLoans(userId: string): Promise<Loan[]> {
  return [...(await readRaw(userId)).loans].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getDeviceLoan(userId: string, id: string): Promise<Loan | null> {
  return (await readRaw(userId)).loans.find((l) => l.id === id) ?? null;
}

export async function upsertDeviceLoan(userId: string, loan: Loan): Promise<Loan> {
  await mutateDeviceLedger(userId, (s) => {
    const exists = s.loans.some((l) => l.id === loan.id);
    return {
      ...s,
      loans: exists ? s.loans.map((l) => (l.id === loan.id ? loan : l)) : [loan, ...s.loans],
    };
  });
  return loan;
}

export async function deleteDeviceLoan(userId: string, id: string): Promise<void> {
  await mutateDeviceLedger(userId, (s) => ({
    ...s,
    loans: s.loans.filter((l) => l.id !== id),
    payments: s.payments.filter((p) => p.loan_id !== id),
  }));
}

export async function listDevicePayments(userId: string, loanId?: string): Promise<LoanPayment[]> {
  const rows = (await readRaw(userId)).payments;
  const filtered = loanId ? rows.filter((p) => p.loan_id === loanId) : rows;
  return [...filtered].sort((a, b) => {
    if (a.paid_at === b.paid_at) return b.created_at.localeCompare(a.created_at);
    return b.paid_at.localeCompare(a.paid_at);
  });
}

export async function upsertDevicePayment(userId: string, payment: LoanPayment): Promise<LoanPayment> {
  await mutateDeviceLedger(userId, (s) => {
    const exists = s.payments.some((p) => p.id === payment.id);
    return {
      ...s,
      payments: exists
        ? s.payments.map((p) => (p.id === payment.id ? payment : p))
        : [payment, ...s.payments],
    };
  });
  return payment;
}

export async function deleteDevicePayment(userId: string, id: string): Promise<LoanPayment | null> {
  let removed: LoanPayment | null = null;
  await mutateDeviceLedger(userId, (s) => {
    removed = s.payments.find((p) => p.id === id) ?? null;
    return { ...s, payments: s.payments.filter((p) => p.id !== id) };
  });
  return removed;
}

export async function listDeviceGoals(userId: string): Promise<Goal[]> {
  return [...(await readRaw(userId)).goals].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getDeviceGoal(userId: string, id: string): Promise<Goal | null> {
  return (await readRaw(userId)).goals.find((g) => g.id === id) ?? null;
}

export async function upsertDeviceGoal(userId: string, goal: Goal): Promise<Goal> {
  await mutateDeviceLedger(userId, (s) => {
    const exists = s.goals.some((g) => g.id === goal.id);
    return {
      ...s,
      goals: exists ? s.goals.map((g) => (g.id === goal.id ? goal : g)) : [goal, ...s.goals],
    };
  });
  return goal;
}

export async function deleteDeviceGoal(userId: string, id: string): Promise<void> {
  await mutateDeviceLedger(userId, (s) => ({ ...s, goals: s.goals.filter((g) => g.id !== id) }));
}

export async function listDeviceRecurring(userId: string): Promise<RecurringRule[]> {
  return (await readRaw(userId)).recurring;
}

export async function upsertDeviceRecurring(userId: string, rule: RecurringRule): Promise<RecurringRule> {
  await mutateDeviceLedger(userId, (s) => {
    const exists = s.recurring.some((r) => r.id === rule.id);
    return {
      ...s,
      recurring: exists
        ? s.recurring.map((r) => (r.id === rule.id ? rule : r))
        : [rule, ...s.recurring],
    };
  });
  return rule;
}

export function clearDeviceGuestMemory(): void {
  memory.delete(GUEST_USER_ID);
}

/** Evict all in-memory ledgers on account switch (never touches disk). */
export function clearDeviceMemoryForAll(): void {
  memory.clear();
}

/** Wipe the on-device ledger + cloud snapshot caches for one user (serialized behind active writes). */
export async function clearAllDeviceDataForUser(userId: string): Promise<void> {
  const prev = writeChains.get(userId) ?? Promise.resolve();
  const run = prev.then(async () => {
    memory.delete(userId);
    const filePath = ledgerFilePath(userId);
    if (filePath) {
      await FileSystem.deleteAsync(filePath, { idempotent: true }).catch(() => undefined);
      await FileSystem.deleteAsync(`${filePath}.tmp`, { idempotent: true }).catch(() => undefined);
    }
    await AsyncStorage.multiRemove([
      storageKey(userId),
      SNAP_ACCOUNTS_KEY(userId),
      SNAP_EXPENSES_KEY(userId),
      SNAP_BUDGETS_KEY(userId),
      `wallex_outbox:${userId}`,
      `wallex_outbox_quarantine:${userId}`,
    ]).catch(() => undefined);
  });
  writeChains.set(
    userId,
    run.then(
      () => undefined,
      () => undefined
    )
  );
  await run;
}

export async function deleteDeviceRecurring(userId: string, id: string): Promise<void> {
  await mutateDeviceLedger(userId, (s) => ({ ...s, recurring: s.recurring.filter((r) => r.id !== id) }));
}

export async function getDeviceProfile(userId: string): Promise<Profile | null> {
  return (await readRaw(userId)).profile;
}

export async function setDeviceProfile(userId: string, profile: Profile | null): Promise<void> {
  await mutateDeviceLedger(userId, (s) => ({ ...s, profile }));
}

export function mergeById<T extends { id: string }>(
  local: T[],
  remote: T[],
  pendingIds: Set<string>,
  dropMissing: boolean
): T[] {
  const map = new Map(local.map((row) => [row.id, row]));
  for (const row of remote) {
    if (pendingIds.has(row.id)) continue;
    map.set(row.id, row);
  }
  if (dropMissing) {
    const remoteIds = new Set(remote.map((row) => row.id));
    for (const id of [...map.keys()]) {
      if (!pendingIds.has(id) && !remoteIds.has(id)) map.delete(id);
    }
  }
  return [...map.values()];
}
