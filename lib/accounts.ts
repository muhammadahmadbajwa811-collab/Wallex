import type { Account, AccountKind } from '@/constants/Banks';
import { cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';

function mapAccount(row: Record<string, unknown>): Account {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    kind: row.kind as AccountKind,
    balance: Number(row.balance),
    is_archived: Boolean(row.is_archived),
    created_at: String(row.created_at),
  };
}

export async function listAccounts(includeArchived = false): Promise<Account[]> {
  let query = supabase.from('accounts').select('*').order('created_at', { ascending: true });
  if (!includeArchived) query = query.eq('is_archived', false);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return cacheSet(`accounts:${includeArchived}`, (data ?? []).map(mapAccount));
}

export async function createAccount(input: {
  userId: string;
  name: string;
  kind: AccountKind;
  balance?: number;
}): Promise<Account> {
  const { data, error } = await supabase
    .from('accounts')
    .insert({
      user_id: input.userId,
      name: input.name.trim(),
      kind: input.kind,
      balance: input.balance ?? 0,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
  return mapAccount(data);
}

export async function getAccount(id: string): Promise<Account | null> {
  const { data, error } = await supabase.from('accounts').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapAccount(data) : null;
}

export async function updateAccount(input: {
  id: string;
  name: string;
  kind: AccountKind;
  balance: number;
}): Promise<void> {
  const name = input.name.trim();
  if (!name) throw new Error('Enter an account name.');
  if (Number.isNaN(input.balance)) throw new Error('Enter a valid balance.');

  const { error } = await supabase
    .from('accounts')
    .update({
      name,
      kind: input.kind,
      balance: input.balance,
    })
    .eq('id', input.id);
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
}

export async function updateAccountBalance(id: string, balance: number): Promise<void> {
  const { error } = await supabase.from('accounts').update({ balance }).eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
}

export async function adjustAccountBalance(id: string, delta: number): Promise<void> {
  const { data, error } = await supabase.from('accounts').select('balance').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return; // account removed/archived link — ignore
  const next = Number(data.balance) + delta;
  await updateAccountBalance(id, next);
}

export async function archiveAccount(id: string): Promise<void> {
  const { error } = await supabase.from('accounts').update({ is_archived: true }).eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
}

export async function deleteAccount(id: string): Promise<void> {
  const { error } = await supabase.from('accounts').delete().eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('accounts');
}

export async function transferBetweenAccounts(input: {
  userId: string;
  fromId: string;
  toId: string;
  amount: number;
  note?: string;
  date: string;
}): Promise<void> {
  if (input.fromId === input.toId) throw new Error('Choose two different accounts.');
  if (input.amount <= 0) throw new Error('Enter a valid amount.');

  // Insert ledger row first so a failed write never drifts balances.
  const { error } = await supabase.from('expenses').insert({
    user_id: input.userId,
    amount: input.amount,
    category: 'Transfer',
    note: input.note?.trim() || 'Transfer',
    spent_at: input.date,
    type: 'transfer',
    account_id: input.fromId,
    to_account_id: input.toId,
  });
  if (error) throw new Error(error.message);
  cacheInvalidate('expenses');

  try {
    await adjustAccountBalance(input.fromId, -input.amount);
    await adjustAccountBalance(input.toId, input.amount);
  } catch {
    // Keep the saved transfer even if balance sync fails
  }
}

export function totalBalance(accounts: Account[]): number {
  return accounts.reduce((sum, a) => sum + Number(a.balance), 0);
}
