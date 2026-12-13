import { addDays, format, parseISO, startOfDay } from 'date-fns';

import {
  BANK_FEE,
  GOAL_SAVINGS,
  isAccountLifecycleCategory,
  isBalanceAdjustmentCategory,
  isLoanLedgerCategory,
} from '@/constants/Categories';
import { clampDayOfMonth } from '@/lib/calendar';
import type { Expense, RecurringRule } from '@/types/expense';

/** Days before/after expected billing day that count as the same cycle. */
export const SUBSCRIPTION_MATCH_WINDOW_DAYS = 3;

/** Relative amount slack when matching bank capture to a subscription. */
const AMOUNT_TOLERANCE_RATIO = 0.2;

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'plus',
  'pro',
  'premium',
  'membership',
  'bill',
  'bills',
  'home',
  'one',
  'app',
  'card',
  'fee',
  'pay',
  'plan',
  'monthly',
  'subscription',
  'service',
  'account',
]);

export type SubscriptionCycleStatus = 'paused' | 'paid' | 'waiting' | 'upcoming' | 'missed';

export type SubscriptionBillingWindow = {
  /** Month key (yyyy-MM) for this billing cycle. */
  monthKey: string;
  dueDate: string;
  windowStart: string;
  windowEnd: string;
};

function parseYmd(ymdStr: string): Date {
  const parsed = parseISO(`${ymdStr}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return startOfDay(new Date());
  return startOfDay(parsed);
}

function ymd(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Distinctive tokens from a subscription title (e.g. Netflix, YouTube). */
export function subscriptionMatchNeedles(title: string): string[] {
  const raw = title.toLowerCase().trim();
  const tokens = raw
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  if (tokens.length === 0) {
    const compact = raw.replace(/[^a-z0-9]/g, '');
    return compact.length >= 2 && !STOPWORDS.has(compact) ? [compact] : [];
  }
  // Prefer longest token first (Netflix over "tv").
  return [...new Set(tokens)].sort((a, b) => b.length - a.length);
}

/** Match ONLY note + counterparty — never category (avoids "Bills" matching every bill). */
export function expenseTextBlob(
  expense: Pick<Expense, 'note' | 'counterparty_name' | 'counterparty_bank'>
): string {
  return [expense.note, expense.counterparty_name, expense.counterparty_bank]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function isEligibleSubscriptionExpense(expense: Expense): boolean {
  const type = expense.type ?? 'expense';
  if (type !== 'expense' && type !== 'income') return false;
  if (
    isAccountLifecycleCategory(expense.category) ||
    isBalanceAdjustmentCategory(expense.category) ||
    isLoanLedgerCategory(expense.category) ||
    expense.category === GOAL_SAVINGS ||
    expense.category === BANK_FEE ||
    Boolean(expense.loan_id)
  ) {
    return false;
  }
  return true;
}

export function textMatchesSubscription(haystack: string, title: string): boolean {
  const h = haystack.toLowerCase();
  const t = title.toLowerCase().trim();
  if (!t || !h) return false;
  if (t.length >= 4 && h.includes(t)) return true;
  if (t.length < 4 && new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(h)) return true;
  const needles = subscriptionMatchNeedles(title);
  if (needles.length === 0) return false;
  return needles.some((n) => {
    if (n.length <= 4) {
      return new RegExp(`\\b${escapeRegExp(n)}\\b`, 'i').test(h);
    }
    return h.includes(n);
  });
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
    if (!isEligibleSubscriptionExpense(e)) return false;
    if ((e.type ?? 'expense') !== wantType) return false;
    if (e.spent_at < window.windowStart || e.spent_at > window.windowEnd) return false;
    if (!textMatchesSubscription(expenseTextBlob(e), rule.title)) return false;
    if (!amountsClose(rule.amount, Number(e.amount))) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  const due = parseYmd(window.dueDate).getTime();
  candidates.sort((a, b) => {
    const aAcct = rule.account_id && a.account_id === rule.account_id ? 0 : 1;
    const bAcct = rule.account_id && b.account_id === rule.account_id ? 0 : 1;
    if (aAcct !== bAcct) return aAcct - bAcct;
    const aAmt = Math.abs(Number(a.amount) - rule.amount);
    const bAmt = Math.abs(Number(b.amount) - rule.amount);
    if (aAmt !== bAmt) return aAmt - bAmt;
    return (
      Math.abs(parseYmd(a.spent_at).getTime() - due) -
      Math.abs(parseYmd(b.spent_at).getTime() - due)
    );
  });
  return candidates[0] ?? null;
}

export function findSubscriptionForExpense(
  expense: Expense,
  rules: RecurringRule[]
): { rule: RecurringRule; window: SubscriptionBillingWindow } | null {
  if (!isEligibleSubscriptionExpense(expense)) return null;
  const active = rules.filter((r) => r.active && r.is_subscription);
  let best: { rule: RecurringRule; window: SubscriptionBillingWindow; score: number } | null = null;

  // Derive candidate billing months from expense.spent_at (works accurately even for backdated rows).
  const anchor = parseYmd(expense.spent_at);
  const prev = addDays(anchor, -(SUBSCRIPTION_MATCH_WINDOW_DAYS + 1));
  const next = addDays(anchor, SUBSCRIPTION_MATCH_WINDOW_DAYS + 1);
  const months: Array<{ y: number; m: number }> = [
    { y: anchor.getFullYear(), m: anchor.getMonth() + 1 },
    { y: prev.getFullYear(), m: prev.getMonth() + 1 },
    { y: next.getFullYear(), m: next.getMonth() + 1 },
  ];

  for (const rule of active) {
    if ((rule.type ?? 'expense') !== (expense.type ?? 'expense')) continue;
    const seen = new Set<string>();
    for (const { y, m } of months) {
      const window = billingWindowForMonth(y, m, rule.day_of_month);
      if (seen.has(window.monthKey)) continue;
      seen.add(window.monthKey);
      if (expense.spent_at < window.windowStart || expense.spent_at > window.windowEnd) continue;
      if (!textMatchesSubscription(expenseTextBlob(expense), rule.title)) continue;
      if (!amountsClose(rule.amount, Number(expense.amount))) continue;

      const dayDiff = Math.abs(anchor.getTime() - parseYmd(window.dueDate).getTime()) / 86_400_000;
      const relAmtDiff =
        rule.amount > 0 ? Math.abs(Number(expense.amount) - rule.amount) / rule.amount : 0;
      const accountPenalty = rule.account_id && expense.account_id === rule.account_id ? 0 : 2;
      const score = accountPenalty * 100 + dayDiff * 10 + relAmtDiff * 50;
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

  const wantType = rule.type ?? 'expense';
  const matched =
    findMatchingSubscriptionExpense(rule, expenses, window) ??
    (rule.last_generated_month === window.monthKey
      ? expenses.find(
          (e) =>
            isEligibleSubscriptionExpense(e) &&
            (e.type ?? 'expense') === wantType &&
            e.spent_at >= window.windowStart &&
            e.spent_at <= window.windowEnd &&
            textMatchesSubscription(expenseTextBlob(e), rule.title)
        ) ?? null
      : null);

  const paid = rule.last_generated_month === window.monthKey || matched != null;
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
