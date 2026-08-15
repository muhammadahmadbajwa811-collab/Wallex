import { format } from 'date-fns';

import type { Budget, RecurringRule } from '@/types/expense';
import { clampDayOfMonth, shouldPostToday } from '@/lib/calendar';
import { getAccount } from '@/lib/accounts';
import { createExpense } from '@/lib/expenses';
import { cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';

export function monthKey(date = new Date()) {
  return format(date, 'yyyy-MM');
}

function mapBudget(row: Record<string, unknown>, category: string | null): Budget {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    month_key: String(row.month_key),
    amount: Number(row.amount),
    category,
  };
}

export async function getMonthlyBudget(userId: string, key = monthKey()): Promise<Budget | null> {
  const cacheKey = `budget:month:${userId}:${key}`;
  const primary = await supabase
    .from('budgets')
    .select('*')
    .eq('user_id', userId)
    .eq('month_key', key)
    .eq('category', '')
    .maybeSingle();

  if (!primary.error && primary.data) {
    return cacheSet(cacheKey, mapBudget(primary.data as Record<string, unknown>, null));
  }

  const fallback = await supabase
    .from('budgets')
    .select('*')
    .eq('user_id', userId)
    .eq('month_key', key)
    .is('category', null)
    .maybeSingle();

  if (fallback.error) throw new Error(fallback.error.message);
  if (!fallback.data) return cacheSet(cacheKey, null);
  return cacheSet(cacheKey, mapBudget(fallback.data as Record<string, unknown>, null));
}

export async function upsertMonthlyBudget(userId: string, amount: number, key = monthKey()) {
  const existing = await getMonthlyBudget(userId, key);
  if (existing?.id) {
    const { error } = await supabase.from('budgets').update({ amount, category: '' }).eq('id', existing.id);
    if (error) throw new Error(error.message);
    cacheInvalidate('budget');
    return;
  }

  const { error } = await supabase.from('budgets').insert({
    user_id: userId,
    month_key: key,
    amount,
    category: '',
  });
  if (error) throw new Error(error.message);
  cacheInvalidate('budget');
}

export async function listCategoryBudgets(userId: string, key = monthKey()): Promise<Budget[]> {
  const { data, error } = await supabase
    .from('budgets')
    .select('*')
    .eq('user_id', userId)
    .eq('month_key', key)
    .not('category', 'is', null)
    .neq('category', '');
  if (error) throw new Error(error.message);
  const rows = (data ?? [])
    .map((row) => ({
      id: String(row.id),
      user_id: String(row.user_id),
      month_key: String(row.month_key),
      amount: Number(row.amount),
      category: row.category == null ? null : String(row.category),
    }))
    .filter((row) => Boolean(row.category?.trim()));
  return cacheSet(`budget:cats:${userId}:${key}`, rows);
}

export async function upsertCategoryBudget(
  userId: string,
  category: string,
  amount: number,
  key = monthKey()
) {
  const { error } = await supabase.from('budgets').upsert(
    {
      user_id: userId,
      month_key: key,
      amount,
      category,
    },
    { onConflict: 'user_id,month_key,category' }
  );
  if (error) throw new Error(error.message);
  cacheInvalidate('budget');
}

export async function listRecurring(): Promise<RecurringRule[]> {
  const { data, error } = await supabase
    .from('recurring_rules')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return cacheSet(
    'recurring',
    (data ?? []).map((row) => ({
      id: String(row.id),
      user_id: String(row.user_id),
      title: String(row.title),
      amount: Number(row.amount),
      category: String(row.category),
      account_id: row.account_id == null ? null : String(row.account_id),
      type: row.type as 'expense' | 'income',
      day_of_month: Number(row.day_of_month),
      active: Boolean(row.active),
      last_generated_month: row.last_generated_month == null ? null : String(row.last_generated_month),
      is_subscription: Boolean(row.is_subscription),
    }))
  );
}

export async function createRecurring(input: {
  userId: string;
  title: string;
  amount: number;
  category: string;
  account_id?: string | null;
  type?: 'expense' | 'income';
  day_of_month: number;
  is_subscription?: boolean;
}) {
  if (!input.account_id) {
    throw new Error('Choose an account for this rule.');
  }
  const { error } = await supabase.from('recurring_rules').insert({
    user_id: input.userId,
    title: input.title.trim(),
    amount: input.amount,
    category: input.category,
    account_id: input.account_id || null,
    type: input.type ?? 'expense',
    day_of_month: input.day_of_month,
    is_subscription: input.is_subscription ?? false,
  });
  if (error) throw new Error(error.message);
  cacheInvalidate('recurring');
}

export async function updateRecurring(input: {
  id: string;
  title: string;
  amount: number;
  category: string;
  day_of_month: number;
  account_id?: string | null;
}): Promise<void> {
  const title = input.title.trim();
  if (!title) throw new Error('Enter a title.');
  if (!(input.amount > 0)) throw new Error('Enter a valid amount.');
  if (input.day_of_month < 1 || input.day_of_month > 31) {
    throw new Error('Day of month must be 1–31.');
  }
  if (!input.account_id) {
    throw new Error('Choose an account for this rule.');
  }

  const { error } = await supabase
    .from('recurring_rules')
    .update({
      title,
      amount: input.amount,
      category: input.category,
      day_of_month: input.day_of_month,
      account_id: input.account_id || null,
    })
    .eq('id', input.id);
  if (error) throw new Error(error.message);
  cacheInvalidate('recurring');
}

export async function deleteRecurring(id: string): Promise<void> {
  const { error } = await supabase.from('recurring_rules').delete().eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('recurring');
}

export async function setRecurringActive(id: string, active: boolean): Promise<void> {
  const { error } = await supabase.from('recurring_rules').update({ active }).eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('recurring');
}

let recurringProcessing: Promise<number> | null = null;

export async function processRecurringForCurrentMonth(userId: string): Promise<number> {
  if (recurringProcessing) return recurringProcessing;

  const run = (async () => {
    const key = monthKey();
    const rules = await listRecurring();
    const active = rules.filter((r) => r.active && r.last_generated_month !== key);
    const today = new Date();
    let posted = 0;

    for (const rule of active) {
      // Bill day 31 → last day of short months (Netflix/Spotify style).
      if (!shouldPostToday(rule.day_of_month, today)) continue;

      const dueDay = clampDayOfMonth(today.getFullYear(), today.getMonth() + 1, rule.day_of_month);

      if (!rule.account_id) continue;
      const account = await getAccount(rule.account_id);
      if (!account || account.is_archived) continue;

      // Claim this month first so concurrent home focuses cannot double-post.
      const claim = await supabase
        .from('recurring_rules')
        .update({ last_generated_month: key })
        .eq('id', rule.id)
        .or(`last_generated_month.is.null,last_generated_month.neq.${key}`)
        .select('id');
      if (claim.error) throw new Error(claim.error.message);
      if (!claim.data?.length) continue;

      const spentAt = `${key}-${String(dueDay).padStart(2, '0')}`;
      try {
        await createExpense(userId, {
          amount: rule.amount,
          category: rule.category,
          note: `Recurring: ${rule.title}`,
          spent_at: spentAt,
          type: rule.type,
          account_id: rule.account_id,
        });
        posted += 1;
      } catch {
        // Allow a later retry. Do not abort the rest of this month's rules.
        await supabase
          .from('recurring_rules')
          .update({ last_generated_month: rule.last_generated_month })
          .eq('id', rule.id);
      }
    }
    cacheInvalidate('recurring');
    return posted;
  })().finally(() => {
    recurringProcessing = null;
  });
  recurringProcessing = run;
  return run;
}
