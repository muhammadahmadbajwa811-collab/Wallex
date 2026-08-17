import { addDays, endOfMonth, format, startOfMonth } from 'date-fns';

import { roundMoney } from '@/lib/accounts';

export type BudgetSuggestion = {
  category: string;
  spent: number;
  budget: number | null;
  leftover: number | null;
  perDay: number | null;
  leftDays: number;
  sharePct: number | null;
  severity: 'over' | 'ahead' | 'heavy';
};

function daysLeftInMonth(now: Date) {
  const days = endOfMonth(now).getDate();
  return Math.max(1, days - now.getDate() + 1);
}

/** Rank categories the user should cut back on to stay inside the monthly plan. */
export function budgetSuggestions(input: {
  monthSpend: number;
  monthBudget: number | null;
  categorySpend: Record<string, number>;
  categoryBudgets: { category: string | null; amount: number }[];
  now?: Date;
}): BudgetSuggestion[] {
  const now = input.now ?? new Date();
  const days = endOfMonth(now).getDate();
  const elapsed = Math.max(1, now.getDate());
  const pace = elapsed / days;
  const leftDays = daysLeftInMonth(now);
  const catBudgetMap = new Map<string, number>();
  for (const row of input.categoryBudgets) {
    if (row.category && row.amount > 0) catBudgetMap.set(row.category, row.amount);
  }

  const out: BudgetSuggestion[] = [];

  for (const [category, spentRaw] of Object.entries(input.categorySpend)) {
    const spent = roundMoney(spentRaw);
    if (spent <= 0) continue;
    const budget = catBudgetMap.get(category) ?? null;
    const sharePct = input.monthSpend > 0 ? Math.round((spent / input.monthSpend) * 100) : null;

    if (budget != null) {
      if (spent >= budget) {
        out.push({
          category,
          spent,
          budget,
          leftover: roundMoney(spent - budget),
          perDay: 0,
          leftDays,
          sharePct,
          severity: 'over',
        });
        continue;
      }
      const expected = budget * pace;
      if (spent > expected * 1.12) {
        const leftover = roundMoney(budget - spent);
        out.push({
          category,
          spent,
          budget,
          leftover,
          perDay: roundMoney(leftover / leftDays),
          leftDays,
          sharePct,
          severity: 'ahead',
        });
      }
      continue;
    }

    if (input.monthBudget && input.monthSpend > 0) {
      const expectedShare = input.monthBudget * pace * 0.22;
      if ((sharePct ?? 0) >= 22 && spent > expectedShare) {
        const leftover =
          input.monthBudget > spent ? roundMoney((input.monthBudget - spent) * ((sharePct ?? 0) / 100)) : 0;
        out.push({
          category,
          spent,
          budget: null,
          leftover,
          perDay: roundMoney(leftover / leftDays),
          leftDays,
          sharePct,
          severity: 'heavy',
        });
      }
    }
  }

  const rank = { over: 0, ahead: 1, heavy: 2 };
  return out
    .sort((a, b) => {
      const bySev = rank[a.severity] - rank[b.severity];
      if (bySev !== 0) return bySev;
      const aGap = a.budget != null ? a.spent / a.budget : a.spent;
      const bGap = b.budget != null ? b.spent / b.budget : b.spent;
      return bGap - aGap;
    })
    .slice(0, 3);
}

export function suggestionCopy(
  item: BudgetSuggestion,
  money: (n: number) => string
): { title: string; body: string } {
  if (item.severity === 'over') {
    return {
      title: `${item.category} left: ${money(0)}/day`,
      body: `Already over by ${money(item.leftover ?? 0)}. Pause ${item.category} so the rest of the month can stay on plan.`,
    };
  }
  if (item.severity === 'ahead') {
    return {
      title: `${item.category} left: ${money(item.perDay ?? 0)}/day`,
      body: `${money(item.leftover ?? 0)} left for ${item.leftDays} day${item.leftDays === 1 ? '' : 's'}. Stay near ${money(item.perDay ?? 0)}/day to finish on budget.`,
    };
  }
  return {
    title: `${item.category} left: ${money(item.perDay ?? 0)}/day`,
    body: `${item.category} is ${item.sharePct ?? 0}% of this month’s spending. Cutting back here helps the monthly budget most.`,
  };
}

/** Carry yesterday’s unused daily cap into today, but never past what’s left in the week. */
export function effectiveDailyCap(input: {
  baseToday: number;
  yesterdayBase: number;
  yesterdaySpend: number;
  weekSpendBeforeToday: number;
  weeklyCap: number | null;
}): { cap: number; leftover: number; cappedByWeek: boolean } {
  const leftover = roundMoney(Math.max(0, input.yesterdayBase - input.yesterdaySpend));
  let cap = roundMoney(Math.max(0, input.baseToday + leftover));
  let cappedByWeek = false;
  if (input.weeklyCap != null && input.weeklyCap > 0) {
    const weekLeft = roundMoney(Math.max(0, input.weeklyCap - input.weekSpendBeforeToday));
    if (cap > weekLeft) {
      cap = weekLeft;
      cappedByWeek = true;
    }
  }
  return { cap, leftover, cappedByWeek };
}

export function monthPaceHint(
  spent: number,
  budget: number,
  now: Date,
  money: (n: number) => string
): string | null {
  if (!(budget > 0)) return null;
  const days = endOfMonth(now).getDate();
  const elapsed = Math.max(1, now.getDate());
  const leftover = roundMoney(budget - spent);
  if (spent >= budget) {
    return `Over by ${money(spent - budget)}`;
  }
  const perDaySoFar = spent / elapsed;
  if (perDaySoFar <= 0) {
    return `${money(leftover)} left this month`;
  }
  const projected = perDaySoFar * days;
  if (projected > budget * 1.02) {
    const hitDay = Math.min(days, Math.max(elapsed, Math.ceil(budget / perDaySoFar)));
    const hitDate = addDays(startOfMonth(now), hitDay - 1);
    return `At this rate you’ll hit the month cap by ${format(hitDate, 'MMM d')}`;
  }
  const remainingDays = Math.max(1, days - elapsed + 1);
  return `On pace · ${money(leftover)} left · about ${money(roundMoney(leftover / remainingDays))}/day`;
}
