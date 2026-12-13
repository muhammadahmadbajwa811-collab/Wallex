import { addDays, endOfMonth, format, startOfDay, startOfMonth, subMonths } from 'date-fns';

import { getAccount, roundMoney } from '@/lib/accounts';
import { clampDayOfMonth, shouldPostToday } from '@/lib/calendar';
import {
  deleteDeviceBudget,
  deleteDeviceBudgetByKey,
  deleteDeviceRecurring,
  listDeviceBudgets,
  listDeviceRecurring,
  upsertDeviceBudget,
  upsertDeviceRecurring,
} from '@/lib/deviceLedger';
import { createExpense, listExpensesInRange } from '@/lib/expenses';
import { isGuest, isGuestUserId } from '@/lib/guest';
import { newUuid } from '@/lib/ids';
import { MAX_MONEY_AMOUNT } from '@/lib/ledgerMath';
import {
  deleteGuestBudgetByKey,
  listGuestBudgets,
  upsertGuestBudget,
} from '@/lib/localLedger';
import { enqueueDelete, enqueuePut, ensureLocalHydrated, requestSync } from '@/lib/offline';
import { cacheInvalidate, cacheSet, getSessionCacheUser } from '@/lib/sessionCache';
import {
  billingWindowForMonth,
  findMatchingSubscriptionExpense,
  findSubscriptionForExpense,
  SUBSCRIPTION_MATCH_WINDOW_DAYS,
} from '@/lib/subscriptionSync';
import type { Budget, Expense, RecurringRule } from '@/types/expense';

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
  await ensureLocalHydrated(userId);
  if (amount == null || amount <= 0) {
    const target =
      existing ??
      (await listDeviceBudgets(userId)).find(
        (b) => b.month_key === month_key && (b.category ?? '') === (category ?? '')
      );
    if (target?.id) {
      await deleteDeviceBudget(userId, target.id);
      await enqueueDelete('budgets', target.id, userId);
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
  await enqueuePut('budgets', row, userId, existing ? undefined : { isNew: true });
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
    await upsertGuestBudget({ user_id: userId, month_key: key, amount: roundMoney(amount), category: '' });
    cacheInvalidate('budget');
    return;
  }
  const existing = await getMonthlyBudget(userId, key);
  await writeSignedBudget(userId, key, amount, '', existing);
}

async function getBudgetByKey(
  userId: string,
  key: string,
  cacheKey: string
): Promise<Budget | null> {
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
  if (isGuest() || isGuestUserId(input.userId)) {
    throw new Error('Create an account to set up recurring payments.');
  }
  const title = input.title.trim();
  if (!title) throw new Error('Enter a title.');
  const amount = roundMoney(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid amount.');
  }
  const day = Math.round(input.day_of_month);
  if (!Number.isFinite(day) || day < 1 || day > 31) {
    throw new Error('Day of month must be 1–31.');
  }
  if (!input.account_id) {
    throw new Error('Choose an account for this rule.');
  }
  await ensureLocalHydrated(input.userId);
  const rule: RecurringRule = {
    id: newUuid(),
    user_id: input.userId,
    title,
    amount,
    category: input.category,
    account_id: input.account_id,
    type: input.type ?? 'expense',
    day_of_month: day,
    active: true,
    last_generated_month: null,
    is_subscription: input.is_subscription ?? false,
  };
  await upsertDeviceRecurring(input.userId, rule);
  await enqueuePut('recurring_rules', rule, input.userId, { isNew: true });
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
  type?: 'expense' | 'income';
  is_subscription?: boolean;
}): Promise<void> {
  if (isGuest()) throw new Error('Create an account to manage subscriptions.');
  const title = input.title.trim();
  if (!title) throw new Error('Enter a title.');
  const amount = roundMoney(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid amount.');
  }
  const day = Math.round(input.day_of_month);
  if (!Number.isFinite(day) || day < 1 || day > 31) {
    throw new Error('Day of month must be 1–31.');
  }
  if (!input.account_id) {
    throw new Error('Choose an account for this rule.');
  }
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) throw new Error('Choose an account for this rule.');
  await ensureLocalHydrated(userId);
  const existing = (await listDeviceRecurring(userId)).find((r) => r.id === input.id);
  if (!existing) throw new Error('Rule not found.');
  const next: RecurringRule = {
    ...existing,
    title,
    amount,
    category: input.category,
    day_of_month: day,
    account_id: input.account_id,
    type: input.type ?? existing.type,
    is_subscription:
      input.is_subscription !== undefined ? input.is_subscription : existing.is_subscription,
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
  await ensureLocalHydrated(userId);
  await deleteDeviceRecurring(userId, id);
  await enqueueDelete('recurring_rules', id, userId);
  void requestSync(userId);
  cacheInvalidate('recurring');
}

export async function setRecurringActive(id: string, active: boolean): Promise<void> {
  if (isGuest()) return;
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return;
  await ensureLocalHydrated(userId);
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
  await ensureLocalHydrated(userId);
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
  if (isGuest() || isGuestUserId(userId)) return { posted: 0, skipped: [] };
  if (recurringProcessing) return recurringProcessing;

  const run = (async () => {
    await ensureLocalHydrated(userId);
    const today = new Date();
    const key = monthKey(today);
    const prevDate = subMonths(startOfMonth(today), 1);
    const prevKey = monthKey(prevDate);
    const rules = await listRecurring();
    const active = rules.filter((r) => r.active);
    const todayKey = format(today, 'yyyy-MM-dd');
    let posted = 0;
    const skipped: string[] = [];

    const year = today.getFullYear();
    const month = today.getMonth() + 1;
    const prevYear = prevDate.getFullYear();
    const prevMonth = prevDate.getMonth() + 1;

    // Fetch full previous + current month (plus margin) so early/month-end subscription cycles never miss a match.
    const rangeStart = format(
      addDays(startOfMonth(prevDate), -(SUBSCRIPTION_MATCH_WINDOW_DAYS + 2)),
      'yyyy-MM-dd'
    );
    const rangeEnd = format(
      addDays(endOfMonth(today), SUBSCRIPTION_MATCH_WINDOW_DAYS + 2),
      'yyyy-MM-dd'
    );
    const nearbyExpenses = active.some((r) => r.is_subscription)
      ? await listExpensesInRange(rangeStart, rangeEnd).catch(() => [] as Expense[])
      : [];

    for (const rule of active) {
      if (!rule.account_id) continue;
      const account = await getAccount(rule.account_id);
      if (!account || account.is_archived) continue;

      if (rule.is_subscription) {
        // Check previous month's cycle first if its window ended recently in the current month (days 28-31).
        const candidateCycles = [
          { y: prevYear, m: prevMonth, cycleKey: prevKey },
          { y: year, m: month, cycleKey: key },
        ];
        for (const cycle of candidateCycles) {
          if (rule.last_generated_month && rule.last_generated_month >= cycle.cycleKey) continue;
          const window = billingWindowForMonth(cycle.y, cycle.m, rule.day_of_month);
          const matched = findMatchingSubscriptionExpense(rule, nearbyExpenses, window);
          if (matched) {
            const claimed = { ...rule, last_generated_month: cycle.cycleKey };
            await upsertDeviceRecurring(userId, claimed);
            await enqueuePut('recurring_rules', claimed, userId);
            rule.last_generated_month = cycle.cycleKey;
            continue;
          }
          // Only catch up previous month if its windowEnd landed in the current month (month-end rollover).
          if (cycle.cycleKey === prevKey && window.windowEnd < `${key}-01`) continue;
          if (todayKey < window.windowStart || todayKey <= window.windowEnd) continue;

          // Past billing window with no bank capture match -> one scheduled fallback post dated on dueDate.
          const claimed = { ...rule, last_generated_month: cycle.cycleKey };
          await upsertDeviceRecurring(userId, claimed);
          await enqueuePut('recurring_rules', claimed, userId);
          const spentAt = window.dueDate <= todayKey ? window.dueDate : todayKey;
          try {
            await createExpense(userId, {
              amount: rule.amount,
              category: rule.category,
              note: `Subscription: ${rule.title}`,
              spent_at: spentAt,
              type: rule.type,
              account_id: rule.account_id,
            });
            rule.last_generated_month = cycle.cycleKey;
            posted += 1;
          } catch (err) {
            skipped.push(
              `${rule.title}: ${err instanceof Error ? err.message : 'Could not post this month'}`
            );
            const rollback = { ...rule };
            await upsertDeviceRecurring(userId, rollback);
            await enqueuePut('recurring_rules', rollback, userId);
          }
        }
        continue;
      }

      // Standard recurring rule (non-subscription)
      if (rule.last_generated_month === key) continue;
      if (!shouldPostToday(rule.day_of_month, today)) continue;

      const dueDay = clampDayOfMonth(year, month, rule.day_of_month);
      const claimed = { ...rule, last_generated_month: key };
      await upsertDeviceRecurring(userId, claimed);
      await enqueuePut('recurring_rules', claimed, userId);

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
        const rollback = { ...rule, last_generated_month: rule.last_generated_month };
        await upsertDeviceRecurring(userId, rollback);
        await enqueuePut('recurring_rules', rollback, userId);
      }
    }
    cacheInvalidate('recurring');
    void requestSync(userId);
    return { posted, skipped };
  })().finally(() => {
    recurringProcessing = null;
  });
  recurringProcessing = run;
  return run;
}
