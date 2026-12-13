import type { Account, AccountKind } from '@/constants/Banks';
import {
  applyDeviceBalanceDelta,
  deleteDeviceAccount,
  getDeviceAccount,
  listDeviceAccounts,
  listDeviceRecurring,
  upsertDeviceAccount,
  upsertDeviceExpense,
  upsertDeviceRecurring,
} from '@/lib/deviceLedger';
import { isGuest, isGuestUserId } from '@/lib/guest';
import { newUuid } from '@/lib/ids';
import { MAX_MONEY_AMOUNT, roundMoney } from '@/lib/ledgerMath';
import {
  addGuestExpense,
  addGuestLifecycleExpense,
  applyGuestBalanceDelta,
  archiveGuestAccount,
  createGuestAccount,
  deleteGuestAccount,
  getGuestAccount,
  listGuestAccounts,
  updateGuestAccount,
} from '@/lib/localLedger';
import { isNetworkError } from '@/lib/network';
import {
  enqueueDelete,
  enqueuePut,
  ensureLocalHydrated,
  hasPendingOutbox,
  loadAccountSnapshot,
  mergeLiveAccounts,
  persistAccountSnapshot,
  requestSync,
} from '@/lib/offline';
import {
  isLocalReceiptPath,
  persistReceiptLocally,
  receiptDisplayUri,
  safeImageExtension,
} from '@/lib/receipts';
import { cacheGet, cacheInvalidate, cacheSet, getSessionCacheUser } from '@/lib/sessionCache';
import { cloudSyncEnabled, getStorageMode } from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';
import type { Expense } from '@/types/expense';

export { roundMoney };

const ACCOUNT_ICON_URL_TTL_MS = 50 * 60 * 1000;

type CachedSignedUrl = {
  url: string;
  expiresAt: number;
};

function mapAccount(row: Record<string, unknown>): Account {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    kind: row.kind as AccountKind,
    balance: Number(row.balance),
    is_archived: Boolean(row.is_archived),
    holder_name: row.holder_name == null ? null : String(row.holder_name),
    is_savings: Boolean(row.is_savings),
    icon_path: row.icon_path == null ? null : String(row.icon_path),
    created_at: String(row.created_at),
  };
}

export function accountHasFunds(balance: number): boolean {
  return Math.abs(roundMoney(balance)) >= 0.01;
}

function todayKey() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function listAccounts(includeArchived = false): Promise<Account[]> {
  if (isGuest()) {
    const rows = await listGuestAccounts(includeArchived);
    return cacheSet(`accounts:${includeArchived}`, rows);
  }
  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    const rows = await listDeviceAccounts(userId, includeArchived);
    void requestSync(userId);
    return cacheSet(`accounts:${includeArchived}`, rows);
  }
  try {
    let query = supabase.from('accounts').select('*').order('created_at', { ascending: true });
    if (!includeArchived) query = query.eq('is_archived', false);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const rows = (data ?? []).map(mapAccount);
    void persistAccountSnapshot(rows);
    return cacheSet(`accounts:${includeArchived}`, await mergeLiveAccounts(rows));
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const cached = cacheGet<Account[]>(`accounts:${includeArchived}`);
    const snap = cached?.length ? cached : await loadAccountSnapshot();
    const merged = await mergeLiveAccounts(
      includeArchived ? snap : snap.filter((a) => !a.is_archived)
    );
    return cacheSet(`accounts:${includeArchived}`, merged);
  }
}

export async function createAccount(input: {
  userId: string;
  name: string;
  kind: AccountKind;
  balance?: number;
  holderName?: string | null;
  isSavings?: boolean;
  iconPath?: string | null;
}): Promise<Account> {
  const balance = roundMoney(input.balance ?? 0);
  if (!Number.isFinite(balance) || balance < 0 || balance > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid starting balance.');
  }
  if (isGuest()) {
    const account = await createGuestAccount({
      name: input.name,
      kind: input.kind,
      balance,
      holderName: input.holderName,
      isSavings: input.isSavings,
      iconPath: input.iconPath,
    });
    cacheInvalidate('accounts');
    cacheInvalidate('expenses');
    return account;
  }
  const now = new Date().toISOString();
  const account: Account = {
    id: newUuid(),
    user_id: input.userId,
    name: input.name.trim(),
    kind: input.kind,
    balance,
    is_archived: false,
    holder_name: input.holderName?.trim() || null,
    is_savings: Boolean(input.isSavings),
    icon_path: input.iconPath?.trim() || null,
    created_at: now,
  };
  await upsertDeviceAccount(input.userId, account);
  await enqueuePut('accounts', account, input.userId, { isNew: true });
  await logAccountLifecycle({
    userId: input.userId,
    accountId: account.id,
    kind: 'opened',
    amount: account.balance,
    name: account.name,
  }).catch(() => undefined);
  void requestSync(input.userId);
  cacheInvalidate('accounts');
  cacheInvalidate('expenses');
  return account;
}

export async function getAccount(id: string): Promise<Account | null> {
  if (isGuest()) return getGuestAccount(id);
  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    const local = await getDeviceAccount(userId, id);
    if (local) return local;
    const mode = await getStorageMode(userId);
    if (!cloudSyncEnabled(mode)) return null;
    if (await hasPendingOutbox(userId, 'accounts', id)) return null;
  }
  try {
    const { data, error } = await supabase.from('accounts').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapAccount(data) : null;
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const accounts = await mergeLiveAccounts(
      cacheGet<Account[]>('accounts:true') ?? (await loadAccountSnapshot())
    );
    return accounts.find((a) => a.id === id) ?? null;
  }
}

export async function updateAccount(input: {
  id: string;
  name: string;
  kind: AccountKind;
  holderName?: string | null;
  isSavings?: boolean;
  iconPath?: string | null;
}): Promise<void> {
  if (isGuest()) {
    await updateGuestAccount(input);
    cacheInvalidate('accounts');
    return;
  }
  const name = input.name.trim();
  if (!name) throw new Error('Enter an account name.');
  const existing = await getAccount(input.id);
  if (!existing) throw new Error('Account not found.');
  const next: Account = {
    ...existing,
    name,
    kind: input.kind,
    holder_name: input.holderName?.trim() || null,
    is_savings: Boolean(input.isSavings),
    icon_path: input.iconPath !== undefined ? input.iconPath?.trim() || null : existing.icon_path,
  };
  await upsertDeviceAccount(existing.user_id, next);
  await enqueuePut('accounts', next, existing.user_id);
  void requestSync(existing.user_id);
  cacheInvalidate('accounts');
}

export async function updateAccountBalance(id: string, balance: number): Promise<void> {
  if (!Number.isFinite(balance) || balance < 0 || balance > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid balance.');
  }
  if (isGuest()) {
    const account = await getGuestAccount(id);
    if (!account) throw new Error('Account not found.');
    await applyGuestBalanceDelta(id, roundMoney(balance) - roundMoney(account.balance), {
      allowArchived: true,
    });
    cacheInvalidate('accounts');
    return;
  }
  const account = await getAccount(id);
  if (!account) throw new Error('Account not found.');
  const next = { ...account, balance: roundMoney(balance) };
  await upsertDeviceAccount(account.user_id, next);
  await enqueuePut('accounts', next, account.user_id);
  void requestSync(account.user_id);
  cacheInvalidate('accounts');
}

export async function assertAccountUsable(accountId: string): Promise<Account> {
  const account = await getAccount(accountId);
  if (!account) throw new Error('Account not found.');
  if (account.is_archived) throw new Error('This account is archived. Restore it before using it.');
  return account;
}

export async function assertSufficientFunds(
  accountId: string,
  amount: number,
  credit = 0
): Promise<void> {
  const need = roundMoney(amount);
  if (need <= 0) return;
  const account = await assertAccountUsable(accountId);
  const available = roundMoney(Number(account.balance) + credit);
  if (need > available) {
    throw new Error(`Insufficient balance. Available ${available.toFixed(2)}.`);
  }
}

export type BalanceMoveOpts = {
  allowMissing?: boolean;
  allowArchived?: boolean;
  retries?: number;
  /** Defer calling requestSync until the caller finishes writing sibling rows (expense/loan). */
  deferSync?: boolean;
  userId?: string;
};

export async function adjustAccountBalance(
  id: string,
  delta: number,
  opts: BalanceMoveOpts = {}
): Promise<void> {
  if (isGuest()) {
    await applyGuestBalanceDelta(id, delta, opts);
    cacheInvalidate('accounts');
    return;
  }
  const userId = opts.userId ?? getSessionCacheUser();
  if (!userId) throw new Error('Account not found.');
  const next = await applyDeviceBalanceDelta(userId, id, delta, opts);
  if (next) {
    await enqueuePut('accounts', next, userId);
    if (!opts.deferSync) {
      void requestSync(userId);
    }
  }
  cacheInvalidate('accounts');
}

/** Apply a list of balance changes. Returns an undo function if any move succeeded. */
export async function applyBalanceMoves(
  moves: { id: string; delta: number }[],
  opts: BalanceMoveOpts = {}
): Promise<() => Promise<void>> {
  const applied: { id: string; delta: number }[] = [];
  const stepOpts: BalanceMoveOpts = { ...opts, deferSync: true };
  try {
    for (const move of moves) {
      const delta = roundMoney(move.delta);
      if (!move.id || Math.abs(delta) < 0.001) continue;
      await adjustAccountBalance(move.id, delta, stepOpts);
      applied.push({ id: move.id, delta });
    }
    if (!opts.deferSync && applied.length && !isGuest()) {
      const uid = opts.userId ?? getSessionCacheUser();
      if (uid) void requestSync(uid);
    }
  } catch (err) {
    for (const move of [...applied].reverse()) {
      await adjustAccountBalance(move.id, -move.delta, {
        allowMissing: true,
        allowArchived: true,
        deferSync: true,
        userId: opts.userId,
      }).catch(() => undefined);
    }
    throw err;
  }
  return async () => {
    for (const move of [...applied].reverse()) {
      await adjustAccountBalance(move.id, -move.delta, {
        allowMissing: true,
        allowArchived: true,
        deferSync: true,
        userId: opts.userId,
      }).catch(() => undefined);
    }
    if (!isGuest()) {
      const uid = opts.userId ?? getSessionCacheUser();
      if (uid) void requestSync(uid);
    }
  };
}

export async function archiveAccount(id: string): Promise<void> {
  const account = await getAccount(id);
  if (!account) throw new Error('Account not found.');
  if (accountHasFunds(account.balance)) {
    throw new Error(
      'Transfer the remaining balance to another account before archiving this one.'
    );
  }
  if (isGuest()) {
    await archiveGuestAccount(id, true);
    cacheInvalidate('accounts');
    return;
  }
  const next = { ...account, is_archived: true };
  await upsertDeviceAccount(account.user_id, next);
  await enqueuePut('accounts', next, account.user_id);
  void requestSync(account.user_id);
  cacheInvalidate('accounts');
}

export async function unarchiveAccount(id: string): Promise<void> {
  if (isGuest()) {
    await archiveGuestAccount(id, false);
    cacheInvalidate('accounts');
    return;
  }
  const account = await getAccount(id);
  if (!account) throw new Error('Account not found.');
  const next = { ...account, is_archived: false };
  await upsertDeviceAccount(account.user_id, next);
  await enqueuePut('accounts', next, account.user_id);
  void requestSync(account.user_id);
  cacheInvalidate('accounts');
}

export async function deleteAccount(id: string, userId?: string): Promise<void> {
  const account = await getAccount(id);
  if (!account) throw new Error('Account not found.');
  if (accountHasFunds(account.balance)) {
    throw new Error(
      'Transfer the remaining balance to another account before deleting this one.'
    );
  }
  const owner = userId ?? account.user_id;
  if (isGuest()) {
    await deleteGuestAccount(id);
    cacheInvalidate('accounts');
    if (owner) {
      await logAccountLifecycle({
        userId: owner,
        accountId: null,
        kind: 'closed',
        amount: 0,
        name: account.name,
      }).catch(() => undefined);
    }
    return;
  }

  // Detach any recurring rules referencing this deleted account so they don't hold a dangling ID.
  try {
    const rules = await listDeviceRecurring(account.user_id);
    for (const rule of rules) {
      if (rule.account_id === id) {
        const updated = { ...rule, account_id: null };
        await upsertDeviceRecurring(account.user_id, updated);
        await enqueuePut('recurring_rules', updated, account.user_id);
      }
    }
  } catch {
    // Best-effort recurring cleanup.
  }

  // Best-effort cleanup of custom account icon in Supabase Storage.
  if (account.icon_path && !isLocalReceiptPath(account.icon_path) && !/^https?:\/\//i.test(account.icon_path)) {
    const mode = await getStorageMode(account.user_id).catch(() => 'local' as const);
    if (cloudSyncEnabled(mode)) {
      void supabase.storage.from('avatars').remove([account.icon_path]).catch(() => undefined);
    }
  }

  await deleteDeviceAccount(account.user_id, id);
  await enqueueDelete('accounts', id, account.user_id);
  cacheInvalidate('accounts');
  if (owner) {
    await logAccountLifecycle({
      userId: owner,
      accountId: null,
      kind: 'closed',
      amount: 0,
      name: account.name,
    }).catch(() => undefined);
  }
  void requestSync(account.user_id);
}

/** Ledger row that does not change balances (opening/closing an account). */
async function logAccountLifecycle(input: {
  userId: string;
  accountId: string | null;
  kind: 'opened' | 'closed';
  amount: number;
  name: string;
}): Promise<void> {
  if (isGuest()) {
    await addGuestLifecycleExpense({
      accountId: input.accountId,
      kind: input.kind,
      amount: input.amount,
      name: input.name,
    });
    cacheInvalidate('expenses');
    return;
  }
  const opened = input.kind === 'opened';
  const now = new Date().toISOString();
  const amount = roundMoney(Math.abs(input.amount));
  const expense: Expense = {
    id: newUuid(),
    user_id: input.userId,
    amount,
    category: opened ? 'Account opened' : 'Account closed',
    note: opened ? `Opened ${input.name}` : `Closed ${input.name}`,
    spent_at: todayKey(),
    spent_time: null,
    created_at: now,
    // Opening with money is income for Stats; zero/closed stay lifecycle transfers.
    type: opened && amount > 0 ? 'income' : 'transfer',
    account_id: input.accountId,
    to_account_id: null,
    receipt_path: null,
    counterparty_name: null,
    counterparty_bank: null,
    loan_id: null,
    fee_amount: 0,
    count_in_budget: false,
  };
  await upsertDeviceExpense(input.userId, expense);
  await enqueuePut('expenses', expense, input.userId, { isNew: true });
  cacheInvalidate('expenses');
}

export async function reconcileAccountBalance(input: {
  userId: string;
  accountId: string;
  newBalance: number;
}): Promise<void> {
  if (!Number.isFinite(input.newBalance) || input.newBalance < 0 || input.newBalance > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid balance (0 or more).');
  }
  const account = await getAccount(input.accountId);
  if (!account) throw new Error('Account not found.');
  if (account.is_archived) throw new Error('Restore this account before changing its balance.');

  const current = roundMoney(account.balance);
  const next = roundMoney(input.newBalance);
  const delta = roundMoney(next - current);
  if (Math.abs(delta) < 0.01) return;
  if (delta < 0) await assertSufficientFunds(input.accountId, -delta);

  const amount = roundMoney(Math.abs(delta));
  const undo = await applyBalanceMoves([{ id: input.accountId, delta }], {
    deferSync: true,
    userId: input.userId,
  });
  const payload = {
    amount,
    category: 'Balance adjustment',
    note:
      delta > 0
        ? `Balance increased by ${amount.toFixed(2)}`
        : `Balance decreased by ${amount.toFixed(2)}`,
    spent_at: todayKey(),
    type: (delta > 0 ? 'income' : 'expense') as 'income' | 'expense',
    account_id: input.accountId,
    to_account_id: null,
  };
  if (isGuest()) {
    try {
      await addGuestExpense(input.userId, payload);
      cacheInvalidate('expenses');
    } catch (err) {
      await undo();
      throw err;
    }
    return;
  }
  const expense: Expense = {
    id: newUuid(),
    user_id: input.userId,
    amount: payload.amount,
    category: payload.category,
    note: payload.note,
    spent_at: payload.spent_at,
    spent_time: null,
    created_at: new Date().toISOString(),
    type: payload.type,
    account_id: payload.account_id,
    to_account_id: payload.to_account_id,
    receipt_path: null,
    counterparty_name: null,
    counterparty_bank: null,
    loan_id: null,
    fee_amount: 0,
    count_in_budget: false,
  };
  try {
    await upsertDeviceExpense(input.userId, expense);
    await enqueuePut('expenses', expense, input.userId, { isNew: true });
    void requestSync(input.userId);
    cacheInvalidate('expenses');
  } catch (err) {
    await undo();
    throw err;
  }
}

export async function transferBetweenAccounts(input: {
  userId: string;
  fromId: string;
  toId: string;
  amount: number;
  fee_amount?: number;
  note?: string;
  date: string;
  spent_time?: string | null;
}): Promise<string> {
  if (input.fromId === input.toId) {
    throw new Error('You cannot transfer from an account to the same account.');
  }
  const amount = roundMoney(input.amount);
  const fee = roundMoney(input.fee_amount ?? 0);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid amount.');
  }
  if (!Number.isFinite(fee) || fee < 0 || fee > MAX_MONEY_AMOUNT) {
    throw new Error('Fee cannot be negative.');
  }
  await assertSufficientFunds(input.fromId, amount + fee);
  const destination = await getAccount(input.toId);
  if (!destination) throw new Error('Account not found.');
  if (destination.is_archived) {
    throw new Error('This account is archived. Restore it before using it.');
  }

  const undo = await applyBalanceMoves(
    [
      { id: input.fromId, delta: -(amount + fee) },
      { id: input.toId, delta: amount },
    ],
    { deferSync: true, userId: input.userId }
  );

  const insertPayload = {
    amount,
    fee_amount: fee,
    category: 'Transfer',
    note: input.note?.trim() || 'Transfer',
    spent_at: input.date,
    spent_time: input.spent_time ?? null,
    type: 'transfer' as const,
    account_id: input.fromId,
    to_account_id: input.toId,
  };
  if (isGuest()) {
    try {
      const created = await addGuestExpense(input.userId, insertPayload);
      cacheInvalidate('expenses');
      return created.id;
    } catch (err) {
      await undo();
      throw err;
    }
  }

  const expense: Expense = {
    id: newUuid(),
    user_id: input.userId,
    amount: insertPayload.amount,
    category: insertPayload.category,
    note: insertPayload.note,
    spent_at: insertPayload.spent_at,
    spent_time: insertPayload.spent_time,
    created_at: new Date().toISOString(),
    type: insertPayload.type,
    account_id: insertPayload.account_id,
    to_account_id: insertPayload.to_account_id,
    receipt_path: null,
    counterparty_name: null,
    counterparty_bank: null,
    loan_id: null,
    fee_amount: insertPayload.fee_amount,
    count_in_budget: false,
  };
  try {
    await upsertDeviceExpense(input.userId, expense);
    await enqueuePut('expenses', expense, input.userId, { isNew: true });
    void requestSync(input.userId);
    cacheInvalidate('expenses');
    return expense.id;
  } catch (err) {
    await undo();
    throw err;
  }
}

export function totalBalance(accounts: Account[]): number {
  return roundMoney(
    accounts.reduce((sum, a) => sum + (a.is_archived ? 0 : Number(a.balance) || 0), 0)
  );
}

export function splitWallet(accounts: Account[]): {
  total: number;
  available: number;
  savings: number;
  hasSavings: boolean;
} {
  let available = 0;
  let savings = 0;
  let hasSavings = false;
  for (const account of accounts) {
    if (account.is_archived) continue;
    const bal = Number(account.balance) || 0;
    if (account.is_savings) {
      savings += bal;
      hasSavings = true;
    } else {
      available += bal;
    }
  }
  return {
    total: roundMoney(available + savings),
    available: roundMoney(available),
    savings: roundMoney(savings),
    hasSavings,
  };
}

/** Prefer cash, then any non-savings account. Savings is last-resort for new spending. */
export function preferredSpendAccountId(accounts: Account[]): string | null {
  const active = accounts.filter((a) => !a.is_archived);
  const spend = active.filter((a) => !a.is_savings);
  return spend.find((a) => a.kind === 'cash')?.id ?? spend[0]?.id ?? active[0]?.id ?? null;
}

export function savingsFlagMap(accounts: Account[]): Record<string, boolean> {
  return Object.fromEntries(accounts.filter((a) => a.is_savings).map((a) => [a.id, true]));
}

export async function uploadAccountIcon(userId: string, localUri: string): Promise<string> {
  if (isGuest() || isGuestUserId(userId)) {
    throw new Error('Sign in with an account to upload a custom account icon.');
  }
  let durableLocal = localUri;
  try {
    durableLocal = await persistReceiptLocally(userId, localUri);
  } catch {
    durableLocal = localUri;
  }

  const mode = await getStorageMode(userId);
  if (!cloudSyncEnabled(mode)) {
    return durableLocal;
  }

  try {
    const fetchUri = receiptDisplayUri(durableLocal) ?? localUri;
    const response = await fetch(fetchUri);
    const blob = await response.blob();
    const ext = safeImageExtension(durableLocal || localUri);
    const path = `${userId}/account-icons/${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('avatars').upload(path, blob, {
      contentType: blob.type || (ext === 'png' ? 'image/png' : `image/${ext === 'jpg' ? 'jpeg' : ext}`),
      upsert: true,
    });
    if (error) {
      if (/bucket|not found|does not exist/i.test(error.message)) {
        throw new Error(
          __DEV__
            ? 'Run schema_v6_profile.sql in Supabase to enable account icons.'
            : 'Custom icon upload is unavailable right now.'
        );
      }
      throw new Error(error.message);
    }
    cacheInvalidate('account-icon');
    return path;
  } catch (err) {
    if (isNetworkError(err)) return durableLocal;
    throw err;
  }
}

export async function getAccountIconUrl(iconPath: string | null | undefined): Promise<string | null> {
  if (!iconPath) return null;
  const trimmed = iconPath.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (isLocalReceiptPath(trimmed)) return receiptDisplayUri(trimmed);

  const cacheKey = `account-icon:${trimmed}`;
  const cached = cacheGet<CachedSignedUrl>(cacheKey);
  if (cached?.url && cached.expiresAt > Date.now() + 60_000) {
    return cached.url;
  }
  try {
    const { data, error } = await supabase.storage.from('avatars').createSignedUrl(trimmed, 60 * 60);
    if (error || !data?.signedUrl) return null;
    cacheSet<CachedSignedUrl>(cacheKey, {
      url: data.signedUrl,
      expiresAt: Date.now() + ACCOUNT_ICON_URL_TTL_MS,
    });
    return data.signedUrl;
  } catch {
    return null;
  }
}
