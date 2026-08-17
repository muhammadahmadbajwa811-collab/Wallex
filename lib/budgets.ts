import { endOfMonth, format } from 'date-fns';

import type { Budget, RecurringRule } from '@/types/expense';
import { isFixedBudgetCategory } from '@/constants/Categories';
import { clampDayOfMonth, shouldPostToday } from '@/lib/calendar';
import { getAccount, roundMoney } from '@/lib/accounts';
import { createExpense } from '@/lib/expenses';
import { isGuest } from '@/lib/guest';
import {
  deleteGuestBudgetByKey,
  listGuestBudgets,
  upsertGuestBudget,
} from '@/lib/localLedger';
import { isNetworkError } from '@/lib/network';
import { loadBudgetSnapshot, persistBudgetSnapshot } from '@/lib/offline';
import { cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';

export function monthKey(date = new Date()) {
  return format(date, 'yyyy-MM');
}

export type StandingBudgetKind = 'daily' | 'weekly' | 'daily-weekday' | 'daily-weekend';

export function standingBudgetKey(kind: StandingBudgetKind) {
  return kind;
}

export function daysInMonth(date = new Date()) {
  return endOfMonth(date).getDate();
}

export function isWeekendDate(date: Date) {
  const day = date.getDay();
  return day === 0 || day === 6;
}

export function monthWeekdayCounts(date = new Date()) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const days = daysInMonth(date);
  let weekdays = 0;
  let weekends = 0;
  for (let d = 1; d <= days; d += 1) {
    const dow = new Date(year, month, d).getDay();
    if (dow === 0 || dow === 6) weekends += 1;
    else weekdays += 1;
  }
  return { weekdays, weekends, days };
}

/** Weekend days get 1.5× a weekday so the daily cap is larger on Sat/Sun. */
export const WEEKEND_DAILY_WEIGHT = 1.5;

export type FlexibleSplit = {
  reserved: number;
  flexible: number;
  weekday: number;
  weekend: number;
  weekly: number;
  evenDaily: number;
};

export function reservedFromCategories(categories: { category: string; amount: number }[]) {
  return roundMoney(
    categories
      .filter((row) => isFixedBudgetCategory(row.category))
      .reduce((sum, row) => sum + row.amount, 0)
  );
}

export function flexibleSplit(monthly: number, reserved: number, date = new Date()): FlexibleSplit {
  const flex = roundMoney(Math.max(0, monthly - Math.max(0, reserved)));
  const { weekdays, weekends, days } = monthWeekdayCounts(date);
  const units = weekdays + weekends * WEEKEND_DAILY_WEIGHT;
  const weekday = units > 0 ? roundMoney(flex / units) : 0;
  const weekend = roundMoney(weekday * WEEKEND_DAILY_WEIGHT);
  const weekly = roundMoney(weekday * 5 + weekend * 2);
  return {
    reserved: roundMoney(reserved),
    flexible: flex,
    weekday,
    weekend,
    weekly,
    evenDaily: days > 0 ? roundMoney(flex / days) : 0,
  };
}

export async function reservedFixedAmount(
  userId: string,
  categories: { category: string; amount: number }[]
): Promise<number> {
  const fromCats = reservedFromCategories(categories);
  try {
    const rules = await listRecurring();
    const fromRules = rules
      .filter(
        (rule) =>
          rule.active &&
          rule.type !== 'income' &&
          (rule.is_subscription || isFixedBudgetCategory(rule.category))
      )
      .reduce((sum, rule) => sum + Number(rule.amount), 0);
    return roundMoney(Math.max(fromCats, fromRules));
  } catch {
    return fromCats;
  }
}

/** Even split of a monthly amount across this month's days or weeks (flexible leftover). */
export function splitMonthlyAmount(
  monthly: number,
  kind: 'daily' | 'weekly',
  date = new Date()
): number {
  const plan = flexibleSplit(monthly, 0, date);
  return kind === 'daily' ? plan.evenDaily : plan.weekly;
}

export function splitCategoryAmounts(
  categories: { category: string; amount: number }[],
  kind: 'daily' | 'weekly',
  date = new Date()
) {
  return categories
    .filter((row) => row.category.trim() && row.amount > 0 && !isFixedBudgetCategory(row.category))
    .map((row) => ({
      category: row.category,
      amount: splitMonthlyAmount(row.amount, kind, date),
    }));
}

/** Copy monthly overall + flexible category caps into repeating daily and/or weekly budgets. */
export async function applyMonthlySplit(
  userId: string,
  monthly: number,
  categories: { category: string; amount: number }[],
  kinds: Array<'daily' | 'weekly'>,
  date = new Date()
) {
  if (!(monthly > 0) || kinds.length === 0) return;
  const reserved = await reservedFixedAmount(userId, categories);
  const plan = flexibleSplit(monthly, reserved, date);
  for (const kind of kinds) {
    if (kind === 'weekly') {
      await upsertStandingBudget(userId, 'weekly', plan.weekly);
    } else {
      await upsertStandingBudget(userId, 'daily-weekday', plan.weekday);
      await upsertStandingBudget(userId, 'daily-weekend', plan.weekend);
      await upsertStandingBudget(userId, 'daily', plan.evenDaily);
    }
    for (const row of splitCategoryAmounts(categories, kind, date)) {
      await upsertCategoryBudget(userId, row.category, row.amount, standingBudgetKey(kind));
    }
    const bills = categories.find((row) => isFixedBudgetCategory(row.category));
    if (bills?.category) {
      await deleteCategoryBudget(userId, bills.category, standingBudgetKey(kind)).catch(() => undefined);
    }
  }
}

export async function getDailyBudgetForDate(userId: string, date = new Date()) {
  const specific = await getStandingBudget(
    userId,
    isWeekendDate(date) ? 'daily-weekend' : 'daily-weekday'
  );
  if (specific?.amount) return specific;
  return getStandingBudget(userId, 'daily');
}

export function dailyCapFromStanding(
  date: Date,
  weekday: number | null,
  weekend: number | null,
  fallback: number | null
) {
  if (isWeekendDate(date) && weekend && weekend > 0) return weekend;
  if (!isWeekendDate(date) && weekday && weekday > 0) return weekday;
  return fallback && fallback > 0 ? fallback : null;
}

export async function clearDailyStanding(userId: string) {
  await upsertStandingBudget(userId, 'daily', null);
  await upsertStandingBudget(userId, 'daily-weekday', null);
  await upsertStandingBudget(userId, 'daily-weekend', null);
  const rows = await listCategoryBudgets(userId, 'daily');
  await Promise.all(
    rows.map((row) =>
      row.category ? deleteCategoryBudget(userId, row.category, 'daily') : Promise.resolve()
    )
  );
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
  return getBudgetByKey(userId, key, `budget:month:${userId}:${key}`);
}

export async function upsertMonthlyBudget(userId: string, amount: number | null, key = monthKey()) {
  if (isGuest()) {
    if (amount == null || amount <= 0) {
      await deleteGuestBudgetByKey(key, '');
      cacheInvalidate('budget');
      return;
    }
    await upsertGuestBudget({ user_id: userId, month_key: key, amount, category: '' });
    cacheInvalidate('budget');
    return;
  }
  const existing = await getMonthlyBudget(userId, key);
  if (amount == null || amount <= 0) {
    if (existing?.id) {
      const { error } = await supabase.from('budgets').delete().eq('id', existing.id);
      if (error) throw new Error(error.message);
      cacheInvalidate('budget');
    }
    return;
  }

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

async function getBudgetByKey(userId: string, key: string, cacheKey: string): Promise<Budget | null> {
  if (isGuest()) {
    const rows = await listGuestBudgets();
    const row =
      rows.find((b) => b.month_key === key && !b.category) ??
      rows.find((b) => b.month_key === key && b.category == null);
    return cacheSet(cacheKey, row ?? null);
  }
  try {
    const primary = await supabase
      .from('budgets')
      .select('*')
      .eq('user_id', userId)
      .eq('month_key', key)
      .eq('category', '')
      .maybeSingle();

    if (!primary.error && primary.data) {
      const mapped = mapBudget(primary.data as Record<string, unknown>, null);
      void persistBudgetSnapshot([mapped], userId);
      return cacheSet(cacheKey, mapped);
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
    const mapped = mapBudget(fallback.data as Record<string, unknown>, null);
    void persistBudgetSnapshot([mapped], userId);
    return cacheSet(cacheKey, mapped);
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const snap = await loadBudgetSnapshot<Budget>(userId);
    const row = snap.find((b) => b.month_key === key && !b.category) ?? null;
    if (row || snap.length) return cacheSet(cacheKey, row);
    throw err;
  }
}

/** Repeating daily or weekly spending cap (not tied to one calendar day/week). */
export async function getStandingBudget(
  userId: string,
  kind: StandingBudgetKind
): Promise<Budget | null> {
  const key = standingBudgetKey(kind);
  return getBudgetByKey(userId, key, `budget:standing:${kind}:${userId}`);
}

export async function upsertStandingBudget(
  userId: string,
  kind: StandingBudgetKind,
  amount: number | null
) {
  if (isGuest()) {
    const key = standingBudgetKey(kind);
    if (amount == null || amount <= 0) {
      await deleteGuestBudgetByKey(key, '');
      cacheInvalidate('budget');
      return;
    }
    await upsertGuestBudget({ user_id: userId, month_key: key, amount, category: '' });
    cacheInvalidate('budget');
    return;
  }
  const key = standingBudgetKey(kind);
  const existing = await getStandingBudget(userId, kind);
  if (amount == null || amount <= 0) {
    if (existing?.id) {
      const { error } = await supabase.from('budgets').delete().eq('id', existing.id);
      if (error) throw new Error(error.message);
      cacheInvalidate('budget');
    }
    return;
  }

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
  if (isGuest()) {
    const rows = (await listGuestBudgets()).filter(
      (row) => row.month_key === key && Boolean(row.category?.trim())
    );
    return cacheSet(`budget:cats:${userId}:${key}`, rows);
  }
  try {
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
    void persistBudgetSnapshot(rows, userId);
    return cacheSet(`budget:cats:${userId}:${key}`, rows);
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const snap = (await loadBudgetSnapshot<Budget>(userId)).filter(
      (row) => row.month_key === key && Boolean(row.category?.trim())
    );
    return cacheSet(`budget:cats:${userId}:${key}`, snap);
  }
}

export async function upsertCategoryBudget(
  userId: string,
  category: string,
  amount: number,
  key = monthKey()
) {
  if (isGuest()) {
    await upsertGuestBudget({ user_id: userId, month_key: key, amount, category });
    cacheInvalidate('budget');
    return;
  }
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

export async function deleteCategoryBudget(userId: string, category: string, key = monthKey()) {
  if (isGuest()) {
    await deleteGuestBudgetByKey(key, category);
    cacheInvalidate('budget');
    return;
  }
  const { error } = await supabase
    .from('budgets')
    .delete()
    .eq('user_id', userId)
    .eq('month_key', key)
    .eq('category', category);
  if (error) throw new Error(error.message);
  cacheInvalidate('budget');
}

export async function listRecurring(): Promise<RecurringRule[]> {
  if (isGuest()) return cacheSet('recurring', [] as RecurringRule[]);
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
  if (isGuest()) {
    throw new Error('Create an account to set up recurring payments.');
  }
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

let recurringProcessing: Promise<{ posted: number; skipped: string[] }> | null = null;

export async function processRecurringForCurrentMonth(
  userId: string
): Promise<{ posted: number; skipped: string[] }> {
  if (isGuest()) return { posted: 0, skipped: [] };
  if (recurringProcessing) return recurringProcessing;

  const run = (async () => {
    const key = monthKey();
    const rules = await listRecurring();
    const active = rules.filter((r) => r.active && r.last_generated_month !== key);
    const today = new Date();
    let posted = 0;
    const skipped: string[] = [];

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
      } catch (err) {
        skipped.push(
          `${rule.title}: ${err instanceof Error ? err.message : 'Could not post this month'}`
        );
        await supabase
          .from('recurring_rules')
          .update({ last_generated_month: rule.last_generated_month })
          .eq('id', rule.id);
      }
    }
    cacheInvalidate('recurring');
    return { posted, skipped };
  })().finally(() => {
    recurringProcessing = null;
  });
  recurringProcessing = run;
  return run;
}
