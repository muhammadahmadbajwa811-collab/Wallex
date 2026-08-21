import FontAwesome from '@expo/vector-icons/FontAwesome';
import {
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  format,
  isSameDay,
  isSameMonth,
  isSameWeek,
  startOfDay,
  startOfMonth,
} from 'date-fns';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  Dimensions,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BarChart, LineChart, PieChart } from 'react-native-gifted-charts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatMonthLabel } from '@/components/AuthGate';
import { CalendarField } from '@/components/CalendarField';
import { formatTimeDisplay } from '@/components/TimeField';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { BANK_FEE, getCategoryColor, getCategoryIcon, isFixedBudgetCategory, isLoanLedgerCategory } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { listAccounts, savingsFlagMap } from '@/lib/accounts';
import { getDailyBudgetForDate, getMonthlyBudget, getStandingBudget, listCategoryBudgets, splitMonthlyAmount } from '@/lib/budgets';
import {
  displayedTxAmount,
  feeAmountOf,
  formatTransactionDescription,
  groupByCategory,
  groupIncomeByCategory,
  incomeTotalOf,
  listExpensesInRange,
  matchesSpendAccount,
  onlyExpenses,
  onlyIncome,
  peekCachedExpensesInRange,
  spendTotalOf,
  transactionScreen,
} from '@/lib/expenses';
import { ensureProfile, friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import {
  clampStatsCursor,
  isFutureStatsPeriod,
  shiftCustomRange,
  shiftStatsCursor,
  statsPeriodBounds,
  statsRangeKey,
  type StatsPeriod,
} from '@/lib/statsRange';
import { useWeekStart } from '@/lib/weekStart';
import type { Budget, Expense } from '@/types/expense';

type TabType = 'expenses' | 'income' | 'both';
type ChartPoint = {
  label: string;
  value: number;
  frontColor?: string;
  meta?: string;
  isToday?: boolean;
  spacing?: number;
};

function hourFromExpense(item: Expense): number {
  const raw = item.spent_time?.slice(0, 5);
  if (raw && /^\d{1,2}:\d{2}$/.test(raw)) {
    return Math.min(23, Math.max(0, Number(raw.split(':')[0])));
  }
  const created = item.created_at ? new Date(item.created_at) : null;
  if (created && !Number.isNaN(created.getTime())) return created.getHours();
  return 12;
}

function formatHourLabel(hour: number): string {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  return format(date, 'ha').toLowerCase();
}

function compactAxis(raw: string) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}m`;
  if (abs >= 10_000) return `${Math.round(n / 1000)}k`;
  if (abs >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

function categoryContribution(item: Expense, category: string, tab: TabType): number {
  if (tab === 'income') {
    return item.category === category ? incomeTotalOf(item) : 0;
  }
  if (category === BANK_FEE) {
    if (item.category === BANK_FEE && (item.type ?? 'expense') === 'expense') {
      return spendTotalOf(item);
    }
    if (item.category !== BANK_FEE && (item.type === 'expense' || item.type === 'transfer')) {
      return feeAmountOf(item);
    }
    return 0;
  }
  if (
    (item.type === 'loan' || isLoanLedgerCategory(item.category)) &&
    item.category === category
  ) {
    return spendTotalOf(item);
  }
  if ((item.type ?? 'expense') === 'expense' && item.category === category) {
    return Number(item.amount) || 0;
  }
  return 0;
}

function rowImpact(item: Expense, tab: TabType, category: string | null): number {
  if (category) return categoryContribution(item, category, tab === 'both' ? 'expenses' : tab);
  if (tab === 'income') return incomeTotalOf(item);
  if (tab === 'both') return spendTotalOf(item) + incomeTotalOf(item);
  return spendTotalOf(item);
}

function contributesToTab(item: Expense, tab: TabType, category: string | null): boolean {
  return rowImpact(item, tab, category) > 0;
}

function sortByTimeDesc(rows: Expense[]) {
  return [...rows].sort((a, b) => {
    if (a.spent_at !== b.spent_at) return b.spent_at.localeCompare(a.spent_at);
    const ta = a.spent_time?.slice(0, 5) || '00:00';
    const tb = b.spent_time?.slice(0, 5) || '00:00';
    if (ta === tb) return b.created_at.localeCompare(a.created_at);
    return tb.localeCompare(ta);
  });
}

function previousLabel(period: StatsPeriod) {
  if (period === 'daily') return 'yesterday';
  if (period === 'weekly') return 'last week';
  if (period === 'custom') return 'previous period';
  return 'last month';
}

function bucketByHour(rows: Expense[], tab: TabType, category: string | null, color: string): ChartPoint[] {
  const totals = new Array(24).fill(0) as number[];
  for (const item of rows) {
    totals[hourFromExpense(item)] +=
      tab === 'both' ? spendTotalOf(item) : rowImpact(item, tab, category);
  }
  let first = totals.findIndex((v) => v > 0);
  let last = totals.reduce((acc, v, i) => (v > 0 ? i : acc), -1);
  if (first < 0) {
    first = 8;
    last = 20;
  } else {
    first = Math.max(0, first - 1);
    last = Math.min(23, last + 1);
    if (last - first < 5) last = Math.min(23, first + 5);
  }
  const points: ChartPoint[] = [];
  for (let h = first; h <= last; h += 1) {
    points.push({
      label: h % 2 === 0 ? formatHourLabel(h) : '',
      value: totals[h],
      frontColor: color,
      meta: formatHourLabel(h),
    });
  }
  return points;
}

function bucketByDay(
  rows: Expense[],
  days: Date[],
  tab: TabType,
  category: string | null,
  color: string,
  today: Date,
  labelFn: (day: Date, last: Date) => string
): ChartPoint[] {
  const totals = new Map<string, number>();
  for (const item of rows) {
    const add = tab === 'both' ? spendTotalOf(item) : rowImpact(item, tab, category);
    totals.set(item.spent_at, (totals.get(item.spent_at) ?? 0) + add);
  }
  const last = days[days.length - 1];
  return days.map((day) => {
    const key = format(day, 'yyyy-MM-dd');
    const isToday = isSameDay(day, today);
    return {
      label: labelFn(day, last),
      value: totals.get(key) ?? 0,
      frontColor: isToday ? color : color + '99',
      meta: format(day, 'MMM d'),
      isToday,
    };
  });
}

function dualByHour(rows: Expense[], category: string | null) {
  const spend = new Array(24).fill(0) as number[];
  const income = new Array(24).fill(0) as number[];
  for (const item of rows) {
    const h = hourFromExpense(item);
    spend[h] += category ? categoryContribution(item, category, 'expenses') : spendTotalOf(item);
    income[h] += category ? categoryContribution(item, category, 'income') : incomeTotalOf(item);
  }
  let first = spend.findIndex((v, i) => v > 0 || income[i] > 0);
  let last = 0;
  for (let i = 0; i < 24; i += 1) if (spend[i] > 0 || income[i] > 0) last = i;
  if (first < 0) {
    first = 8;
    last = 20;
  } else {
    first = Math.max(0, first - 1);
    last = Math.min(23, last + 1);
  }
  const out = [];
  for (let h = first; h <= last; h += 1) {
    out.push({
      label: h % 2 === 0 ? formatHourLabel(h) : '',
      spend: spend[h],
      income: income[h],
      meta: formatHourLabel(h),
    });
  }
  return out;
}

function dualByDay(rows: Expense[], days: Date[], category: string | null) {
  const spend = new Map<string, number>();
  const income = new Map<string, number>();
  for (const item of rows) {
    const s = category ? categoryContribution(item, category, 'expenses') : spendTotalOf(item);
    const i = category ? categoryContribution(item, category, 'income') : incomeTotalOf(item);
    spend.set(item.spent_at, (spend.get(item.spent_at) ?? 0) + s);
    income.set(item.spent_at, (income.get(item.spent_at) ?? 0) + i);
  }
  return days.map((day) => {
    const key = format(day, 'yyyy-MM-dd');
    return {
      label: format(day, days.length > 14 ? (day.getDate() % 5 === 1 || day.getDate() === 1 ? String(day.getDate()) : '') : 'EEE'),
      spend: spend.get(key) ?? 0,
      income: income.get(key) ?? 0,
      meta: format(day, 'MMM d'),
      isToday: isSameDay(day, startOfDay(new Date())),
    };
  });
}

function groupedBars(
  points: { label: string; spend: number; income: number; meta: string; isToday?: boolean }[],
  spendColor: string,
  incomeColor: string
): ChartPoint[] {
  return points.flatMap((p, i) => [
    {
      value: p.spend,
      label: p.label,
      spacing: 2,
      frontColor: p.isToday ? spendColor : spendColor + 'CC',
      meta: `${p.meta} · Out`,
    },
    {
      value: p.income,
      label: '',
      spacing: i === points.length - 1 ? 16 : 14,
      frontColor: p.isToday ? incomeColor : incomeColor + 'CC',
      meta: `${p.meta} · In`,
    },
  ]);
}

export default function SummaryScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { formatMoney, currency } = useCurrency();
  const { weekStartsOn, weekOptions } = useWeekStart();
  const today = startOfDay(new Date());
  const todayStr = format(today, 'yyyy-MM-dd');

  const [period, setPeriod] = useState<StatsPeriod>('daily');
  const [tab, setTab] = useState<TabType>('expenses');
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [customStart, setCustomStart] = useState(() => format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [customEnd, setCustomEnd] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [accountId, setAccountId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const wantedKey = statsRangeKey(period, cursor, weekStartsOn, customStart, customEnd);
  const [startDate, endDate] = wantedKey.split('|');
  const cachedRange = peekCachedExpensesInRange(startDate, endDate);
  const cachedAccounts = cacheGet<{ id: string; name: string }[]>('accounts:false');
  const [expenses, setExpenses] = useState<Expense[]>(cachedRange ?? []);
  const [dataRange, setDataRange] = useState<string | null>(cachedRange ? wantedKey : null);
  const [compareRows, setCompareRows] = useState<Expense[]>([]);
  const [compareForKey, setCompareForKey] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>(cachedAccounts ?? []);
  const [accountNames, setAccountNames] = useState<Record<string, string>>(() =>
    cachedAccounts ? Object.fromEntries(cachedAccounts.map((a) => [a.id, a.name])) : {}
  );
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [monthBudget, setMonthBudget] = useState<Budget | null>(null);
  const [dailyBudget, setDailyBudget] = useState<Budget | null>(null);
  const [weeklyBudget, setWeeklyBudget] = useState<Budget | null>(null);
  const [catBudgets, setCatBudgets] = useState<Budget[]>([]);
  const [loading, setLoading] = useState(cachedRange === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [focusLabel, setFocusLabel] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setError(null);
      setCompareRows([]);
      setCompareForKey(null);
      const bounds = statsPeriodBounds(period, cursor, weekStartsOn, customStart, customEnd);
      const start = format(bounds.start, 'yyyy-MM-dd');
      const end = format(bounds.end, 'yyyy-MM-dd');
      const key = `${start}|${end}`;
      let prevStart: string;
      let prevEnd: string;
      if (period === 'custom') {
        const prev = shiftCustomRange(bounds.start, bounds.end, -1, bounds.end);
        prevStart = format(prev.start, 'yyyy-MM-dd');
        prevEnd = format(prev.end, 'yyyy-MM-dd');
      } else {
        const prevBounds = statsPeriodBounds(
          period,
          shiftStatsCursor(period, cursor, -1),
          weekStartsOn
        );
        prevStart = format(prevBounds.start, 'yyyy-MM-dd');
        prevEnd = format(prevBounds.end, 'yyyy-MM-dd');
      }

      const cachedRows = peekCachedExpensesInRange(start, end);
      if (cachedRows) {
        setExpenses(cachedRows);
        setDataRange(key);
      }
      const cachedAccts = cacheGet<{ id: string; name: string }[]>('accounts:false');
      if (cachedAccts) {
        setAccounts(cachedAccts);
        setAccountNames(Object.fromEntries(cachedAccts.map((a) => [a.id, a.name])));
      }

      const monthKey = format(bounds.start, 'yyyy-MM');
      const [data, previous, accountList, budget, categoryBudgets, dayBudget, weekBudget] = await Promise.all([
        listExpensesInRange(start, end),
        listExpensesInRange(prevStart, prevEnd).catch(() => [] as Expense[]),
        listAccounts().catch(() => []),
        user ? getMonthlyBudget(user.id, monthKey).catch(() => null) : Promise.resolve(null),
        user ? listCategoryBudgets(user.id, monthKey).catch(() => [] as Budget[]) : Promise.resolve([] as Budget[]),
        user ? getDailyBudgetForDate(user.id, bounds.start).catch(() => null) : Promise.resolve(null),
        user ? getStandingBudget(user.id, 'weekly').catch(() => null) : Promise.resolve(null),
      ]);
      setExpenses(data);
      setDataRange(key);
      setCompareRows(previous);
      setCompareForKey(key);
      setAccounts(accountList.map((a) => ({ id: a.id, name: a.name })));
      setAccountNames(Object.fromEntries(accountList.map((a) => [a.id, a.name])));
      setSavingsIds(savingsFlagMap(accountList));
      setMonthBudget(budget);
      setDailyBudget(dayBudget);
      setWeeklyBudget(weekBudget);
      setCatBudgets(categoryBudgets);
      setFocusLabel(null);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user, period, cursor, weekStartsOn, customStart, customEnd]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const bounds = useMemo(
    () => statsPeriodBounds(period, cursor, weekStartsOn, customStart, customEnd),
    [period, cursor, weekStartsOn, customStart, customEnd]
  );

  const viewExpenses = useMemo(() => {
    const rows = dataRange === wantedKey ? expenses : cachedRange ?? [];
    return rows.filter((item) => matchesSpendAccount(item, accountId));
  }, [dataRange, wantedKey, expenses, cachedRange, accountId]);

  const compareScoped = useMemo(
    () => compareRows.filter((item) => matchesSpendAccount(item, accountId)),
    [compareRows, accountId]
  );

  const filteredRows = useMemo(
    () => viewExpenses.filter((item) => contributesToTab(item, tab, categoryFilter)),
    [viewExpenses, tab, categoryFilter]
  );

  const spendTotal = useMemo(() => {
    if (categoryFilter) {
      return viewExpenses.reduce(
        (sum, item) => sum + categoryContribution(item, categoryFilter, 'expenses'),
        0
      );
    }
    return viewExpenses.reduce((sum, item) => sum + spendTotalOf(item), 0);
  }, [viewExpenses, categoryFilter]);

  const incomeTotal = useMemo(() => {
    if (categoryFilter && tab === 'income') {
      return viewExpenses.reduce(
        (sum, item) => sum + categoryContribution(item, categoryFilter, 'income'),
        0
      );
    }
    if (categoryFilter) return 0;
    return viewExpenses.reduce((sum, item) => sum + incomeTotalOf(item), 0);
  }, [viewExpenses, categoryFilter, tab]);

  const netTotal = incomeTotal - spendTotal;
  const periodTotal = tab === 'income' ? incomeTotal : tab === 'both' ? netTotal : spendTotal;

  const incomeBreakdown = useMemo(() => groupIncomeByCategory(viewExpenses), [viewExpenses]);
  const spendBreakdown = useMemo(() => groupByCategory(viewExpenses), [viewExpenses]);
  const shownBreakdown = tab === 'income' ? incomeBreakdown : spendBreakdown;
  const breakdownTotal = shownBreakdown.reduce((sum, item) => sum + item.total, 0);
  const pieSlices = useMemo(() => {
    const top = shownBreakdown.slice(0, 5);
    const restTotal = shownBreakdown.slice(5).reduce((sum, item) => sum + item.total, 0);
    const slices = top.map((item) => ({
      value: item.total,
      color: tab === 'income' ? colors.success : getCategoryColor(item.category),
      category: item.category,
    }));
    if (restTotal > 0) {
      slices.push({ value: restTotal, color: colors.textMuted, category: 'Other' });
    }
    return slices;
  }, [shownBreakdown, tab, colors.success, colors.textMuted]);

  const compareTotal = useMemo(() => {
    const spend = compareScoped.reduce((sum, item) => {
      if (categoryFilter) return sum + categoryContribution(item, categoryFilter, 'expenses');
      return sum + spendTotalOf(item);
    }, 0);
    const income = compareScoped.reduce((sum, item) => {
      if (categoryFilter && tab === 'income') {
        return sum + categoryContribution(item, categoryFilter, 'income');
      }
      if (categoryFilter) return sum;
      return sum + incomeTotalOf(item);
    }, 0);
    if (tab === 'income') return income;
    if (tab === 'both') return income - spend;
    return spend;
  }, [compareScoped, categoryFilter, tab]);

  const periodSubtitle = useMemo(() => {
    if (period === 'daily') {
      const label = format(cursor, 'EEEE, MMM d');
      return isSameDay(cursor, today) ? `${label} · Today` : label;
    }
    if (period === 'weekly') {
      const range = `${format(bounds.start, 'MMM d')} – ${format(bounds.end, 'MMM d')}`;
      return isSameWeek(cursor, today, weekOptions) ? `${range} · This week` : range;
    }
    if (period === 'custom') {
      return `${format(bounds.start, 'MMM d')} – ${format(bounds.end, 'MMM d, yyyy')}`;
    }
    const label = formatMonthLabel(cursor);
    return isSameMonth(cursor, today) ? `${label} · This month` : label;
  }, [period, cursor, today, bounds, weekOptions]);

  const navLabel = useMemo(() => {
    if (period === 'daily') return format(cursor, 'EEE, MMM d');
    if (period === 'weekly' || period === 'custom') {
      return `${format(bounds.start, 'MMM d')} – ${format(bounds.end, 'MMM d')}`;
    }
    return formatMonthLabel(cursor);
  }, [period, cursor, bounds]);

  const canGoForward =
    period === 'custom'
      ? customEnd < todayStr
      : !isFutureStatsPeriod(period, shiftStatsCursor(period, cursor, 1), weekStartsOn, today);

  const dayList = useMemo(
    () => eachDayOfInterval({ start: bounds.start, end: bounds.end }),
    [bounds]
  );
  const rangeDays = dayList.length;
  const useHourChart = period === 'daily' || (period === 'custom' && rangeDays === 1);
  const useLineChart = period === 'monthly' || (period === 'custom' && rangeDays > 14);

  const chartPoints = useMemo(() => {
    const seriesColor = tab === 'income' ? colors.success : colors.primary;
    if (tab === 'both') {
      const dual = useHourChart
        ? dualByHour(filteredRows, categoryFilter)
        : dualByDay(filteredRows, dayList, categoryFilter);
      return groupedBars(dual, colors.primary, colors.success);
    }
    if (useHourChart) return bucketByHour(filteredRows, tab, categoryFilter, seriesColor);
    if (period === 'weekly') {
      return bucketByDay(filteredRows, dayList, tab, categoryFilter, seriesColor, today, (day) =>
        format(day, 'EEE')
      );
    }
    return bucketByDay(
      filteredRows,
      dayList,
      tab,
      categoryFilter,
      seriesColor,
      today,
      (day, last) => {
        const d = day.getDate();
        const show = d === 1 || d % 5 === 0 || d === last.getDate();
        return show ? String(d) : '';
      }
    );
  }, [
    filteredRows,
    tab,
    categoryFilter,
    colors.primary,
    colors.success,
    useHourChart,
    dayList,
    period,
    today,
  ]);

  const lineSpend = useMemo(() => {
    if (tab !== 'both' || !useLineChart) return [];
    return bucketByDay(filteredRows, dayList, 'expenses', categoryFilter, colors.primary, today, (day, last) => {
      const d = day.getDate();
      return d === 1 || d % 5 === 0 || d === last.getDate() ? String(d) : '';
    });
  }, [tab, useLineChart, filteredRows, dayList, categoryFilter, colors.primary, today]);

  const lineIncome = useMemo(() => {
    if (tab !== 'both' || !useLineChart) return [];
    return bucketByDay(filteredRows, dayList, 'income', categoryFilter, colors.success, today, (day, last) => {
      const d = day.getDate();
      return d === 1 || d % 5 === 0 || d === last.getDate() ? String(d) : '';
    });
  }, [tab, useLineChart, filteredRows, dayList, categoryFilter, colors.success, today]);

  const insights = useMemo(() => {
    const top = (tab === 'income' ? incomeBreakdown : spendBreakdown)[0];
    const biggest = filteredRows.reduce<Expense | null>((best, row) => {
      const impact =
        tab === 'both' ? Math.max(spendTotalOf(row), incomeTotalOf(row)) : rowImpact(row, tab, categoryFilter);
      const bestImpact = best
        ? tab === 'both'
          ? Math.max(spendTotalOf(best), incomeTotalOf(best))
          : rowImpact(best, tab, categoryFilter)
        : 0;
      return impact > bestImpact ? row : best;
    }, null);

    let averageLabel = 'Average';
    let averageValue = 0;
    if (useHourChart) {
      averageLabel = 'Per hour';
      const activeHours = chartPoints.filter((p) => p.value > 0).length || 1;
      averageValue = Math.abs(periodTotal) / activeHours;
    } else if (period === 'weekly') {
      averageLabel = 'Per day';
      const elapsed = isSameWeek(cursor, today, weekOptions)
        ? Math.max(1, Math.min(7, differenceInCalendarDays(today, bounds.start) + 1))
        : 7;
      averageValue = Math.abs(periodTotal) / elapsed;
    } else if (period === 'monthly') {
      averageLabel = 'Per day';
      const daysInMonth = endOfMonth(cursor).getDate();
      const elapsed = isSameMonth(cursor, today) ? Math.max(1, today.getDate()) : daysInMonth;
      averageValue = Math.abs(periodTotal) / elapsed;
    } else {
      averageLabel = 'Per day';
      averageValue = Math.abs(periodTotal) / Math.max(rangeDays, 1);
    }

    return {
      topCategory: top?.category ?? '—',
      topAmount: top?.total ?? 0,
      averageLabel,
      averageValue,
      biggestAmount: biggest
        ? tab === 'both'
          ? Math.max(spendTotalOf(biggest), incomeTotalOf(biggest))
          : rowImpact(biggest, tab, categoryFilter)
        : 0,
      biggestLabel: biggest
        ? formatTransactionDescription(biggest, accountNames, savingsIds)
        : '—',
    };
  }, [
    incomeBreakdown,
    spendBreakdown,
    filteredRows,
    tab,
    categoryFilter,
    useHourChart,
    chartPoints,
    periodTotal,
    period,
    cursor,
    today,
    weekOptions,
    bounds.start,
    rangeDays,
    accountNames,
    savingsIds,
  ]);

  const timeline = useMemo(() => {
    const show =
      useHourChart || Boolean(categoryFilter) || period === 'weekly' || period === 'custom';
    if (!show && period === 'monthly' && !categoryFilter) return [];
    const rows =
      tab === 'income'
        ? onlyIncome(viewExpenses)
        : tab === 'both'
          ? [
              ...onlyIncome(viewExpenses),
              ...onlyExpenses(viewExpenses),
              ...viewExpenses.filter((item) => item.type === 'transfer' && feeAmountOf(item) > 0),
            ]
          : [
              ...onlyExpenses(viewExpenses),
              ...viewExpenses.filter((item) => item.type === 'transfer' && feeAmountOf(item) > 0),
            ];
    const scoped = categoryFilter
      ? rows.filter((item) => categoryContribution(item, categoryFilter, tab === 'both' ? 'expenses' : tab) > 0)
      : rows;
    const sorted = sortByTimeDesc(scoped);
    if (period === 'monthly' && !categoryFilter) return [];
    return period === 'weekly' && !categoryFilter ? sorted.slice(0, 12) : sorted;
  }, [useHourChart, categoryFilter, period, tab, viewExpenses]);

  const compareHint = useMemo(() => {
    if (compareForKey !== wantedKey) return null;
    const noun = tab === 'both' ? 'activity' : tab;
    if (compareRows.length === 0 && compareTotal === 0 && periodTotal === 0) return null;
    if (compareTotal === 0 && periodTotal === 0) return `No ${noun} ${previousLabel(period)}`;
    if (compareTotal === 0) return `No ${noun} ${previousLabel(period)} to compare`;
    const pct = ((periodTotal - compareTotal) / Math.abs(compareTotal)) * 100;
    const sign = pct > 0 ? '+' : '';
    return `${sign}${pct.toFixed(0)}% vs ${previousLabel(period)}`;
  }, [compareForKey, wantedKey, compareRows.length, compareTotal, periodTotal, period, tab]);

  const compareUp = periodTotal > compareTotal;
  const compareGood = tab === 'income' || tab === 'both' ? compareUp : !compareUp && compareTotal > 0;

  const chartWidth = Dimensions.get('window').width - 56;
  const hasData = filteredRows.length > 0;
  const chartColor = tab === 'income' ? colors.success : colors.primary;
  const chartMax = Math.max(...chartPoints.map((p) => p.value), 0) * 1.15 || 100;
  const lineMax =
    Math.max(...lineSpend.map((p) => p.value), ...lineIncome.map((p) => p.value), 0) * 1.15 || 100;

  const periodBudget =
    period === 'daily' ? dailyBudget : period === 'weekly' ? weeklyBudget : monthBudget;
  const categoryMonthAmount = categoryFilter
    ? catBudgets.find((b) => b.category === categoryFilter)?.amount ?? null
    : null;
  const categoryPeriodAmount = (() => {
    if (categoryMonthAmount == null) return null;
    if (categoryFilter && isFixedBudgetCategory(categoryFilter) && period !== 'monthly') return null;
    if (period === 'daily') return splitMonthlyAmount(categoryMonthAmount, 'daily');
    if (period === 'weekly') return splitMonthlyAmount(categoryMonthAmount, 'weekly');
    return categoryMonthAmount;
  })();
  const budgetAmount = categoryFilter ? categoryPeriodAmount : periodBudget?.amount ?? null;
  const budgetSpent = categoryFilter
    ? spendBreakdown.find((b) => b.category === categoryFilter)?.total ?? 0
    : spendTotal;
  const budgetPeriodOk = period === 'daily' || period === 'weekly' || period === 'monthly';
  const showBudget = budgetPeriodOk && tab !== 'income' && budgetAmount != null && budgetAmount > 0;
  const budgetPct = showBudget && budgetAmount ? Math.min(budgetSpent / budgetAmount, 1) : 0;
  const budgetOver = Boolean(showBudget && budgetAmount && budgetSpent > budgetAmount);
  const budgetTitle = categoryFilter
    ? `${categoryFilter} budget`
    : period === 'daily'
      ? 'Day budget'
      : period === 'weekly'
        ? 'Week budget'
        : 'Month budget';

  async function onExport() {
    setExporting(true);
    try {
      const [profile, accountList] = await Promise.all([
        user ? ensureProfile(user.id).catch(() => null) : Promise.resolve(null),
        listAccounts().catch(() => []),
      ]);
      const names = Object.fromEntries(accountList.map((a) => [a.id, a.name]));
      const holder =
        profile?.display_name?.trim() ||
        user?.email?.split('@')[0] ||
        'Account holder';
      const { exportStatsStatementPdf } = await import('@/lib/statementPdf');
      const filename = `Expense-Tracker-Statement-${format(bounds.start, 'd-MMM')}-to-${format(bounds.end, 'd-MMM-yyyy')}.pdf`;
      await exportStatsStatementPdf(
        categoryFilter
          ? viewExpenses.filter((item) => contributesToTab(item, tab, categoryFilter))
          : viewExpenses,
        {
          accountHolder: holder,
          email: user?.email,
          periodLabel: [
            periodSubtitle,
            accountId ? accountNames[accountId] : null,
            categoryFilter,
          ]
            .filter(Boolean)
            .join(' · '),
          currencyCode: currency,
          filename,
        },
        names
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }

  function goPrev() {
    setFocusLabel(null);
    if (period === 'custom') {
      const next = shiftCustomRange(bounds.start, bounds.end, -1, today);
      setCustomStart(format(next.start, 'yyyy-MM-dd'));
      setCustomEnd(format(next.end, 'yyyy-MM-dd'));
      return;
    }
    setCursor((current) => shiftStatsCursor(period, current, -1));
  }

  function goNext() {
    if (!canGoForward) return;
    setFocusLabel(null);
    if (period === 'custom') {
      const next = shiftCustomRange(bounds.start, bounds.end, 1, today);
      setCustomStart(format(next.start, 'yyyy-MM-dd'));
      setCustomEnd(format(next.end, 'yyyy-MM-dd'));
      return;
    }
    setCursor((current) => clampStatsCursor(period, shiftStatsCursor(period, current, 1), weekStartsOn, today));
  }

  const periodOptions: { key: StatsPeriod; label: string }[] = [
    { key: 'daily', label: 'Day' },
    { key: 'weekly', label: 'Week' },
    { key: 'monthly', label: 'Month' },
    { key: 'custom', label: 'Range' },
  ];

  if (loading) {
    return <LoadingView />;
  }

  const chartTitle =
    useHourChart ? 'By hour' : period === 'weekly' ? 'By day' : period === 'monthly' ? formatMonthLabel(cursor) : 'Trend';

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={colors.primary}
          />
        }>
        <LinearGradient
          colors={[colors.gradientFrom, colors.gradientTo]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.hero, { paddingTop: Math.max(insets.top, 12) + 12 }]}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroTitle}>Statistics</Text>
              <Text style={styles.heroSub}>{periodSubtitle}</Text>
            </View>
            {!isGuest ? (
            <Pressable
              onPress={onExport}
              disabled={exporting}
              style={styles.exportBtn}
              accessibilityLabel="Download PDF statement">
              <FontAwesome name={exporting ? 'spinner' : 'file-pdf-o'} size={16} color="#fff" />
            </Pressable>
            ) : null}
          </View>

          <Text style={styles.totalLabel}>
            {categoryFilter ? categoryFilter : tab === 'income' ? 'Total income' : tab === 'both' ? 'Net' : 'Total spending'}
          </Text>
          <Text style={styles.totalValue}>
            {tab === 'both' && periodTotal < 0 ? '−' : ''}
            {formatMoney(Math.abs(periodTotal))}
          </Text>
          {compareHint ? (
            <Text
              style={[
                styles.compareText,
                { color: compareGood ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.8)' },
              ]}>
              {compareHint}
            </Text>
          ) : null}
          <View style={styles.heroMix}>
            <Text style={styles.heroMixText}>In {formatMoney(incomeTotal)}</Text>
            <Text style={styles.heroMixDot}>·</Text>
            <Text style={styles.heroMixText}>Out {formatMoney(spendTotal)}</Text>
            <Text style={styles.heroMixDot}>·</Text>
            <Text style={styles.heroMixText}>
              Net {netTotal >= 0 ? '+' : '−'}
              {formatMoney(Math.abs(netTotal))}
            </Text>
          </View>
        </LinearGradient>

        <View style={styles.controls}>
          <View style={styles.periodRow}>
            {periodOptions.map((opt) => {
              const active = period === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => {
                    setPeriod(opt.key);
                    if (opt.key !== 'custom') {
                      setCursor((current) => clampStatsCursor(opt.key, current, weekStartsOn));
                    }
                    setFocusLabel(null);
                  }}
                  style={[
                    styles.periodPill,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.periodText,
                      { color: active ? '#fff' : colors.text },
                      active && styles.periodTextActive,
                    ]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {period === 'custom' ? (
            <View style={styles.customRow}>
              <View style={{ flex: 1 }}>
                <CalendarField
                  compact
                  label="From"
                  value={customStart}
                  maxDate={customEnd < todayStr ? customEnd : todayStr}
                  onChange={(value) => {
                    setCustomStart(value > customEnd ? customEnd : value);
                    setFocusLabel(null);
                  }}
                />
              </View>
              <View style={{ flex: 1 }}>
                <CalendarField
                  compact
                  label="To"
                  value={customEnd}
                  minDate={customStart}
                  maxDate={todayStr}
                  onChange={(value) => {
                    setCustomEnd(value < customStart ? customStart : value);
                    setFocusLabel(null);
                  }}
                />
              </View>
            </View>
          ) : null}

          <View style={[styles.monthRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Pressable
              onPress={goPrev}
              style={[styles.monthBtn, { backgroundColor: colors.backgroundAlt }]}>
              <FontAwesome name="chevron-left" size={12} color={colors.text} />
            </Pressable>
            <Text style={[styles.monthLabel, { color: colors.text }]}>{navLabel}</Text>
            <Pressable
              disabled={!canGoForward}
              onPress={goNext}
              style={[
                styles.monthBtn,
                { backgroundColor: colors.backgroundAlt, opacity: canGoForward ? 1 : 0.35 },
              ]}>
              <FontAwesome name="chevron-right" size={12} color={colors.text} />
            </Pressable>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.accountRow}>
            <Pressable
              onPress={() => setAccountId(null)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: !accountId ? colors.primarySoft : colors.card,
                  borderColor: !accountId ? colors.primary : colors.border,
                },
              ]}>
              <Text style={{ color: !accountId ? colors.primary : colors.textMuted, fontWeight: '700', fontSize: 12 }}>
                All accounts
              </Text>
            </Pressable>
            {accounts.map((account) => {
              const active = accountId === account.id;
              return (
                <Pressable
                  key={account.id}
                  onPress={() => setAccountId(active ? null : account.id)}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: active ? colors.primarySoft : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text
                    style={{ color: active ? colors.primary : colors.textMuted, fontWeight: '700', fontSize: 12 }}
                    numberOfLines={1}>
                    {account.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.tabRow}>
            {(['expenses', 'income', 'both'] as const).map((key) => {
              const active = tab === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => {
                    setTab(key);
                    if (key === 'income' && categoryFilter && spendBreakdown.some((b) => b.category === categoryFilter)) {
                      setCategoryFilter(null);
                    }
                    setFocusLabel(null);
                  }}
                  style={[
                    styles.tabChip,
                    {
                      backgroundColor: active ? colors.primarySoft : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.tabChipText,
                      { color: active ? colors.primary : colors.textMuted },
                      active && { fontWeight: '800' },
                    ]}>
                    {key === 'income' ? 'Income' : key === 'both' ? 'Both' : 'Expenses'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {showBudget ? (
          <Pressable
            onPress={() => router.push('/budget-form')}
            style={[styles.budgetCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.breakdownTop}>
              <Text style={[styles.chartTitle, { color: colors.text }]}>
                {budgetTitle}
              </Text>
              <Text style={{ color: budgetOver ? colors.danger : colors.text, fontWeight: '800' }}>
                {formatMoney(budgetSpent)} / {formatMoney(budgetAmount ?? 0)}
              </Text>
            </View>
            <View style={[styles.barTrack, { backgroundColor: colors.border, marginTop: 10 }]}>
              <View
                style={[
                  styles.barFill,
                  {
                    width: `${Math.max(4, Math.round(budgetPct * 100))}%`,
                    backgroundColor: budgetOver ? colors.danger : colors.primary,
                  },
                ]}
              />
            </View>
            <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600', marginTop: 8 }}>
              {budgetOver
                ? `Over by ${formatMoney(budgetSpent - (budgetAmount ?? 0))}`
                : `${formatMoney((budgetAmount ?? 0) - budgetSpent)} left`}
            </Text>
          </Pressable>
        ) : budgetPeriodOk && tab !== 'income' && !budgetAmount && !categoryFilter ? (
          <Pressable
            onPress={() => router.push('/budget-form')}
            style={[styles.budgetCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.chartTitle, { color: colors.text }]}>{budgetTitle}</Text>
            <Text style={{ color: colors.textMuted, marginTop: 6, fontWeight: '600' }}>
              Set a {period === 'daily' ? 'daily' : period === 'weekly' ? 'weekly' : 'monthly'} budget
              to compare with this period’s spending.
            </Text>
          </Pressable>
        ) : null}

        <View style={styles.insightsRow}>
          <View style={[styles.insightCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.insightLabel, { color: colors.textMuted }]}>Top category</Text>
            <Text style={[styles.insightValue, { color: colors.text }]} numberOfLines={1}>
              {insights.topCategory}
            </Text>
            <Text style={[styles.insightMeta, { color: colors.primary }]}>
              {insights.topAmount ? formatMoney(insights.topAmount) : '—'}
            </Text>
          </View>
          <View style={[styles.insightCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.insightLabel, { color: colors.textMuted }]}>
              {insights.averageLabel}
            </Text>
            <Text style={[styles.insightValue, { color: colors.text }]} numberOfLines={1}>
              {hasData ? formatMoney(insights.averageValue) : '—'}
            </Text>
            <Text style={[styles.insightMeta, { color: colors.textMuted }]}>average</Text>
          </View>
          <View style={[styles.insightCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.insightLabel, { color: colors.textMuted }]}>Biggest</Text>
            <Text style={[styles.insightValue, { color: colors.text }]} numberOfLines={1}>
              {insights.biggestAmount ? formatMoney(insights.biggestAmount) : '—'}
            </Text>
            <Text style={[styles.insightMeta, { color: colors.textMuted }]} numberOfLines={1}>
              {insights.biggestLabel}
            </Text>
          </View>
        </View>

        <View style={[styles.chartCard, { backgroundColor: colors.card, shadowColor: '#1A1D26' }]}>
          <View style={styles.chartHead}>
            <Text style={[styles.chartTitle, { color: colors.text }]}>{chartTitle}</Text>
            {focusLabel ? (
              <Text style={[styles.focusHint, { color: colors.primary }]}>{focusLabel}</Text>
            ) : null}
          </View>
          {tab === 'both' ? (
            <View style={styles.legendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
                <Text style={{ color: colors.textMuted, fontWeight: '700', fontSize: 11 }}>Out</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: colors.success }]} />
                <Text style={{ color: colors.textMuted, fontWeight: '700', fontSize: 11 }}>In</Text>
              </View>
            </View>
          ) : null}

          <ErrorText message={error} />

          {!hasData ? (
            <EmptyState
              title={period === 'daily' ? 'Nothing on this day' : 'No data yet'}
              body={
                categoryFilter
                  ? `No ${categoryFilter} in this period.`
                  : `Add ${tab === 'income' ? 'income' : 'an expense'} to see the chart.`
              }
            />
          ) : tab === 'both' && useLineChart ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled>
              <LineChart
                data={lineSpend.map((p) => ({ value: p.value, label: p.label }))}
                data2={lineIncome.map((p) => ({ value: p.value }))}
                width={Math.max(chartWidth, dayList.length * 24 + 48)}
                height={210}
                maxValue={lineMax}
                mostNegativeValue={0}
                spacing={24}
                initialSpacing={18}
                endSpacing={28}
                curved
                curvature={0.18}
                areaChart
                startFillColor={colors.primary}
                endFillColor={colors.primary}
                startOpacity={0.22}
                endOpacity={0.02}
                color={colors.primary}
                color2={colors.success}
                startFillColor2={colors.success}
                endFillColor2={colors.success}
                startOpacity2={0.2}
                thickness={3}
                thickness2={3}
                hideDataPoints
                focusEnabled
                showStripOnFocus
                stripColor={colors.primary}
                stripOpacity={0.22}
                yAxisThickness={0}
                xAxisThickness={0}
                yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                yAxisLabelWidth={36}
                formatYLabel={compactAxis}
                rulesColor={colors.border}
                rulesType="solid"
                noOfSections={4}
                isAnimated={false}
                disableScroll
                onPress={(_item: { value?: number }, index: number) => {
                  const spendPt = lineSpend[index];
                  const incomePt = lineIncome[index];
                  setFocusLabel(
                    `${spendPt?.meta ?? 'Day'}: out ${formatMoney(spendPt?.value ?? 0)} · in ${formatMoney(incomePt?.value ?? 0)}`
                  );
                }}
              />
            </ScrollView>
          ) : useLineChart && tab !== 'both' ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled>
              <LineChart
                data={chartPoints.map((p) => ({
                  value: p.value,
                  label: p.label,
                  dataPointColor: p.isToday ? colors.text : chartColor,
                  dataPointRadius: p.isToday ? 5 : 3,
                }))}
                width={Math.max(chartWidth, dayList.length * 24 + 48)}
                height={210}
                maxValue={chartMax}
                mostNegativeValue={0}
                spacing={24}
                initialSpacing={18}
                endSpacing={28}
                curved
                curvature={0.18}
                areaChart
                startFillColor={chartColor}
                endFillColor={chartColor}
                startOpacity={0.28}
                endOpacity={0.03}
                color={chartColor}
                thickness={3}
                hideDataPoints={false}
                dataPointsColor={chartColor}
                focusedDataPointRadius={6}
                focusEnabled
                showDataPointOnFocus
                showStripOnFocus
                stripColor={chartColor}
                stripOpacity={0.22}
                yAxisThickness={0}
                xAxisThickness={0}
                yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                yAxisLabelWidth={36}
                formatYLabel={compactAxis}
                rulesColor={colors.border}
                rulesType="solid"
                noOfSections={4}
                isAnimated={false}
                disableScroll
                onPress={(item: { value?: number; label?: string }, index: number) => {
                  const point = chartPoints[index];
                  const label = point?.meta || item.label || 'Day';
                  setFocusLabel(`${label}: ${formatMoney(Number(item.value ?? point?.value ?? 0))}`);
                }}
              />
            </ScrollView>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled>
              <BarChart
                data={chartPoints.map((p) => ({
                  ...p,
                  frontColor: p.frontColor || chartColor,
                  gradientColor: '#fff',
                }))}
                width={Math.max(
                  chartWidth,
                  chartPoints.length * (tab === 'both' ? 20 : useHourChart ? 30 : 46)
                )}
                height={190}
                maxValue={chartMax}
                barWidth={tab === 'both' ? 9 : useHourChart ? 15 : 22}
                spacing={tab === 'both' ? 3 : useHourChart ? 11 : 16}
                roundedTop
                roundedBottom
                showGradient
                hideRules={false}
                rulesColor={colors.border}
                rulesType="solid"
                yAxisThickness={0}
                xAxisThickness={0}
                yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                yAxisLabelWidth={36}
                formatYLabel={compactAxis}
                noOfSections={4}
                isAnimated={false}
                onPress={(item: { value?: number; label?: string; meta?: string }, index: number) => {
                  const point = chartPoints[index];
                  const display = point?.meta || point?.label || item.meta || item.label || 'Selected';
                  setFocusLabel(`${display}: ${formatMoney(Number(item.value ?? point?.value ?? 0))}`);
                }}
              />
            </ScrollView>
          )}
        </View>

        {timeline.length > 0 || useHourChart || categoryFilter ? (
          <>
            <View style={styles.sectionHead}>
              <Text style={[styles.sectionTitle, { color: colors.text, marginHorizontal: 0, marginTop: 0 }]}>
                {categoryFilter ? categoryFilter : useHourChart ? 'Day timeline' : 'Transactions'}
              </Text>
              {categoryFilter ? (
                <Pressable onPress={() => setCategoryFilter(null)}>
                  <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 13 }}>Clear</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={[styles.listCard, { backgroundColor: colors.card }]}>
              {timeline.length === 0 ? (
                <EmptyState title="No transactions" body="Nothing in this filter yet." />
              ) : (
                timeline.map((item, index) => {
                  const isIncome = item.type === 'income';
                  const isTransferFee = item.type === 'transfer';
                  const catColor = getCategoryColor(isTransferFee ? BANK_FEE : item.category);
                  const timeLabel = item.spent_time
                    ? formatTimeDisplay(item.spent_time.slice(0, 5))
                    : 'No time';
                  const amount =
                    categoryFilter === BANK_FEE && item.category !== BANK_FEE
                      ? feeAmountOf(item)
                      : isTransferFee
                        ? feeAmountOf(item)
                        : displayedTxAmount(item);
                  const open = transactionScreen(item);
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => router.push(open)}
                      style={[
                        styles.txRow,
                        index < timeline.length - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: colors.border,
                        },
                      ]}>
                      <View style={[styles.txIcon, { backgroundColor: catColor + '22' }]}>
                        <FontAwesome
                          name={getCategoryIcon(isTransferFee ? BANK_FEE : item.category)}
                          size={15}
                          color={catColor}
                        />
                      </View>
                      <View style={styles.txMeta}>
                        <Text style={[styles.txTitle, { color: colors.text }]} numberOfLines={2}>
                          {formatTransactionDescription(item, accountNames, savingsIds)}
                        </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600' }}>
                          {period === 'daily' || rangeDays === 1
                            ? timeLabel
                            : format(new Date(item.spent_at + 'T12:00:00'), 'MMM d')}
                          {' · '}
                          {isTransferFee ? BANK_FEE : item.category}
                        </Text>
                      </View>
                      <Text
                        style={{
                          color: isIncome ? colors.success : colors.text,
                          fontWeight: '800',
                          fontSize: 15,
                        }}>
                        {isIncome ? '+' : '-'}
                        {formatMoney(amount)}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          </>
        ) : null}

        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          {tab === 'income' ? 'Income' : 'Spending'} by category
        </Text>
        <View style={[styles.listCard, { backgroundColor: colors.card, paddingVertical: 12 }]}>
          {shownBreakdown.length === 0 ? (
            <EmptyState title="No breakdown" body="Categories appear once you add transactions." />
          ) : (
            <>
              {pieSlices.length > 0 && breakdownTotal > 0 ? (
                <View style={styles.pieWrap}>
                  <PieChart
                    data={pieSlices.map((slice) => ({
                      value: slice.value,
                      color: slice.color,
                      focused: categoryFilter === slice.category,
                    }))}
                    donut
                    radius={86}
                    innerRadius={54}
                    innerCircleColor={colors.card}
                    focusOnPress
                    onPress={(item: { value?: number }, index: number) => {
                      const slice = pieSlices[index];
                      if (!slice || slice.category === 'Other') return;
                      setCategoryFilter((current) =>
                        current === slice.category ? null : slice.category
                      );
                    }}
                    centerLabelComponent={() => (
                      <View style={{ alignItems: 'center' }}>
                        <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '700' }}>
                          {tab === 'income' ? 'In' : 'Out'}
                        </Text>
                        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '800' }}>
                          {formatMoney(breakdownTotal)}
                        </Text>
                      </View>
                    )}
                  />
                </View>
              ) : null}
              {shownBreakdown.map((item, index) => {
              const pct = breakdownTotal > 0 ? (item.total / breakdownTotal) * 100 : 0;
              const barColor = tab === 'income' ? colors.success : getCategoryColor(item.category);
              const active = categoryFilter === item.category;
              const catBudget = catBudgets.find((b) => b.category === item.category);
              return (
                <Pressable
                  key={item.category}
                  onPress={() =>
                    setCategoryFilter((current) => (current === item.category ? null : item.category))
                  }
                  style={[
                    styles.breakdownRow,
                    active && { backgroundColor: colors.primarySoft, marginHorizontal: -12, paddingHorizontal: 12, borderRadius: 12 },
                    index < shownBreakdown.length - 1 &&
                      !active && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.border,
                      },
                  ]}>
                  <View style={[styles.catDot, { backgroundColor: barColor }]} />
                  <View style={styles.breakdownMeta}>
                    <View style={styles.breakdownTop}>
                      <Text style={[styles.breakdownTitle, { color: colors.text }]}>
                        {item.category}
                      </Text>
                      <Text style={[styles.breakdownAmount, { color: colors.text }]}>
                        {formatMoney(item.total)}
                      </Text>
                    </View>
                    <View style={[styles.barTrack, { backgroundColor: colors.border }]}>
                      <View
                        style={[
                          styles.barFill,
                          { width: `${Math.max(4, Math.round(pct))}%`, backgroundColor: barColor },
                        ]}
                      />
                    </View>
                    <Text style={{ color: colors.textMuted, fontSize: 11, marginTop: 4, fontWeight: '600' }}>
                      {pct.toFixed(0)}% of total
                      {catBudget && !(period !== 'monthly' && isFixedBudgetCategory(item.category))
                        ? ` · budget ${formatMoney(
                            period === 'daily'
                              ? splitMonthlyAmount(catBudget.amount, 'daily')
                              : period === 'weekly'
                                ? splitMonthlyAmount(catBudget.amount, 'weekly')
                                : catBudget.amount
                          )}`
                        : ''}
                      {active ? ' · showing only these' : ' · tap to view'}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
            </>
          )}
        </View>

        {tab === 'both' && incomeBreakdown.length > 0 ? (
          <>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Income by category</Text>
            <View style={[styles.listCard, { backgroundColor: colors.card }]}>
              {incomeBreakdown.map((item, index) => {
                const total = incomeBreakdown.reduce((sum, row) => sum + row.total, 0);
                const pct = total > 0 ? (item.total / total) * 100 : 0;
                return (
                  <Pressable
                    key={item.category}
                    onPress={() => {
                      setTab('income');
                      setCategoryFilter(item.category);
                    }}
                    style={[
                      styles.breakdownRow,
                      index < incomeBreakdown.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.border,
                      },
                    ]}>
                    <View style={[styles.catDot, { backgroundColor: colors.success }]} />
                    <View style={styles.breakdownMeta}>
                      <View style={styles.breakdownTop}>
                        <Text style={[styles.breakdownTitle, { color: colors.text }]}>{item.category}</Text>
                        <Text style={[styles.breakdownAmount, { color: colors.text }]}>
                          {formatMoney(item.total)}
                        </Text>
                      </View>
                      <View style={[styles.barTrack, { backgroundColor: colors.border }]}>
                        <View
                          style={[
                            styles.barFill,
                            { width: `${Math.max(4, Math.round(pct))}%`, backgroundColor: colors.success },
                          ]}
                        />
                      </View>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 48 },
  hero: {
    paddingHorizontal: 20,
    paddingBottom: 36,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 20,
  },
  heroTitle: { color: '#fff', fontSize: 28, fontWeight: '800' },
  heroSub: { color: 'rgba(255,255,255,0.88)', marginTop: 4, fontWeight: '600', fontSize: 13 },
  exportBtn: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  totalLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '600', fontSize: 13 },
  totalValue: { color: '#fff', fontSize: 36, fontWeight: '800', marginTop: 4, letterSpacing: -0.6 },
  compareText: { marginTop: 6, fontWeight: '700', fontSize: 13 },
  heroMix: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginTop: 12,
    gap: 6,
  },
  heroMixText: { color: 'rgba(255,255,255,0.9)', fontWeight: '700', fontSize: 12 },
  heroMixDot: { color: 'rgba(255,255,255,0.55)', fontWeight: '700' },
  controls: {
    marginTop: -18,
    marginHorizontal: 16,
    marginBottom: 8,
    gap: 10,
  },
  periodRow: {
    flexDirection: 'row',
    gap: 6,
  },
  periodPill: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: 'center',
  },
  periodText: { fontWeight: '700', fontSize: 12 },
  periodTextActive: { fontWeight: '800' },
  customRow: { flexDirection: 'row', gap: 8 },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  monthBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthLabel: { fontWeight: '700', fontSize: 15 },
  accountRow: { gap: 8, paddingRight: 8 },
  filterChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  tabRow: { flexDirection: 'row', gap: 8 },
  tabChip: {
    flex: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  tabChipText: { fontWeight: '700', fontSize: 13 },
  budgetCard: {
    marginHorizontal: 16,
    marginTop: 8,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
  },
  insightsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
    marginHorizontal: 16,
    marginBottom: 4,
  },
  insightCard: {
    flex: 1,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    elevation: 3,
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  insightLabel: { fontSize: 11, fontWeight: '700', marginBottom: 4 },
  insightValue: { fontSize: 14, fontWeight: '800' },
  insightMeta: { fontSize: 11, fontWeight: '600', marginTop: 4 },
  chartCard: {
    marginTop: 12,
    marginHorizontal: 16,
    borderRadius: 22,
    padding: 16,
    elevation: 5,
    shadowOpacity: 0.1,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    overflow: 'hidden',
  },
  chartHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  chartTitle: { fontSize: 16, fontWeight: '800' },
  focusHint: { fontSize: 12, fontWeight: '700', marginLeft: 8, flexShrink: 1, textAlign: 'right' },
  legendRow: { flexDirection: 'row', gap: 14, marginBottom: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  sectionHead: {
    marginTop: 22,
    marginBottom: 10,
    marginHorizontal: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    marginTop: 22,
    marginBottom: 10,
    marginHorizontal: 20,
    fontSize: 18,
    fontWeight: '800',
  },
  listCard: {
    marginHorizontal: 16,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  pieWrap: {
    alignItems: 'center',
    paddingVertical: 8,
    marginBottom: 8,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  txIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txMeta: { flex: 1 },
  txTitle: { fontSize: 15, fontWeight: '700', marginBottom: 2 },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 14,
  },
  catDot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  breakdownMeta: { flex: 1 },
  breakdownTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  breakdownTitle: { fontSize: 15, fontWeight: '700', flex: 1, marginRight: 8 },
  breakdownAmount: { fontSize: 14, fontWeight: '800' },
  barTrack: { height: 8, borderRadius: 999, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999 },
});
