import type { Account, AccountKind } from '@/constants/Banks';
import { isGuest } from '@/lib/guest';
import { roundMoney } from '@/lib/ledgerMath';
import {
  applyGuestBalanceDelta,
  archiveGuestAccount,
  createGuestAccount,
  deleteGuestAccount,
  getGuestAccount,
  listGuestAccounts,
  addGuestLifecycleExpense,
  addGuestExpense,
  updateGuestAccount,
} from '@/lib/localLedger';
import { isNetworkError } from '@/lib/network';
import {
  loadAccountSnapshot,
  mergeLiveAccounts,
  persistAccountSnapshot,
} from '@/lib/offline';
import { cacheGet, cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';

export { roundMoney };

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

function isMissingHolderColumn(message: string) {
  return /holder_name/i.test(message);
}

function isMissingSavingsColumn(message: string) {
  return /is_savings/i.test(message);
}

function isMissingIconColumn(message: string) {
  return /icon_path/i.test(message);
}

function dropUnknownAccountColumns(payload: Record<string, unknown>, message: string) {
  if (isMissingHolderColumn(message)) delete payload.holder_name;
  if (isMissingSavingsColumn(message)) delete payload.is_savings;
  if (isMissingIconColumn(message)) delete payload.icon_path;
}

export async function listAccounts(includeArchived = false): Promise<Account[]> {
  if (isGuest()) {
    const rows = await listGuestAccounts(includeArchived);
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
    if (merged.length || snap.length) return cacheSet(`accounts:${includeArchived}`, merged);
    throw err;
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
  if (isGuest()) {
    const account = await createGuestAccount({
      name: input.name,
      kind: input.kind,
      balance: input.balance,
      holderName: input.holderName,
      isSavings: input.isSavings,
      iconPath: input.iconPath,
    });
    cacheInvalidate('accounts');
    cacheInvalidate('expenses');
    return account;
  }
  const holder = input.holderName?.trim() || null;
  const payload: Record<string, unknown> = {
    user_id: input.userId,
    name: input.name.trim(),
    kind: input.kind,
    balance: roundMoney(input.balance ?? 0),
    holder_name: holder,
    is_savings: Boolean(input.isSavings),
    icon_path: input.iconPath?.trim() || null,
  };

  let { data, error } = await supabase.from('accounts').insert(payload).select('*').single();
  if (error && isMissingIconColumn(error.message) && input.iconPath) {
    throw new Error(
      'Custom account icons need a database update. Run schema_v14_account_icon.sql in the Supabase SQL Editor, then try again.'
    );
  }
  if (error && isMissingSavingsColumn(error.message) && input.isSavings) {
    throw new Error(
      'Savings accounts need a database update. Run schema_v12_savings.sql in the Supabase SQL Editor, then try again.'
    );
  }
  if (error && (isMissingHolderColumn(error.message) || isMissingSavingsColumn(error.message) || isMissingIconColumn(error.message))) {
    dropUnknownAccountColumns(payload, error.message);
    const retry = await supabase.from('accounts').insert(payload).select('*').single();
    data = retry.data;
    error = retry.error;
    if (error && (isMissingHolderColumn(error.message) || isMissingSavingsColumn(error.message) || isMissingIconColumn(error.message))) {
      dropUnknownAccountColumns(payload, error.message);
      const retry2 = await supabase.from('accounts').insert(payload).select('*').single();
      data = retry2.data;
      error = retry2.error;
    }
  }
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
  const account = mapAccount(data as Record<string, unknown>);
  await logAccountLifecycle({
    userId: input.userId,
    accountId: account.id,
    kind: 'opened',
    amount: account.balance,
    name: account.name,
  }).catch(() => undefined);
  return account;
}

export async function getAccount(id: string): Promise<Account | null> {
  if (isGuest()) return getGuestAccount(id);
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

  const payload: Record<string, unknown> = {
    name,
    kind: input.kind,
    holder_name: input.holderName?.trim() || null,
    is_savings: Boolean(input.isSavings),
  };
  if (input.iconPath !== undefined) payload.icon_path = input.iconPath?.trim() || null;

  let { error } = await supabase.from('accounts').update(payload).eq('id', input.id);
  if (error && isMissingIconColumn(error.message) && input.iconPath) {
    throw new Error(
      'Custom account icons need a database update. Run schema_v14_account_icon.sql in the Supabase SQL Editor, then try again.'
    );
  }
  if (error && isMissingSavingsColumn(error.message) && input.isSavings) {
    throw new Error(
      'Savings accounts need a database update. Run schema_v12_savings.sql in the Supabase SQL Editor, then try again.'
    );
  }
  if (error && (isMissingHolderColumn(error.message) || isMissingSavingsColumn(error.message) || isMissingIconColumn(error.message))) {
    dropUnknownAccountColumns(payload, error.message);
    const retry = await supabase.from('accounts').update(payload).eq('id', input.id);
    error = retry.error;
    if (error && (isMissingHolderColumn(error.message) || isMissingSavingsColumn(error.message) || isMissingIconColumn(error.message))) {
      dropUnknownAccountColumns(payload, error.message);
      const retry2 = await supabase.from('accounts').update(payload).eq('id', input.id);
      error = retry2.error;
    }
  }
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
}

export async function updateAccountBalance(id: string, balance: number): Promise<void> {
  if (isGuest()) {
    const account = await getGuestAccount(id);
    if (!account) throw new Error('Account not found.');
    await applyGuestBalanceDelta(id, roundMoney(balance) - roundMoney(account.balance), {
      allowArchived: true,
    });
    cacheInvalidate('accounts');
    return;
  }
  const { error } = await supabase.from('accounts').update({ balance: roundMoney(balance) }).eq('id', id);
  if (error) throw new Error(error.message);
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
    throw new Error(
      `Insufficient balance. Available ${available.toFixed(2)}.`
    );
  }
}

type BalanceMoveOpts = { allowMissing?: boolean; allowArchived?: boolean; retries?: number };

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
  const { data, error } = await supabase
    .from('accounts')
    .select('balance, is_archived')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    if (opts.allowMissing) return;
    throw new Error('Account not found.');
  }
  if (data.is_archived && !opts.allowArchived) {
    throw new Error('This account is archived. Restore it before using it.');
  }
  const current = roundMoney(Number(data.balance));
  const next = roundMoney(current + delta);
  if (next < -0.001) {
    throw new Error(`Insufficient balance. Available ${current.toFixed(2)}.`);
  }
  const { data: updated, error: updateError } = await supabase
    .from('accounts')
    .update({ balance: next })
    .eq('id', id)
    .eq('balance', data.balance)
    .select('id');
  if (updateError) throw new Error(updateError.message);
  if (!updated?.length) {
    if ((opts.retries ?? 0) < 1) {
      return adjustAccountBalance(id, delta, { ...opts, retries: (opts.retries ?? 0) + 1 });
    }
    throw new Error('Balance changed. Try again.');
  }
  cacheInvalidate('accounts');
}

/** Apply a list of balance changes. Returns an undo function if any move succeeded. */
export async function applyBalanceMoves(
  moves: { id: string; delta: number }[],
  opts: BalanceMoveOpts = {}
): Promise<() => Promise<void>> {
  const applied: { id: string; delta: number }[] = [];
  try {
    for (const move of moves) {
      const delta = roundMoney(move.delta);
      if (!move.id || Math.abs(delta) < 0.001) continue;
      await adjustAccountBalance(move.id, delta, opts);
      applied.push({ id: move.id, delta });
    }
  } catch (err) {
    for (const move of [...applied].reverse()) {
      await adjustAccountBalance(move.id, -move.delta, {
        allowMissing: true,
        allowArchived: true,
      }).catch(() => undefined);
    }
    throw err;
  }
  return async () => {
    for (const move of [...applied].reverse()) {
      await adjustAccountBalance(move.id, -move.delta, {
        allowMissing: true,
        allowArchived: true,
      }).catch(() => undefined);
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
  const { error } = await supabase.from('accounts').update({ is_archived: true }).eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
}

export async function unarchiveAccount(id: string): Promise<void> {
  if (isGuest()) {
    await archiveGuestAccount(id, false);
    cacheInvalidate('accounts');
    return;
  }
  const { error } = await supabase.from('accounts').update({ is_archived: false }).eq('id', id);
  if (error) throw new Error(error.message);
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
  if (isGuest()) {
    await deleteGuestAccount(id);
    cacheInvalidate('accounts');
    if (userId) {
      await logAccountLifecycle({
        userId,
        accountId: null,
        kind: 'closed',
        amount: 0,
        name: account.name,
      }).catch(() => undefined);
    }
    return;
  }
  const { error } = await supabase.from('accounts').delete().eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
  if (userId) {
    await logAccountLifecycle({
      userId,
      accountId: null,
      kind: 'closed',
      amount: 0,
      name: account.name,
    }).catch(() => undefined);
  }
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
  const row: Record<string, unknown> = {
    user_id: input.userId,
    amount: roundMoney(Math.abs(input.amount)),
    category: opened ? 'Account opened' : 'Account closed',
    note: opened ? `Opened ${input.name}` : `Closed ${input.name}`,
    spent_at: todayKey(),
    type: 'transfer',
    account_id: input.accountId,
    to_account_id: null,
  };
  let { error } = await supabase.from('expenses').insert(row);
  if (error && /amount/i.test(error.message) && Number(row.amount) === 0) {
    return;
  }
  if (error) throw new Error(error.message);
  cacheInvalidate('expenses');
}

export async function reconcileAccountBalance(input: {
  userId: string;
  accountId: string;
  newBalance: number;
}): Promise<void> {
  if (Number.isNaN(input.newBalance) || input.newBalance < 0) {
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
  const undo = await applyBalanceMoves([{ id: input.accountId, delta }]);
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
    await addGuestExpense(input.userId, payload);
    cacheInvalidate('expenses');
    return;
  }
  const { error } = await supabase.from('expenses').insert({
    user_id: input.userId,
    ...payload,
  });
  if (error) {
    await undo();
    if (isNetworkError(error)) {
      const { enqueueCreateExpense } = await import('@/lib/offline');
      await enqueueCreateExpense(input.userId, payload);
      cacheInvalidate('expenses');
      cacheInvalidate('accounts');
      return;
    }
    throw new Error(error.message);
  }
  cacheInvalidate('expenses');
}

export async function transferBetweenAccounts(input: {
  userId: string;
  fromId: string;
  toId: string;
  amount: number;
  fee_amount?: number;
  note?: string;
  date: string;
}): Promise<void> {
  if (input.fromId === input.toId) {
    throw new Error('You cannot transfer from an account to the same account.');
  }
  const amount = roundMoney(input.amount);
  const fee = roundMoney(input.fee_amount ?? 0);
  if (amount <= 0) throw new Error('Enter a valid amount.');
  if (fee < 0) throw new Error('Fee cannot be negative.');
  await assertSufficientFunds(input.fromId, amount + fee);
  const destination = await getAccount(input.toId);
  if (!destination) throw new Error('Account not found.');
  if (destination.is_archived) {
    throw new Error('This account is archived. Restore it before using it.');
  }

  const undo = await applyBalanceMoves([
    { id: input.fromId, delta: -(amount + fee) },
    { id: input.toId, delta: amount },
  ]);

  const insertPayload = {
    amount,
    fee_amount: fee,
    category: 'Transfer',
    note: input.note?.trim() || 'Transfer',
    spent_at: input.date,
    type: 'transfer' as const,
    account_id: input.fromId,
    to_account_id: input.toId,
  };
  if (isGuest()) {
    await addGuestExpense(input.userId, insertPayload);
    cacheInvalidate('expenses');
    return;
  }

  const payload: Record<string, unknown> = {
    user_id: input.userId,
    ...insertPayload,
  };
  let { error } = await supabase.from('expenses').insert(payload);
  if (error && /fee_amount/i.test(error.message)) {
    if (fee > 0) {
      await undo();
      throw new Error(
        'Bank fees need a database update. Run schema_v21_bank_fee.sql in the Supabase SQL Editor, then try again.'
      );
    }
    delete payload.fee_amount;
    ({ error } = await supabase.from('expenses').insert(payload));
  }
  if (error) {
    await undo();
    if (isNetworkError(error)) {
      const { enqueueCreateExpense } = await import('@/lib/offline');
      await enqueueCreateExpense(input.userId, insertPayload);
      cacheInvalidate('expenses');
      cacheInvalidate('accounts');
      return;
    }
    throw new Error(error.message);
  }
  cacheInvalidate('expenses');
}

export function totalBalance(accounts: Account[]): number {
  return accounts.reduce((sum, a) => sum + Number(a.balance), 0);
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
  const response = await fetch(localUri);
  const blob = await response.blob();
  const ext = localUri.toLowerCase().includes('.png') ? 'png' : 'jpg';
  const path = `${userId}/account-icons/${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('avatars').upload(path, blob, {
    contentType: blob.type || `image/${ext}`,
    upsert: true,
  });
  if (error) {
    if (/bucket|not found|does not exist/i.test(error.message)) {
      throw new Error('Run schema_v6_profile.sql in Supabase to enable account icons.');
    }
    throw new Error(error.message);
  }
  cacheInvalidate('account-icon');
  return path;
}

export async function getAccountIconUrl(iconPath: string | null | undefined): Promise<string | null> {
  if (!iconPath) return null;
  const cacheKey = `account-icon:${iconPath}`;
  const cached = cacheGet<string>(cacheKey);
  if (cached) return cached;
  const { data, error } = await supabase.storage.from('avatars').createSignedUrl(iconPath, 60 * 60);
  if (error || !data?.signedUrl) return null;
  return cacheSet(cacheKey, data.signedUrl);
}
