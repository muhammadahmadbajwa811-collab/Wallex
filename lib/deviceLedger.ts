import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Account } from '@/constants/Banks';
import { GUEST_USER_ID, isGuestUserId } from '@/lib/guest';
import { applyDeltasToAccounts } from '@/lib/localLedger';
import { roundMoney } from '@/lib/ledgerMath';
import { getSessionCacheUser } from '@/lib/sessionCache';
import type { Budget, Expense, Loan, LoanPayment, Profile, RecurringRule } from '@/types/expense';
import type { Goal } from '@/lib/goals';
import type { FinancialTask } from '@/lib/tasks';

const LEDGER_KEY = (userId: string) => `expense_tracker_ledger:${userId}`;
const GUEST_EXTRAS_KEY = 'expense_tracker_guest_extras_v1';
const SNAP_ACCOUNTS_KEY = (userId: string) => `expense_tracker_snap_accounts:${userId}`;
const SNAP_EXPENSES_KEY = (userId: string) => `expense_tracker_snap_expenses:${userId}`;
const SNAP_BUDGETS_KEY = (userId: string) => `expense_tracker_snap_budgets:${userId}`;

export type DeviceLedger = {
  seeded: boolean;
  accounts: Account[];
  expenses: Expense[];
  budgets: Budget[];
  loans: Loan[];
  payments: LoanPayment[];
  goals: Goal[];
  tasks: FinancialTask[];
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
  // Never share the guest money ledger key (localLedger). Guest extras — if any —
  // live on a separate key so goals/tasks cannot overwrite guest accounts.
  if (isGuestUserId(userId)) return GUEST_EXTRAS_KEY;
  return LEDGER_KEY(userId);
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

async function readRaw(userId: string): Promise<DeviceLedger> {
  const cached = memory.get(userId);
  if (cached) return cached;
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    if (!raw) {
      const empty = emptyLedger();
      memory.set(userId, empty);
      return empty;
    }
    const parsed = JSON.parse(raw) as Partial<DeviceLedger> & {
      accounts?: Account[];
      expenses?: Expense[];
      budgets?: Budget[];
    };
    const next: DeviceLedger = {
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
    memory.set(userId, next);
    return next;
  } catch {
    const empty = emptyLedger();
    memory.set(userId, empty);
    return empty;
  }
}

async function writeRaw(userId: string, next: DeviceLedger) {
  memory.set(userId, next);
  await AsyncStorage.setItem(storageKey(userId), JSON.stringify(next));
  if (!isGuestUserId(userId)) {
    await AsyncStorage.setItem(SNAP_ACCOUNTS_KEY(userId), JSON.stringify(next.accounts));
    await AsyncStorage.setItem(
      SNAP_EXPENSES_KEY(userId),
      JSON.stringify(sortExpenses(next.expenses).slice(0, 2000))
    );
    await AsyncStorage.setItem(SNAP_BUDGETS_KEY(userId), JSON.stringify(next.budgets));
  }
}

function mutate(userId: string, fn: (state: DeviceLedger) => DeviceLedger | void): Promise<DeviceLedger> {
  const prev = writeChains.get(userId) ?? Promise.resolve();
  const run = prev.then(async () => {
    const state = await readRaw(userId);
    const next = fn(state) ?? state;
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
  return mutate(userId, () => ({ ...next, seeded: true }));
}

export async function markDeviceLedgerSeeded(userId: string) {
  await mutate(userId, (s) => ({ ...s, seeded: true }));
}

export async function seedDeviceLedger(
  userId: string,
  patch: Partial<DeviceLedger>
): Promise<DeviceLedger> {
  return mutate(userId, (s) => ({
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
  await mutate(userId, (s) => {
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
  await mutate(userId, (s) => {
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
  await mutate(userId, (s) => {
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
  await mutate(userId, (s) => {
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
  await mutate(userId, (s) => {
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
  await mutate(userId, (s) => {
    removed = s.expenses.find((e) => e.id === id) ?? null;
    return { ...s, expenses: s.expenses.filter((e) => e.id !== id) };
  });
  return removed;
}

export async function listDeviceBudgets(userId: string): Promise<Budget[]> {
  return (await readRaw(userId)).budgets;
}

export async function upsertDeviceBudget(userId: string, budget: Budget): Promise<Budget> {
  await mutate(userId, (s) => {
    const match =
      s.budgets.find((b) => b.id === budget.id) ??
      s.budgets.find(
        (b) => b.month_key === budget.month_key && (b.category ?? '') === (budget.category ?? '')
      );
    const next = match ? { ...budget, id: match.id } : budget;
    const budgets = match
      ? s.budgets.map((b) => (b.id === match.id ? next : b))
      : [...s.budgets, next];
    return { ...s, budgets };
  });
  return budget;
}

export async function deleteDeviceBudget(userId: string, id: string): Promise<void> {
  await mutate(userId, (s) => ({ ...s, budgets: s.budgets.filter((b) => b.id !== id) }));
}

export async function deleteDeviceBudgetByKey(
  userId: string,
  monthKey: string,
  category: string | null
): Promise<Budget | null> {
  let removed: Budget | null = null;
  await mutate(userId, (s) => {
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
  await mutate(userId, (s) => {
    const exists = s.loans.some((l) => l.id === loan.id);
    return {
      ...s,
      loans: exists ? s.loans.map((l) => (l.id === loan.id ? loan : l)) : [loan, ...s.loans],
    };
  });
  return loan;
}

export async function deleteDeviceLoan(userId: string, id: string): Promise<void> {
  await mutate(userId, (s) => ({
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
  await mutate(userId, (s) => {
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
  await mutate(userId, (s) => {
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
  await mutate(userId, (s) => {
    const exists = s.goals.some((g) => g.id === goal.id);
    return {
      ...s,
      goals: exists ? s.goals.map((g) => (g.id === goal.id ? goal : g)) : [goal, ...s.goals],
    };
  });
  return goal;
}

export async function deleteDeviceGoal(userId: string, id: string): Promise<void> {
  await mutate(userId, (s) => ({ ...s, goals: s.goals.filter((g) => g.id !== id) }));
}

export async function listDeviceTasks(userId: string): Promise<FinancialTask[]> {
  return [...(await readRaw(userId)).tasks].sort((a, b) => Number(a.is_done) - Number(b.is_done));
}

export async function upsertDeviceTask(userId: string, task: FinancialTask): Promise<FinancialTask> {
  await mutate(userId, (s) => {
    const exists = s.tasks.some((t) => t.id === task.id);
    return {
      ...s,
      tasks: exists ? s.tasks.map((t) => (t.id === task.id ? task : t)) : [task, ...s.tasks],
    };
  });
  return task;
}

export async function deleteDeviceTask(userId: string, id: string): Promise<void> {
  await mutate(userId, (s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
}

export async function listDeviceRecurring(userId: string): Promise<RecurringRule[]> {
  return (await readRaw(userId)).recurring;
}

export async function upsertDeviceRecurring(userId: string, rule: RecurringRule): Promise<RecurringRule> {
  await mutate(userId, (s) => {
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

/** Drop in-memory guest extras (does not touch the guest money ledger). */
export function clearDeviceGuestMemory(): void {
  memory.delete(GUEST_USER_ID);
  writeChains.delete(GUEST_USER_ID);
}

/** Wipe the on-device ledger + cloud snapshot caches for one user (or guest extras). */
export async function clearAllDeviceDataForUser(userId: string): Promise<void> {
  memory.delete(userId);
  writeChains.delete(userId);
  await AsyncStorage.multiRemove([
    storageKey(userId),
    SNAP_ACCOUNTS_KEY(userId),
    SNAP_EXPENSES_KEY(userId),
    SNAP_BUDGETS_KEY(userId),
    `expense_tracker_outbox:${userId}`,
  ]).catch(() => undefined);
}

export async function deleteDeviceRecurring(userId: string, id: string): Promise<void> {
  await mutate(userId, (s) => ({ ...s, recurring: s.recurring.filter((r) => r.id !== id) }));
}

export async function getDeviceProfile(userId: string): Promise<Profile | null> {
  return (await readRaw(userId)).profile;
}

export async function setDeviceProfile(userId: string, profile: Profile | null): Promise<void> {
  await mutate(userId, (s) => ({ ...s, profile }));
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
