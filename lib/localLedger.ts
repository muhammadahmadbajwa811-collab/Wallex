import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Account } from '@/constants/Banks';
import { isAccountLifecycleCategory } from '@/constants/Categories';
import { GUEST_MAX_TRANSACTIONS, GUEST_USER_ID, guestAccountKindError } from '@/lib/guest';
import { ledgerDeltas, roundMoney } from '@/lib/ledgerMath';
import type { Budget, Expense, ExpenseInsert, ExpenseUpdate } from '@/types/expense';

const STORAGE_KEY = 'wallex_guest_ledger';

export type GuestLedger = {
  accounts: Account[];
  expenses: Expense[];
  budgets: Budget[];
};

const emptyLedger = (): GuestLedger => ({ accounts: [], expenses: [], budgets: [] });

let memory: GuestLedger | null = null;
let writeChain: Promise<void> = Promise.resolve();

function todayKey() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function newDeviceId(prefix: 'guest' | 'local') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function readRaw(): Promise<GuestLedger> {
  if (memory) return memory;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memory = emptyLedger();
      return memory;
    }
    const parsed = JSON.parse(raw) as Partial<GuestLedger>;
    memory = {
      accounts: parsed.accounts ?? [],
      expenses: parsed.expenses ?? [],
      budgets: parsed.budgets ?? [],
    };
    return memory;
  } catch {
    // Do not cache an empty ledger on transient read errors.
    return emptyLedger();
  }
}

async function writeRaw(next: GuestLedger) {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  memory = next;
}

function mutate(fn: (state: GuestLedger) => GuestLedger | void): Promise<GuestLedger> {
  const run = writeChain.then(async () => {
    const state = await readRaw();
    const next = fn(state) ?? state;
    await writeRaw(next);
    return next;
  });
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function peekGuestLedger(): Promise<GuestLedger> {
  return readRaw();
}

export async function clearGuestLedger(): Promise<void> {
  const run = writeChain.then(async () => {
    memory = emptyLedger();
    await AsyncStorage.removeItem(STORAGE_KEY);
    try {
      const { clearDeviceGuestMemory } = await import('@/lib/deviceLedger');
      clearDeviceGuestMemory();
      await AsyncStorage.removeItem('wallex_guest_extras_v1');
    } catch {
      // optional extras cleanup
    }
  });
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  await run;
}

export async function initGuestLedger(): Promise<GuestLedger> {
  return mutate((existing) => {
    if (existing.accounts.length > 0) return existing;
    const now = new Date().toISOString();
    const cash: Account = {
      id: newDeviceId('guest'),
      user_id: GUEST_USER_ID,
      name: 'Cash Wallet',
      kind: 'cash',
      balance: 0,
      is_archived: false,
      holder_name: null,
      is_savings: false,
      icon_path: null,
      created_at: now,
    };
    const opened: Expense = {
      id: newDeviceId('guest'),
      user_id: GUEST_USER_ID,
      amount: 0,
      category: 'Account opened',
      note: 'Opened Cash Wallet',
      spent_at: todayKey(),
      spent_time: null,
      created_at: now,
      type: 'transfer',
      account_id: cash.id,
      to_account_id: null,
      receipt_path: null,
      counterparty_name: null,
      counterparty_bank: null,
      loan_id: null,
      fee_amount: 0,
      count_in_budget: false,
    };
    return { accounts: [cash], expenses: [opened], budgets: [] };
  });
}

export async function listGuestAccounts(includeArchived = false): Promise<Account[]> {
  const state = await readRaw();
  return includeArchived ? state.accounts : state.accounts.filter((a) => !a.is_archived);
}

export async function getGuestAccount(id: string): Promise<Account | null> {
  const state = await readRaw();
  return state.accounts.find((a) => a.id === id) ?? null;
}

export async function createGuestAccount(input: {
  name: string;
  kind: Account['kind'];
  balance?: number;
  holderName?: string | null;
  isSavings?: boolean;
  iconPath?: string | null;
}): Promise<Account> {
  let created: Account | null = null;
  await mutate((s) => {
    const kindError = guestAccountKindError(input.kind, s.accounts);
    if (kindError) throw new Error(kindError);
    const now = new Date().toISOString();
    const account: Account = {
      id: newDeviceId('guest'),
      user_id: GUEST_USER_ID,
      name: input.name.trim(),
      kind: input.kind,
      balance: roundMoney(input.balance ?? 0),
      is_archived: false,
      holder_name: input.holderName?.trim() || null,
      is_savings: Boolean(input.isSavings),
      icon_path: input.iconPath?.trim() || null,
      created_at: now,
    };
    const opened: Expense = {
      id: newDeviceId('guest'),
      user_id: GUEST_USER_ID,
      amount: roundMoney(Math.abs(account.balance)),
      category: 'Account opened',
      note: `Opened ${account.name}`,
      spent_at: todayKey(),
      spent_time: null,
      created_at: now,
      type: roundMoney(Math.abs(account.balance)) > 0 ? 'income' : 'transfer',
      account_id: account.id,
      to_account_id: null,
      receipt_path: null,
      counterparty_name: null,
      counterparty_bank: null,
      loan_id: null,
      fee_amount: 0,
      count_in_budget: false,
    };
    created = account;
    return {
      ...s,
      accounts: [...s.accounts, account],
      expenses: [opened, ...s.expenses],
    };
  });
  return created!;
}

export async function updateGuestAccount(input: {
  id: string;
  name: string;
  kind: Account['kind'];
  holderName?: string | null;
  isSavings?: boolean;
  iconPath?: string | null;
}): Promise<void> {
  const name = input.name.trim();
  if (!name) throw new Error('Enter an account name.');
  await mutate((s) => {
    const existing = s.accounts.find((a) => a.id === input.id);
    if (!existing) throw new Error('Account not found.');
    if (existing.kind !== input.kind) {
      const others = s.accounts.filter((a) => a.id !== input.id);
      const kindError = guestAccountKindError(input.kind, others);
      if (kindError) throw new Error(kindError);
    }
    return {
      ...s,
      accounts: s.accounts.map((a) =>
        a.id === input.id
          ? {
              ...a,
              name,
              kind: input.kind,
              holder_name: input.holderName?.trim() || null,
              is_savings: Boolean(input.isSavings),
              icon_path: input.iconPath !== undefined ? input.iconPath?.trim() || null : a.icon_path,
            }
          : a
      ),
    };
  });
}

export async function applyGuestBalanceDelta(
  id: string,
  delta: number,
  opts: { allowMissing?: boolean; allowArchived?: boolean } = {}
): Promise<void> {
  const amount = roundMoney(delta);
  if (!id || Math.abs(amount) < 0.001) return;
  await mutate((s) => {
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
    return {
      ...s,
      accounts: s.accounts.map((a) => (a.id === id ? { ...a, balance: next } : a)),
    };
  });
}

export async function archiveGuestAccount(id: string, archived: boolean): Promise<void> {
  await mutate((s) => {
    const target = s.accounts.find((a) => a.id === id);
    if (!target) throw new Error('Account not found.');
    if (!archived) {
      const others = s.accounts.filter((a) => a.id !== id);
      const kindError = guestAccountKindError(target.kind, others);
      if (kindError) throw new Error(kindError);
    }
    return {
      ...s,
      accounts: s.accounts.map((a) => (a.id === id ? { ...a, is_archived: archived } : a)),
    };
  });
}

export async function deleteGuestAccount(id: string): Promise<Account> {
  let removed: Account | null = null;
  await mutate((s) => {
    const account = s.accounts.find((a) => a.id === id);
    if (!account) throw new Error('Account not found.');
    if (Math.abs(roundMoney(account.balance)) >= 0.01) {
      throw new Error('Transfer the remaining balance to another account before deleting this one.');
    }
    removed = account;
    return { ...s, accounts: s.accounts.filter((a) => a.id !== id) };
  });
  return removed!;
}

export async function listGuestExpenses(): Promise<Expense[]> {
  const state = await readRaw();
  return [...state.expenses].sort((a, b) => {
    if (a.spent_at === b.spent_at) return b.created_at.localeCompare(a.created_at);
    return b.spent_at.localeCompare(a.spent_at);
  });
}

export async function getGuestExpense(id: string): Promise<Expense | null> {
  const state = await readRaw();
  return state.expenses.find((e) => e.id === id) ?? null;
}

function toExpense(userId: string, input: ExpenseInsert, id: string, createdAt: string): Expense {
  return {
    id,
    user_id: userId,
    amount: roundMoney(input.amount),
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
    fee_amount: roundMoney(input.fee_amount ?? 0),
    count_in_budget: Boolean(input.count_in_budget),
  };
}

export async function addGuestExpense(userId: string, input: ExpenseInsert): Promise<Expense> {
  let created: Expense | null = null;
  await mutate((s) => {
    const countable = s.expenses.filter((e) => !isAccountLifecycleCategory(e.category));
    if (countable.length >= GUEST_MAX_TRANSACTIONS) {
      throw new Error(
        `Guest mode allows ${GUEST_MAX_TRANSACTIONS} transactions. Create an account to keep going.`
      );
    }
    const expense = toExpense(userId, input, newDeviceId('guest'), new Date().toISOString());
    created = expense;
    return { ...s, expenses: [expense, ...s.expenses] };
  });
  return created!;
}

export async function updateGuestExpense(id: string, input: ExpenseUpdate): Promise<Expense> {
  let updated: Expense | null = null;
  await mutate((s) => {
    const existing = s.expenses.find((e) => e.id === id);
    if (!existing) throw new Error('Expense not found');
    const next: Expense = {
      ...existing,
      amount: input.amount != null ? roundMoney(input.amount) : existing.amount,
      category: input.category ?? existing.category,
      note: input.note !== undefined ? input.note?.trim() || null : existing.note,
      spent_at: input.spent_at ?? existing.spent_at,
      spent_time: input.spent_time !== undefined ? input.spent_time || null : existing.spent_time,
      type: input.type ?? existing.type,
      account_id: input.account_id !== undefined ? input.account_id : existing.account_id,
      to_account_id: input.to_account_id !== undefined ? input.to_account_id : existing.to_account_id,
      receipt_path: input.receipt_path !== undefined ? input.receipt_path : existing.receipt_path,
      counterparty_name:
        input.counterparty_name !== undefined
          ? input.counterparty_name?.trim() || null
          : existing.counterparty_name,
      counterparty_bank:
        input.counterparty_bank !== undefined
          ? input.counterparty_bank?.trim() || null
          : existing.counterparty_bank,
      fee_amount: input.fee_amount !== undefined ? roundMoney(input.fee_amount ?? 0) : existing.fee_amount,
      count_in_budget:
        input.count_in_budget !== undefined ? Boolean(input.count_in_budget) : existing.count_in_budget,
    };
    updated = next;
    return { ...s, expenses: s.expenses.map((e) => (e.id === id ? next : e)) };
  });
  return updated!;
}

export async function deleteGuestExpense(id: string): Promise<Expense | null> {
  let removed: Expense | null = null;
  await mutate((s) => {
    removed = s.expenses.find((e) => e.id === id) ?? null;
    return { ...s, expenses: s.expenses.filter((e) => e.id !== id) };
  });
  return removed;
}

export async function addGuestLifecycleExpense(input: {
  accountId: string | null;
  kind: 'opened' | 'closed';
  amount: number;
  name: string;
}): Promise<void> {
  const opened = input.kind === 'opened';
  const amount = roundMoney(Math.abs(input.amount));
  await mutate((s) => ({
    ...s,
    expenses: [
      {
        id: newDeviceId('guest'),
        user_id: GUEST_USER_ID,
        amount,
        category: opened ? 'Account opened' : 'Account closed',
        note: opened ? `Opened ${input.name}` : `Closed ${input.name}`,
        spent_at: todayKey(),
        spent_time: null,
        created_at: new Date().toISOString(),
        type: opened && amount > 0 ? 'income' : 'transfer',
        account_id: input.accountId,
        to_account_id: null,
        receipt_path: null,
        counterparty_name: null,
        counterparty_bank: null,
        loan_id: null,
        fee_amount: 0,
        count_in_budget: false,
      },
      ...s.expenses,
    ],
  }));
}

export async function listGuestBudgets(): Promise<Budget[]> {
  return (await readRaw()).budgets;
}

export async function upsertGuestBudget(row: Omit<Budget, 'id'> & { id?: string }): Promise<Budget> {
  let saved: Budget | null = null;
  await mutate((s) => {
    const match = s.budgets.find(
      (b) =>
        b.month_key === row.month_key &&
        (b.category ?? '') === (row.category ?? '')
    );
    const next: Budget = {
      id: match?.id ?? row.id ?? newDeviceId('guest'),
      user_id: GUEST_USER_ID,
      month_key: row.month_key,
      amount: roundMoney(row.amount),
      category: row.category ?? null,
    };
    saved = next;
    const budgets = match
      ? s.budgets.map((b) => (b.id === match.id ? next : b))
      : [...s.budgets, next];
    return { ...s, budgets };
  });
  return saved!;
}

export async function deleteGuestBudget(id: string): Promise<void> {
  await mutate((s) => ({ ...s, budgets: s.budgets.filter((b) => b.id !== id) }));
}

export async function deleteGuestBudgetByKey(
  monthKey: string,
  category: string | null
): Promise<void> {
  await mutate((s) => ({
    ...s,
    budgets: s.budgets.filter(
      (b) => !(b.month_key === monthKey && (b.category ?? '') === (category ?? ''))
    ),
  }));
}

export function applyDeltasToAccounts(accounts: Account[], expense: Expense, reverse = false): Account[] {
  const next = accounts.map((a) => ({ ...a }));
  const byId = new Map(next.map((a) => [a.id, a]));
  for (const [id, delta] of ledgerDeltas(expense)) {
    const account = byId.get(id);
    if (!account) continue;
    account.balance = roundMoney(account.balance + (reverse ? -delta : delta));
  }
  return next;
}
