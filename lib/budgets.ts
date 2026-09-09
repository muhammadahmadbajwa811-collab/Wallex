import { addDays, endOfMonth, format, startOfDay } from 'date-fns';

import type { Budget, Expense, RecurringRule } from '@/types/expense';
import { isFixedBudgetCategory } from '@/constants/Categories';
import { clampDayOfMonth, shouldPostToday } from '@/lib/calendar';
import { getAccount, roundMoney } from '@/lib/accounts';
import { createExpense, listExpensesInRange } from '@/lib/expenses';
import {
  deleteDeviceBudget,
  deleteDeviceBudgetByKey,
  deleteDeviceRecurring,
  listDeviceBudgets,
  listDeviceRecurring,
  upsertDeviceBudget,
  upsertDeviceRecurring,
} from '@/lib/deviceLedger';
import { isGuest, isGuestUserId } from '@/lib/guest';
import { newUuid } from '@/lib/ids';
import {
  deleteGuestBudgetByKey,
  listGuestBudgets,
  upsertGuestBudget,
} from '@/lib/localLedger';
import { isNetworkError } from '@/lib/network';
import {
  enqueueDelete,
  enqueuePut,
  ensureLocalHydrated,
  loadBudgetSnapshot,
  persistBudgetSnapshot,
  requestSync,
} from '@/lib/offline';
import { cacheInvalidate, cacheSet, getSessionCacheUser } from '@/lib/sessionCache';
import {
  billingWindowForMonth,
  findMatchingSubscriptionExpense,
  findSubscriptionForExpense,
  SUBSCRIPTION_MATCH_WINDOW_DAYS,
} from '@/lib/subscriptionSync';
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

async function writeSignedBudget(
  userId: string,
  month_key: string,
  amount: number | null,
  category: string | null,
  existing?: Budget | null
) {
  if (amount == null || amount <= 0) {
    if (existing?.id) {
      await deleteDeviceBudget(userId, existing.id);
      await enqueueDelete('budgets', existing.id, userId);
    } else {
      await deleteDeviceBudgetByKey(userId, month_key, category);
    }
    cacheInvalidate('budget');
    void requestSync(userId);
    return;
  }
  const row: Budget = {
    id: existing?.id ?? newUuid(),
    user_id: userId,
    month_key,
    amount: roundMoney(amount),
    category,
  };
  await upsertDeviceBudget(userId, row);
  await enqueuePut('budgets', row, userId);
  cacheInvalidate('budget');
  void requestSync(userId);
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
  await writeSignedBudget(userId, key, amount, '', existing);
}

async function getBudgetByKey(userId: string, key: string, cacheKey: string): Promise<Budget | null> {
  if (isGuest()) {
    const rows = await listGuestBudgets();
    const row =
      rows.find((b) => b.month_key === key && !b.category) ??
      rows.find((b) => b.month_key === key && b.category == null);
    return cacheSet(cacheKey, row ?? null);
  }
  await ensureLocalHydrated(userId);
  const rows = await listDeviceBudgets(userId);
  const row =
    rows.find((b) => b.month_key === key && !b.category) ??
    rows.find((b) => b.month_key === key && b.category == null) ??
    null;
  void requestSync(userId);
  return cacheSet(cacheKey, row);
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
  await writeSignedBudget(userId, key, amount, '', existing);
}

export async function listCategoryBudgets(userId: string, key = monthKey()): Promise<Budget[]> {
  if (isGuest()) {
    const rows = (await listGuestBudgets()).filter(
      (row) => row.month_key === key && Boolean(row.category?.trim())
    );
    return cacheSet(`budget:cats:${userId}:${key}`, rows);
  }
  await ensureLocalHydrated(userId);
  const rows = (await listDeviceBudgets(userId)).filter(
    (row) => row.month_key === key && Boolean(row.category?.trim())
  );
  void requestSync(userId);
  return cacheSet(`budget:cats:${userId}:${key}`, rows);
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
  const existing = (await listDeviceBudgets(userId)).find(
    (b) => b.month_key === key && b.category === category
  );
  await writeSignedBudget(userId, key, amount, category, existing ?? null);
}

export async function deleteCategoryBudget(userId: string, category: string, key = monthKey()) {
  if (isGuest()) {
    await deleteGuestBudgetByKey(key, category);
    cacheInvalidate('budget');
    return;
  }
  const existing = (await listDeviceBudgets(userId)).find(
    (b) => b.month_key === key && b.category === category
  );
  await writeSignedBudget(userId, key, null, category, existing ?? null);
}

export async function listRecurring(): Promise<RecurringRule[]> {
  if (isGuest()) return cacheSet('recurring', [] as RecurringRule[]);
  const userId = getSessionCacheUser();
  if (userId) {
    await ensureLocalHydrated(userId);
    const rows = await listDeviceRecurring(userId);
    void requestSync(userId);
    return cacheSet('recurring', rows);
  }
  return cacheSet('recurring', [] as RecurringRule[]);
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
  const rule: RecurringRule = {
    id: newUuid(),
    user_id: input.userId,
    title: input.title.trim(),
    amount: input.amount,
    category: input.category,
    account_id: input.account_id || null,
    type: input.type ?? 'expense',
    day_of_month: input.day_of_month,
    active: true,
    last_generated_month: null,
    is_subscription: input.is_subscription ?? false,
  };
  await upsertDeviceRecurring(input.userId, rule);
  await enqueuePut('recurring_rules', rule, input.userId);
  void requestSync(input.userId);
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
  if (isGuest()) throw new Error('Create an account to manage subscriptions.');
  const title = input.title.trim();
  if (!title) throw new Error('Enter a title.');
  if (!(input.amount > 0)) throw new Error('Enter a valid amount.');
  if (input.day_of_month < 1 || input.day_of_month > 31) {
    throw new Error('Day of month must be 1–31.');
  }
  if (!input.account_id) {
    throw new Error('Choose an account for this rule.');
  }
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) throw new Error('Choose an account for this rule.');
  const existing = (await listDeviceRecurring(userId)).find((r) => r.id === input.id);
  if (!existing) throw new Error('Rule not found.');
  const next: RecurringRule = {
    ...existing,
    title,
    amount: input.amount,
    category: input.category,
    day_of_month: input.day_of_month,
    account_id: input.account_id || null,
  };
  await upsertDeviceRecurring(userId, next);
  await enqueuePut('recurring_rules', next, userId);
  void requestSync(userId);
  cacheInvalidate('recurring');
}

export async function deleteRecurring(id: string): Promise<void> {
  if (isGuest()) return;
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return;
  await deleteDeviceRecurring(userId, id);
  await enqueueDelete('recurring_rules', id, userId);
  void requestSync(userId);
  cacheInvalidate('recurring');
}

export async function setRecurringActive(id: string, active: boolean): Promise<void> {
  if (isGuest()) return;
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return;
  const existing = (await listDeviceRecurring(userId)).find((r) => r.id === id);
  if (!existing) return;
  const next = { ...existing, active };
  await upsertDeviceRecurring(userId, next);
  await enqueuePut('recurring_rules', next, userId);
  void requestSync(userId);
  cacheInvalidate('recurring');
}

/** Mark a subscription cycle as settled for a month (no second auto-post). */
export async function markRecurringCyclePaid(
  ruleId: string,
  paidMonthKey: string
): Promise<void> {
  if (isGuest()) return;
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return;
  const existing = (await listDeviceRecurring(userId)).find((r) => r.id === ruleId);
  if (!existing) return;
  if (existing.last_generated_month === paidMonthKey) return;
  const next = { ...existing, last_generated_month: paidMonthKey };
  await upsertDeviceRecurring(userId, next);
  await enqueuePut('recurring_rules', next, userId);
  void requestSync(userId);
  cacheInvalidate('recurring');
}

/**
 * When a bank notification (or manual expense) matches a subscription in its
 * billing window, mark that cycle paid so the schedule does not double-post.
 */
export async function linkExpenseToSubscriptions(expense: Expense): Promise<boolean> {
  if (isGuest()) return false;
  const rules = await listRecurring();
  const hit = findSubscriptionForExpense(expense, rules);
  if (!hit) return false;
  await markRecurringCyclePaid(hit.rule.id, hit.window.monthKey);
  return true;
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
    const todayKey = format(today, 'yyyy-MM-dd');
    let posted = 0;
    const skipped: string[] = [];

    const year = today.getFullYear();
    const month = today.getMonth() + 1;
    const rangeStart = format(
      addDays(startOfDay(today), -(SUBSCRIPTION_MATCH_WINDOW_DAYS + 5)),
      'yyyy-MM-dd'
    );
    const rangeEnd = format(
      addDays(startOfDay(today), SUBSCRIPTION_MATCH_WINDOW_DAYS + 5),
      'yyyy-MM-dd'
    );
    const nearbyExpenses = active.some((r) => r.is_subscription)
      ? await listExpensesInRange(rangeStart, rangeEnd).catch(() => [] as Expense[])
      : [];

    for (const rule of active) {
      if (!rule.account_id) continue;
      const account = await getAccount(rule.account_id);
      if (!account || account.is_archived) continue;
      if (rule.last_generated_month === key) continue;

      const dueDay = clampDayOfMonth(year, month, rule.day_of_month);

      // Subscriptions: capture is preferred. Match early/late bank hits in a
      // ±N day window; only fall back to auto-post after the window ends.
      if (rule.is_subscription) {
        const window = billingWindowForMonth(year, month, rule.day_of_month);
        const matched = findMatchingSubscriptionExpense(rule, nearbyExpenses, window);
        if (matched) {
          const claimed = { ...rule, last_generated_month: key };
          await upsertDeviceRecurring(userId, claimed);
          await enqueuePut('recurring_rules', claimed, userId);
          continue;
        }
        if (todayKey < window.windowStart) continue;
        if (todayKey <= window.windowEnd) continue;
        // Past window with no bank match → one scheduled fallback post.
      } else if (!shouldPostToday(rule.day_of_month, today)) {
        continue;
      }

      const claimed = { ...rule, last_generated_month: key };
      await upsertDeviceRecurring(userId, claimed);
      await enqueuePut('recurring_rules', claimed, userId);

      const spentAt = rule.is_subscription
        ? todayKey
        : `${key}-${String(dueDay).padStart(2, '0')}`;
      try {
        await createExpense(userId, {
          amount: rule.amount,
          category: rule.category,
          note: rule.is_subscription
            ? `Subscription: ${rule.title}`
            : `Recurring: ${rule.title}`,
          spent_at: spentAt,
          type: rule.type,
          account_id: rule.account_id,
        });
        posted += 1;
      } catch (err) {
        skipped.push(
          `${rule.title}: ${err instanceof Error ? err.message : 'Could not post this month'}`
        );
        const rollback = { ...rule, last_generated_month: rule.last_generated_month };
        await upsertDeviceRecurring(userId, rollback);
        await enqueuePut('recurring_rules', rollback, userId);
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
