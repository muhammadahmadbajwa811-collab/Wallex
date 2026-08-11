import { format } from 'date-fns';

import type { Budget, RecurringRule } from '@/types/expense';
import { createExpense } from '@/lib/expenses';
import { supabase } from '@/lib/supabase';

export function monthKey(date = new Date()) {
  return format(date, 'yyyy-MM');
}

export async function getMonthlyBudget(userId: string, key = monthKey()): Promise<Budget | null> {
  const primary = await supabase
    .from('budgets')
    .select('*')
    .eq('user_id', userId)
    .eq('month_key', key)
    .eq('category', '')
    .maybeSingle();

  if (!primary.error && primary.data) {
    return {
      id: String(primary.data.id),
      user_id: String(primary.data.user_id),
      month_key: String(primary.data.month_key),
      amount: Number(primary.data.amount),
      category: null,
    };
  }

  const fallback = await supabase
    .from('budgets')
    .select('*')
    .eq('user_id', userId)
    .eq('month_key', key)
    .is('category', null)
    .maybeSingle();

  if (fallback.error) throw new Error(fallback.error.message);
  if (!fallback.data) return null;
  return {
    id: String(fallback.data.id),
    user_id: String(fallback.data.user_id),
    month_key: String(fallback.data.month_key),
    amount: Number(fallback.data.amount),
    category: null,
  };
}

export async function upsertMonthlyBudget(userId: string, amount: number, key = monthKey()) {
  const existing = await getMonthlyBudget(userId, key);
  if (existing?.id) {
    const { error } = await supabase.from('budgets').update({ amount, category: '' }).eq('id', existing.id);
    if (error) throw new Error(error.message);
    return;
  }

  const { error } = await supabase.from('budgets').insert({
    user_id: userId,
    month_key: key,
    amount,
    category: '',
  });
  if (error) throw new Error(error.message);
}

export async function listCategoryBudgets(userId: string, key = monthKey()): Promise<Budget[]> {
  const { data, error } = await supabase
    .from('budgets')
    .select('*')
    .eq('user_id', userId)
    .eq('month_key', key)
    .not('category', 'is', null);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: String(row.id),
    user_id: String(row.user_id),
    month_key: String(row.month_key),
    amount: Number(row.amount),
    category: row.category == null ? null : String(row.category),
  }));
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
}

export async function listRecurring(): Promise<RecurringRule[]> {
  const { data, error } = await supabase
    .from('recurring_rules')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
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
  }));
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
  const { error } = await supabase.from('recurring_rules').insert({
    user_id: input.userId,
    title: input.title.trim(),
    amount: input.amount,
    category: input.category,
    account_id: input.account_id || null,
    type: input.type ?? 'expense',
    day_of_month: input.day_of_month,
    is_subscription: input.is_subscription ?? input.type !== 'income',
  });
  if (error) throw new Error(error.message);
}

export async function processRecurringForCurrentMonth(userId: string) {
  const key = monthKey();
  const rules = await listRecurring();
  const active = rules.filter((r) => r.active && r.last_generated_month !== key);
  const today = new Date();
  const day = today.getDate();

  for (const rule of active) {
    if (day < rule.day_of_month) continue;
    const spentAt = `${key}-${String(rule.day_of_month).padStart(2, '0')}`;
    await createExpense(userId, {
      amount: rule.amount,
      category: rule.category,
      note: `Recurring: ${rule.title}`,
      spent_at: spentAt,
      type: rule.type,
      account_id: rule.account_id,
    });
    await supabase
      .from('recurring_rules')
      .update({ last_generated_month: key })
      .eq('id', rule.id);
  }
}
