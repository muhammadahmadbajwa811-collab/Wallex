import { addDays, format, parseISO, startOfDay } from 'date-fns';

import { clampDayOfMonth } from '@/lib/calendar';
import type { Expense, RecurringRule } from '@/types/expense';

/** Days before/after expected billing day that count as the same cycle. */
export const SUBSCRIPTION_MATCH_WINDOW_DAYS = 3;

/** Relative amount slack when matching bank capture to a subscription. */
const AMOUNT_TOLERANCE_RATIO = 0.2;

export type SubscriptionCycleStatus = 'paused' | 'paid' | 'waiting' | 'upcoming' | 'missed';

export type SubscriptionBillingWindow = {
  /** Month key (yyyy-MM) for this billing cycle. */
  monthKey: string;
  dueDate: string;
  windowStart: string;
  windowEnd: string;
};

function parseYmd(ymd: string): Date {
  return startOfDay(parseISO(`${ymd}T12:00:00`));
}

function ymd(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

/** Distinctive tokens from a subscription title (e.g. Netflix, YouTube). */
export function subscriptionMatchNeedles(title: string): string[] {
  const raw = title.toLowerCase().trim();
  const tokens = raw
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !['the', 'and', 'for', 'plus', 'pro', 'premium', 'membership', 'bill'].includes(t));
  if (tokens.length === 0) {
    const compact = raw.replace(/[^a-z0-9]/g, '');
    return compact.length >= 2 ? [compact] : [];
  }
  // Prefer longest token first (Netflix over "tv").
  return [...new Set(tokens)].sort((a, b) => b.length - a.length);
}

export function expenseTextBlob(expense: Pick<Expense, 'note' | 'category' | 'counterparty_name'>): string {
  return [expense.note, expense.category, expense.counterparty_name].filter(Boolean).join(' ').toLowerCase();
}

export function textMatchesSubscription(haystack: string, title: string): boolean {
  const h = haystack.toLowerCase();
  const t = title.toLowerCase().trim();
  if (!t) return false;
  if (h.includes(t)) return true;
  const needles = subscriptionMatchNeedles(title);
  if (needles.length === 0) return false;
  // Strongest token must appear (avoids "Gym membership" needing every word).
  return needles.some((n) => h.includes(n));
}

export function amountsClose(expected: number, actual: number): boolean {
  if (!(expected > 0) || !(actual > 0)) return false;
  const slack = Math.max(expected * AMOUNT_TOLERANCE_RATIO, 1);
  return Math.abs(expected - actual) <= slack;
}

export function billingWindowForMonth(
  year: number,
  month1to12: number,
  dayOfMonth: number,
  windowDays = SUBSCRIPTION_MATCH_WINDOW_DAYS
): SubscriptionBillingWindow {
  const dueDay = clampDayOfMonth(year, month1to12, dayOfMonth);
  const mm = String(month1to12).padStart(2, '0');
  const dueDate = `${year}-${mm}-${String(dueDay).padStart(2, '0')}`;
  const due = parseYmd(dueDate);
  return {
    monthKey: `${year}-${mm}`,
    dueDate,
    windowStart: ymd(addDays(due, -windowDays)),
    windowEnd: ymd(addDays(due, windowDays)),
  };
}

export function currentBillingWindow(
  rule: Pick<RecurringRule, 'day_of_month'>,
  today = new Date()
): SubscriptionBillingWindow {
  return billingWindowForMonth(today.getFullYear(), today.getMonth() + 1, rule.day_of_month);
}

export function findMatchingSubscriptionExpense(
  rule: Pick<RecurringRule, 'title' | 'amount' | 'account_id' | 'type'>,
  expenses: Expense[],
  window: SubscriptionBillingWindow
): Expense | null {
  const wantType = rule.type ?? 'expense';
  const candidates = expenses.filter((e) => {
    if ((e.type ?? 'expense') !== wantType) return false;
    if (e.spent_at < window.windowStart || e.spent_at > window.windowEnd) return false;
    if (!textMatchesSubscription(expenseTextBlob(e), rule.title)) return false;
    if (!amountsClose(rule.amount, Number(e.amount))) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  // Prefer same account, then closest amount, then closest to due date.
  const due = parseYmd(window.dueDate).getTime();
  candidates.sort((a, b) => {
    const aAcct = rule.account_id && a.account_id === rule.account_id ? 0 : 1;
    const bAcct = rule.account_id && b.account_id === rule.account_id ? 0 : 1;
    if (aAcct !== bAcct) return aAcct - bAcct;
    const aAmt = Math.abs(Number(a.amount) - rule.amount);
    const bAmt = Math.abs(Number(b.amount) - rule.amount);
    if (aAmt !== bAmt) return aAmt - bAmt;
    return Math.abs(parseYmd(a.spent_at).getTime() - due) - Math.abs(parseYmd(b.spent_at).getTime() - due);
  });
  return candidates[0] ?? null;
}

export function findSubscriptionForExpense(
  expense: Expense,
  rules: RecurringRule[],
  today = new Date()
): { rule: RecurringRule; window: SubscriptionBillingWindow } | null {
  if ((expense.type ?? 'expense') !== 'expense' && (expense.type ?? 'expense') !== 'income') {
    return null;
  }
  const active = rules.filter((r) => r.active && r.is_subscription);
  let best: { rule: RecurringRule; window: SubscriptionBillingWindow; score: number } | null = null;

  for (const rule of active) {
    if ((rule.type ?? 'expense') !== (expense.type ?? 'expense')) continue;
    // Check this month and previous month windows (early/late drift across month edge).
    const months: Array<{ y: number; m: number }> = [
      { y: today.getFullYear(), m: today.getMonth() + 1 },
    ];
    const prev = addDays(startOfDay(today), -SUBSCRIPTION_MATCH_WINDOW_DAYS - 1);
    months.push({ y: prev.getFullYear(), m: prev.getMonth() + 1 });
    const next = addDays(startOfDay(today), SUBSCRIPTION_MATCH_WINDOW_DAYS + 1);
    months.push({ y: next.getFullYear(), m: next.getMonth() + 1 });

    const seen = new Set<string>();
    for (const { y, m } of months) {
      const window = billingWindowForMonth(y, m, rule.day_of_month);
      if (seen.has(window.monthKey)) continue;
      seen.add(window.monthKey);
      if (expense.spent_at < window.windowStart || expense.spent_at > window.windowEnd) continue;
      if (!textMatchesSubscription(expenseTextBlob(expense), rule.title)) continue;
      if (!amountsClose(rule.amount, Number(expense.amount))) continue;
      const due = parseYmd(window.dueDate).getTime();
      const score =
        Math.abs(parseYmd(expense.spent_at).getTime() - due) +
        Math.abs(Number(expense.amount) - rule.amount) * 1000 +
        (rule.account_id && expense.account_id === rule.account_id ? 0 : 50_000);
      if (!best || score < best.score) best = { rule, window, score };
    }
  }
  return best ? { rule: best.rule, window: best.window } : null;
}

export function subscriptionCycleStatus(
  rule: RecurringRule,
  expenses: Expense[],
  today = new Date()
): { status: SubscriptionCycleStatus; window: SubscriptionBillingWindow; matched: Expense | null } {
  const window = currentBillingWindow(rule, today);
  if (!rule.active) {
    return { status: 'paused', window, matched: null };
  }

  const matched =
    findMatchingSubscriptionExpense(rule, expenses, window) ??
    (rule.last_generated_month === window.monthKey
      ? expenses.find(
          (e) =>
            e.spent_at >= window.windowStart &&
            e.spent_at <= window.windowEnd &&
            textMatchesSubscription(expenseTextBlob(e), rule.title)
        ) ?? null
      : null);

  const paid =
    rule.last_generated_month === window.monthKey || matched != null;
  if (paid) {
    return { status: 'paid', window, matched };
  }

  const todayKey = ymd(today);
  if (todayKey < window.windowStart) {
    return { status: 'upcoming', window, matched: null };
  }
  if (todayKey <= window.windowEnd) {
    return { status: 'waiting', window, matched: null };
  }
  return { status: 'missed', window, matched: null };
}

export function statusLabel(status: SubscriptionCycleStatus): string {
  switch (status) {
    case 'paused':
      return 'Paused';
    case 'paid':
      return 'Paid this month';
    case 'waiting':
      return 'Waiting for bank';
    case 'upcoming':
      return 'Upcoming';
    case 'missed':
      return 'Missed';
  }
}
