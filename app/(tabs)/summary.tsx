import FontAwesome from '@expo/vector-icons/FontAwesome';
import {
  format,
  isSameDay,
  isSameMonth,
  isSameWeek,
  parseISO,
  startOfDay,
  startOfMonth,
} from 'date-fns';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { PieChart } from 'react-native-gifted-charts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatMonthLabel } from '@/components/AuthGate';
import { CalendarField } from '@/components/CalendarField';
import { MoneyFigure } from '@/components/MoneyFigure';
import { StatsBackdrop } from '@/components/StatsBackdrop';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import {
  getCategoryColor,
  getCategoryIcon,
  isAccountLifecycleCategory,
} from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { APP_FONT_FAMILY } from '@/constants/Typography';
import { listAccounts, savingsFlagMap } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import {
  formatTransactionDescription,
  groupByCategory,
  groupIncomeByCategory,
  incomeTotalOf,
  listExpensesInRange,
  matchesSpendAccount,
  peekCachedExpensesInRange,
  spendTotalOf,
  transactionScreen,
} from '@/lib/expenses';
import { useLanguage } from '@/lib/i18n';
import { ensureProfile, friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import {
  clampStatsCursor,
  shiftCustomRange,
  shiftStatsCursor,
  statsPeriodBounds,
  statsRangeKey,
  type StatsPeriod,
} from '@/lib/statsRange';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { useWeekStart } from '@/lib/weekStart';
import type { Expense } from '@/types/expense';

type MoneyTab = 'expenses' | 'income' | 'both';

const C = {
  page: '#FFF9F5',
  title: '#E64A19',
  subtitle: '#C49A8A',
  brand: '#FF5B3D',
  card: '#FFFFFF',
  ink: '#1A1D26',
  muted: '#5C6378',
  chipIdle: '#F3EEEA',
};

function sortNewest(rows: Expense[]) {
  return [...rows].sort((a, b) => {
    if (a.spent_at !== b.spent_at) return b.spent_at.localeCompare(a.spent_at);
    return b.created_at.localeCompare(a.created_at);
  });
}

function formatClock12(hhmm?: string | null) {
  if (!hhmm) return '';
  const [hRaw, mRaw] = hhmm.slice(0, 5).split(':');
  const h = Number(hRaw);
  if (!Number.isFinite(h)) return hhmm.slice(0, 5);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mRaw ?? '00'} ${ampm}`;
}

function formatTxWhen(tx: Expense): string {
  try {
    const parsed = parseISO(tx.spent_at);
    const datePart = Number.isNaN(parsed.getTime()) ? tx.spent_at : format(parsed, 'MMM d, yyyy');
    const timePart = formatClock12(tx.spent_time);
    return timePart ? `${datePart} · ${timePart}` : datePart;
  } catch {
    return tx.spent_at;
  }
}

function fw(weight: '400' | '500' | '600' | '700' | '800') {
  return weight;
}

export default function SummaryScreen() {
  const scheme = useColorScheme();
  const isLight = scheme === 'light';
  useFocusedStatusBar(isLight ? 'dark' : 'light');

  const colors = Colors[scheme];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { currency, symbol } = useCurrency();
  const { t } = useLanguage();
  const { weekStartsOn, weekOptions } = useWeekStart();
  const today = startOfDay(new Date());

  const pageBg = isLight ? C.page : colors.background;
  const cardBg = isLight ? C.card : colors.card;
  const ink = isLight ? C.ink : colors.text;
  const muted = isLight ? C.muted : colors.textMuted;

  const [period, setPeriod] = useState<StatsPeriod>('monthly');
  const [tab, setTab] = useState<MoneyTab>('expenses');
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [customStart, setCustomStart] = useState(() =>
    format(startOfMonth(new Date()), 'yyyy-MM-dd')
  );
  const [customEnd, setCustomEnd] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [accountId, setAccountId] = useState<string | null>(null);

  const wantedKey = statsRangeKey(period, cursor, weekStartsOn, customStart, customEnd);
  const [startDate, endDate] = wantedKey.split('|');
  const cachedRange = peekCachedExpensesInRange(startDate, endDate);
  const cachedAccounts = cacheGet<{ id: string; name: string }[]>('accounts:false');

  const [expenses, setExpenses] = useState<Expense[]>(cachedRange ?? []);
  const [dataRange, setDataRange] = useState<string | null>(cachedRange ? wantedKey : null);
  const [compareRows, setCompareRows] = useState<Expense[]>([]);
  const [compareRange, setCompareRange] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>(cachedAccounts ?? []);
  const [accountNames, setAccountNames] = useState<Record<string, string>>(() =>
    cachedAccounts ? Object.fromEntries(cachedAccounts.map((a) => [a.id, a.name])) : {}
  );
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [holderName, setHolderName] = useState<string>('');
  const [loading, setLoading] = useState(cachedRange === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [chartFilter, setChartFilter] = useState<{
    kind: 'income' | 'expense';
    baseCategory: string;
    label: string;
  } | null>(null);
  const [moreCatsOpen, setMoreCatsOpen] = useState(false);

  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!user) return;
    const seq = ++loadSeqRef.current;
    setChartFilter(null);
    setMoreCatsOpen(false);
    try {
      setError(null);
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
      if (cachedRows && seq === loadSeqRef.current) {
        setExpenses(cachedRows);
        setDataRange(key);
      }

      const [data, previous, allAccounts, profile] = await Promise.all([
        listExpensesInRange(start, end),
        listExpensesInRange(prevStart, prevEnd).catch(() => [] as Expense[]),
        listAccounts(true).catch(() => []),
        ensureProfile(user.id).catch(() => null),
      ]);
      if (seq !== loadSeqRef.current) return;

      setExpenses(data);
      setDataRange(key);
      setCompareRows(previous);
      setCompareRange(key);
      setAccounts(
        allAccounts
          .filter((a) => !a.is_archived)
          .map((a) => ({ id: a.id, name: a.name }))
      );
      setAccountNames(Object.fromEntries(allAccounts.map((a) => [a.id, a.name])));
      setSavingsIds(savingsFlagMap(allAccounts));
      if (profile?.display_name?.trim()) {
        setHolderName(profile.display_name.trim());
      }
    } catch (err) {
      if (seq === loadSeqRef.current) setError(friendlyDbError(err));
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [user, period, cursor, weekStartsOn, customStart, customEnd]);

  useEffect(() => {
    setExpenses([]);
    setCompareRows([]);
    setCompareRange(null);
    setAccounts([]);
    setAccountNames({});
    setDataRange(null);
    setError(null);
    setLoading(true);
    if (user) void load();
  }, [user?.id, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load();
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

  const compareScoped = useMemo(() => {
    if (compareRange !== wantedKey) return [];
    return compareRows.filter((item) => matchesSpendAccount(item, accountId));
  }, [compareRange, wantedKey, compareRows, accountId]);

  const spendTotal = useMemo(
    () => viewExpenses.reduce((sum, item) => sum + spendTotalOf(item), 0),
    [viewExpenses]
  );
  const incomeTotal = useMemo(
    () => viewExpenses.reduce((sum, item) => sum + incomeTotalOf(item), 0),
    [viewExpenses]
  );
  const netTotal = incomeTotal - spendTotal;
  const periodTotal = tab === 'income' ? incomeTotal : tab === 'both' ? netTotal : spendTotal;

  const prevSpend = useMemo(
    () => compareScoped.reduce((sum, item) => sum + spendTotalOf(item), 0),
    [compareScoped]
  );
  const prevIncome = useMemo(
    () => compareScoped.reduce((sum, item) => sum + incomeTotalOf(item), 0),
    [compareScoped]
  );
  const prevTotal =
    tab === 'income' ? prevIncome : tab === 'both' ? prevIncome - prevSpend : prevSpend;

  const comparePct = useMemo(() => {
    if (compareRange !== wantedKey || prevTotal === 0) return null;
    const raw = ((periodTotal - prevTotal) / Math.abs(prevTotal)) * 100;
    return Number.isFinite(raw) ? raw : null;
  }, [compareRange, wantedKey, prevTotal, periodTotal]);

  const compareVsLabel =
    period === 'daily'
      ? 'vs yesterday'
      : period === 'weekly'
        ? 'vs last week'
        : period === 'monthly'
          ? 'vs last month'
          : 'vs previous range';

  const compareGood =
    tab === 'income' || tab === 'both'
      ? (comparePct ?? 0) >= 0
      : (comparePct ?? 0) <= 0;

  const breakdown = useMemo(() => {
    if (tab === 'income') {
      return groupIncomeByCategory(viewExpenses).map((item) => ({
        ...item,
        kind: 'income' as const,
        baseCategory: item.category,
      }));
    }
    if (tab === 'both') {
      const spend = groupByCategory(viewExpenses).map((item) => ({
        ...item,
        kind: 'expense' as const,
      }));
      const income = groupIncomeByCategory(viewExpenses).map((item) => ({
        ...item,
        kind: 'income' as const,
      }));
      return [...income, ...spend]
        .sort((a, b) => b.total - a.total)
        .map((item) => ({
          category: item.kind === 'income' ? `${item.category} · In` : item.category,
          total: item.total,
          kind: item.kind,
          baseCategory: item.category,
        }));
    }
    return groupByCategory(viewExpenses).map((item) => ({
      ...item,
      kind: 'expense' as const,
      baseCategory: item.category,
    }));
  }, [tab, viewExpenses]);

  const breakdownTotal = breakdown.reduce(
    (sum, item) => sum + (Number.isFinite(item.total) ? item.total : 0),
    0
  );
  const topCats = useMemo(() => breakdown.slice(0, 4), [breakdown]);
  const moreCats = useMemo(() => breakdown.slice(4), [breakdown]);

  const pieData = useMemo(
    () =>
      breakdown.map((item) => {
        const base = item.baseCategory;
        const color = getCategoryColor(base);
        const selected =
          chartFilter != null &&
          chartFilter.kind === item.kind &&
          chartFilter.baseCategory === base;
        const safeVal = Number.isFinite(item.total) && item.total > 0 ? item.total : 0.01;
        return {
          value: Math.max(safeVal, 0.01),
          color,
          text: '',
          focused: selected,
          onPress: () => {
            if (selected) {
              setChartFilter(null);
              return;
            }
            setChartFilter({
              kind: item.kind,
              baseCategory: base,
              label: item.category,
            });
            setMoreCatsOpen(true);
          },
        };
      }),
    [breakdown, chartFilter]
  );

  const filteredBreakdown = useMemo(() => {
    if (!chartFilter) return breakdown;
    return breakdown.filter(
      (item) => item.kind === chartFilter.kind && item.baseCategory === chartFilter.baseCategory
    );
  }, [breakdown, chartFilter]);

  const primaryCats = chartFilter ? filteredBreakdown : topCats;
  const dropdownCats = chartFilter ? [] : moreCats;

  const allTransactions = useMemo(() => {
    const rows =
      tab === 'income'
        ? viewExpenses.filter((e) => incomeTotalOf(e) > 0)
        : tab === 'expenses'
          ? viewExpenses.filter((e) => spendTotalOf(e) > 0)
          : viewExpenses;
    return sortNewest(rows);
  }, [viewExpenses, tab]);

  const filteredTransactions = useMemo(() => {
    if (!chartFilter) return allTransactions;
    return allTransactions.filter((tx) => {
      if (chartFilter.kind === 'income') {
        return tx.category === chartFilter.baseCategory && incomeTotalOf(tx) > 0;
      }
      if (chartFilter.baseCategory === 'Bank fee') {
        const hasFee = (Number(tx.fee_amount) || 0) > 0;
        return (tx.category === 'Bank fee' || hasFee) && spendTotalOf(tx) > 0;
      }
      return tx.category === chartFilter.baseCategory && spendTotalOf(tx) > 0;
    });
  }, [allTransactions, chartFilter]);

  const transactions = filteredTransactions.slice(0, chartFilter ? 12 : 4);

  const periodSubtitle = useMemo(() => {
    if (period === 'daily') {
      const label = format(cursor, 'EEE, MMM d');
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
    if (period === 'daily') return format(cursor, 'MMM d, yyyy');
    if (period === 'weekly' || period === 'custom') {
      return `${format(bounds.start, 'MMM d')} – ${format(bounds.end, 'MMM d')}`;
    }
    return formatMonthLabel(cursor);
  }, [period, cursor, bounds]);

  const canGoForward =
    period === 'custom'
      ? format(bounds.end, 'yyyy-MM-dd') < format(today, 'yyyy-MM-dd')
      : !isSameDay(
          statsPeriodBounds(period, cursor, weekStartsOn).start,
          statsPeriodBounds(period, today, weekStartsOn).start
        ) &&
        statsPeriodBounds(period, cursor, weekStartsOn).start.getTime() <
          statsPeriodBounds(period, today, weekStartsOn).start.getTime();

  function goPrev() {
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
    if (period === 'custom') {
      const next = shiftCustomRange(bounds.start, bounds.end, 1, today);
      setCustomStart(format(next.start, 'yyyy-MM-dd'));
      setCustomEnd(format(next.end, 'yyyy-MM-dd'));
      return;
    }
    setCursor((current) =>
      clampStatsCursor(period, shiftStatsCursor(period, current, 1), weekStartsOn, today)
    );
  }

  async function onExport() {
    if (exporting || isGuest) return;
    setExporting(true);
    try {
      const { exportStatsStatementPdf } = await import('@/lib/statementPdf');
      const filename = `Wallex-Stats-${format(new Date(), 'd-MMM-yyyy')}.pdf`;
      await exportStatsStatementPdf(
        viewExpenses,
        {
          accountHolder: holderName || user?.email?.split('@')[0] || 'Account holder',
          email: user?.email,
          periodLabel: periodSubtitle,
          currencyCode: currency,
          filename,
        },
        accountNames
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }

  function openViewAll() {
    const qs: string[] = [
      `startDate=${encodeURIComponent(startDate)}`,
      `endDate=${encodeURIComponent(endDate)}`,
      `periodLabel=${encodeURIComponent(periodSubtitle)}`,
    ];
    if (accountId) qs.push(`accountId=${encodeURIComponent(accountId)}`);
    if (chartFilter && chartFilter.baseCategory !== 'Bank fee') {
      qs.push(`category=${encodeURIComponent(chartFilter.baseCategory)}`);
    }
    router.push(`/transactions?${qs.join('&')}` as Href);
  }

  if (loading) return <LoadingView />;

  const topPad = Math.max(insets.top, Platform.OS === 'web' ? 16 : 12);
  const heroExtra = (comparePct != null ? 36 : 0) + (tab === 'both' ? 38 : 0);
  const heroH = 222 + topPad + heroExtra;
  const sky = isLight ? '#FFF9F4' : '#090A12';
  const totalLabel =
    tab === 'income'
      ? t('stats.totalIncome')
      : tab === 'both'
        ? t('stats.net')
        : t('stats.totalSpending');
  const amountColor = isLight ? C.title : '#FF8A65';
  const incomeGreen = colors.success;
  const expenseRed = isLight ? '#DC2626' : colors.danger;
  const compareTint = compareGood
    ? isLight
      ? '#15803D'
      : '#4ADE80'
    : isLight
      ? '#DC2626'
      : '#F87171';

  return (
    <View style={[styles.root, { backgroundColor: pageBg }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 36 + Math.max(insets.bottom, 8) }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={C.brand}
          />
        }>
        {/* —— Adaptive Pure-Vector Hero Banner —— */}
        <View style={{ height: heroH, overflow: 'hidden', backgroundColor: sky }}>
          <StatsBackdrop height={heroH} topInset={topPad} isDark={!isLight} />

          <View
            style={[
              styles.headerRow,
              {
                paddingTop: topPad + 6,
                paddingBottom: 52 + (tab === 'both' ? 12 : 0) + (comparePct != null ? 4 : 0),
              },
            ]}>
            <View style={styles.headerCopy}>
              <Text style={[styles.title, !isLight && { color: '#FF8A65' }]}>
                {t('stats.title')}
              </Text>
              <Text style={[styles.subtitle, !isLight && { color: 'rgba(255,212,196,0.8)' }]}>
                {t('stats.subtitle')}
              </Text>

              <Text
                style={[
                  styles.heroTotalLabel,
                  { color: isLight ? 'rgba(230,74,25,0.92)' : 'rgba(255,255,255,0.88)' },
                ]}>
                {totalLabel}
              </Text>
              <MoneyFigure amount={periodTotal} symbol={symbol} color={amountColor} size={30} />
              {comparePct != null ? (
                <View
                  style={[
                    styles.heroComparePill,
                    {
                      backgroundColor: isLight
                        ? 'rgba(255,255,255,0.94)'
                        : 'rgba(20,24,38,0.88)',
                      borderColor: isLight ? 'rgba(255,91,61,0.14)' : 'rgba(255,255,255,0.1)',
                    },
                  ]}>
                  <FontAwesome
                    name={comparePct >= 0 ? 'arrow-up' : 'arrow-down'}
                    size={10}
                    color={compareTint}
                  />
                  <Text style={[styles.heroCompareText, { color: compareTint }]}>
                    {`${comparePct >= 0 ? '+' : ''}${comparePct.toFixed(0)}% ${compareVsLabel}`}
                  </Text>
                </View>
              ) : null}
              {tab === 'both' ? (
                <Text
                  style={[
                    styles.heroMix,
                    { color: isLight ? '#9A3412' : 'rgba(255,255,255,0.88)' },
                  ]}>
                  In {symbol} {incomeTotal.toLocaleString()} · Out {symbol}{' '}
                  {spendTotal.toLocaleString()}
                </Text>
              ) : null}
            </View>
            {!isGuest ? (
              <Pressable
                onPress={() => void onExport()}
                disabled={exporting}
                accessibilityRole="button"
                accessibilityLabel="Download PDF statement"
                style={[
                  styles.docBtn,
                  {
                    backgroundColor: isLight ? '#FFFFFF' : 'rgba(26,30,46,0.92)',
                    borderWidth: isLight ? 0 : 1,
                    borderColor: isLight ? 'transparent' : 'rgba(255,255,255,0.12)',
                  },
                ]}>
                <FontAwesome
                  name={exporting ? 'spinner' : 'file-pdf-o'}
                  size={16}
                  color={C.brand}
                />
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.sheet}>
          {/* —— Filters card —— */}
          <View style={[styles.filterCard, { backgroundColor: cardBg }]}>
            <View style={styles.segRow}>
              {(
                [
                  { key: 'daily' as const, label: t('stats.period.day') },
                  { key: 'weekly' as const, label: t('stats.period.week') },
                  { key: 'monthly' as const, label: t('stats.period.month') },
                  { key: 'custom' as const, label: t('stats.period.range') },
                ] as const
              ).map((opt) => {
                const active = period === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      setPeriod(opt.key);
                      setChartFilter(null);
                      setMoreCatsOpen(false);
                      if (opt.key !== 'custom') setCursor(startOfDay(new Date()));
                    }}
                    style={[
                      styles.segChip,
                      active
                        ? styles.segOn
                        : { backgroundColor: isLight ? C.chipIdle : colors.backgroundAlt },
                    ]}>
                    <Text style={[styles.segLabel, { color: active ? '#fff' : ink }]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.segRow, { marginTop: 10 }]}>
              {(
                [
                  { key: 'expenses' as const, label: t('stats.tab.expenses') },
                  { key: 'income' as const, label: t('stats.tab.income') },
                  { key: 'both' as const, label: t('stats.tab.both') },
                ] as const
              ).map((opt) => {
                const active = tab === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      setTab(opt.key);
                      setChartFilter(null);
                      setMoreCatsOpen(false);
                    }}
                    style={[
                      styles.segChip,
                      active
                        ? styles.segOn
                        : { backgroundColor: isLight ? C.chipIdle : colors.backgroundAlt },
                    ]}>
                    <Text style={[styles.segLabel, { color: active ? '#fff' : ink }]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {period === 'custom' ? (
              <View style={styles.rangeRow}>
                <View style={{ flex: 1 }}>
                  <CalendarField
                    label={t('stats.from')}
                    value={customStart}
                    onChange={setCustomStart}
                    maxDate={customEnd}
                    compact
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <CalendarField
                    label={t('stats.to')}
                    value={customEnd}
                    onChange={setCustomEnd}
                    minDate={customStart}
                    maxDate={format(today, 'yyyy-MM-dd')}
                    compact
                  />
                </View>
              </View>
            ) : (
              <View style={styles.navRow}>
                <Pressable onPress={goPrev} hitSlop={10} style={styles.navBtn}>
                  <FontAwesome name="chevron-left" size={13} color={ink} />
                </Pressable>
                <Text style={[styles.navLabel, { color: ink }]} numberOfLines={1}>
                  {navLabel}
                </Text>
                <Pressable
                  onPress={goNext}
                  hitSlop={10}
                  disabled={!canGoForward}
                  style={[styles.navBtn, { opacity: canGoForward ? 1 : 0.35 }]}>
                  <FontAwesome name="chevron-right" size={13} color={ink} />
                </Pressable>
              </View>
            )}
          </View>

          {/* —— Accounts —— */}
          {accounts.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.accountRow}>
              <Pressable
                onPress={() => {
                  setAccountId(null);
                  setChartFilter(null);
                  setMoreCatsOpen(false);
                }}
                style={[
                  styles.accountChip,
                  {
                    backgroundColor: !accountId ? colors.primarySoft : cardBg,
                    borderColor: !accountId ? C.brand : isLight ? '#EDE4DF' : colors.border,
                  },
                ]}>
                <FontAwesome
                  name="th-large"
                  size={11}
                  color={!accountId ? C.brand : muted}
                  style={{ marginRight: 6 }}
                />
                <Text
                  style={{
                    color: !accountId ? C.brand : muted,
                    fontWeight: fw('700'),
                    fontSize: 12,
                    fontFamily: APP_FONT_FAMILY,
                  }}>
                  {t('stats.allAccounts')}
                </Text>
              </Pressable>
              {accounts.map((a) => {
                const active = accountId === a.id;
                return (
                  <Pressable
                    key={a.id}
                    onPress={() => {
                      setAccountId(active ? null : a.id);
                      setChartFilter(null);
                      setMoreCatsOpen(false);
                    }}
                    style={[
                      styles.accountChip,
                      {
                        backgroundColor: active ? colors.primarySoft : cardBg,
                        borderColor: active ? C.brand : isLight ? '#EDE4DF' : colors.border,
                      },
                    ]}>
                    <Text
                      style={{
                        color: active ? C.brand : muted,
                        fontWeight: fw('700'),
                        fontSize: 12,
                        fontFamily: APP_FONT_FAMILY,
                      }}
                      numberOfLines={1}>
                      {a.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          <ErrorText message={error} />

          {/* —— Category breakdown —— */}
          <View style={[styles.card, { backgroundColor: cardBg, marginTop: 16 }]}>
            <View style={styles.cardTitleRow}>
              <Text style={[styles.cardTitle, { color: ink, marginBottom: 0, flex: 1 }]}>
                {tab === 'income'
                  ? t('stats.breakdown.income')
                  : tab === 'both'
                    ? t('stats.breakdown.both')
                    : t('stats.breakdown.spending')}
              </Text>
              {chartFilter ? (
                <Pressable
                  onPress={() => setChartFilter(null)}
                  hitSlop={8}
                  style={[
                    styles.resetBtn,
                    { backgroundColor: isLight ? '#F3EEEA' : colors.backgroundAlt },
                  ]}>
                  <Text style={[styles.resetBtnText, { color: C.brand }]}>Reset</Text>
                </Pressable>
              ) : null}
            </View>
            {chartFilter ? (
              <Text style={[styles.filterHint, { color: muted }]}>
                Filtered to {chartFilter.label}
              </Text>
            ) : (
              <Text style={[styles.filterHint, { color: muted }]}>
                Tap a slice to filter · every category has its own colour on the chart
              </Text>
            )}
            {breakdown.length === 0 ? (
              <EmptyState
                title={t('stats.empty.breakdownTitle')}
                body={t('stats.empty.breakdownBody')}
              />
            ) : (
              <View style={styles.breakLayout}>
                <View style={styles.pieCol}>
                  <PieChart
                    data={pieData}
                    donut
                    radius={68}
                    innerRadius={44}
                    strokeWidth={2}
                    strokeColor={cardBg}
                    innerCircleColor={cardBg}
                    focusOnPress
                    isAnimated
                    animationDuration={450}
                    centerLabelComponent={() => (
                      <View style={styles.pieCenter}>
                        <Text
                          style={[styles.pieCenterLabel, { color: muted }]}
                          numberOfLines={1}>
                          {chartFilter
                            ? chartFilter.baseCategory
                            : tab === 'both'
                              ? t('stats.net')
                              : 'Total'}
                        </Text>
                        <MoneyFigure
                          amount={
                            chartFilter
                              ? filteredBreakdown.reduce((s, i) => s + i.total, 0)
                              : tab === 'both'
                                ? periodTotal
                                : breakdownTotal
                          }
                          symbol={symbol}
                          color={ink}
                          size={11}
                        />
                      </View>
                    )}
                  />
                </View>
                <View style={styles.catCol}>
                  {primaryCats.map((item, index) => {
                    const pct = breakdownTotal > 0 ? (item.total / breakdownTotal) * 100 : 0;
                    const base = item.baseCategory;
                    const color = getCategoryColor(base);
                    const amountTint = item.kind === 'income' ? incomeGreen : expenseRed;
                    return (
                      <Pressable
                        key={`${item.kind}-${item.category}-${index}`}
                        onPress={() =>
                          setChartFilter((cur) =>
                            cur && cur.kind === item.kind && cur.baseCategory === base
                              ? null
                              : {
                                  kind: item.kind,
                                  baseCategory: base,
                                  label: item.category,
                                }
                          )
                        }
                        style={styles.catRow}>
                        <View style={[styles.catIcon, { backgroundColor: color + '22' }]}>
                          <FontAwesome name={getCategoryIcon(base)} size={12} color={color} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <View style={styles.catTop}>
                            <Text style={[styles.catName, { color: ink }]} numberOfLines={1}>
                              {item.category}
                            </Text>
                            <Text style={[styles.catPct, { color: muted }]}>
                              {pct.toFixed(0)}%
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.barTrack,
                              { backgroundColor: isLight ? '#F0EBE7' : colors.border },
                            ]}>
                            <View
                              style={[
                                styles.barFill,
                                {
                                  width: `${Math.max(4, Math.min(100, Math.round(pct)))}%`,
                                  backgroundColor: color,
                                },
                              ]}
                            />
                          </View>
                          <MoneyFigure
                            amount={item.total}
                            symbol={symbol}
                            color={amountTint}
                            size={12}
                            prefix={item.kind === 'income' ? '+' : ''}
                          />
                        </View>
                      </Pressable>
                    );
                  })}

                  {dropdownCats.length > 0 ? (
                    <>
                      <Pressable
                        onPress={() => setMoreCatsOpen((v) => !v)}
                        style={[
                          styles.moreToggle,
                          { backgroundColor: isLight ? '#F3EEEA' : colors.backgroundAlt },
                        ]}>
                        <Text style={[styles.moreToggleText, { color: ink }]}>
                          {moreCatsOpen
                            ? 'Hide smaller categories'
                            : `More categories (${dropdownCats.length})`}
                        </Text>
                        <FontAwesome
                          name={moreCatsOpen ? 'chevron-up' : 'chevron-down'}
                          size={11}
                          color={muted}
                        />
                      </Pressable>

                      {moreCatsOpen
                        ? dropdownCats.map((item, index) => {
                            const pct =
                              breakdownTotal > 0 ? (item.total / breakdownTotal) * 100 : 0;
                            const base = item.baseCategory;
                            const color = getCategoryColor(base);
                            const amountTint =
                              item.kind === 'income' ? incomeGreen : expenseRed;
                            return (
                              <Pressable
                                key={`more-${item.kind}-${item.category}-${index}`}
                                onPress={() =>
                                  setChartFilter({
                                    kind: item.kind,
                                    baseCategory: base,
                                    label: item.category,
                                  })
                                }
                                style={styles.catRow}>
                                <View
                                  style={[styles.catIcon, { backgroundColor: color + '22' }]}>
                                  <FontAwesome
                                    name={getCategoryIcon(base)}
                                    size={12}
                                    color={color}
                                  />
                                </View>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                  <View style={styles.catTop}>
                                    <Text
                                      style={[styles.catName, { color: ink }]}
                                      numberOfLines={1}>
                                      {item.category}
                                    </Text>
                                    <Text style={[styles.catPct, { color: muted }]}>
                                      {pct.toFixed(0)}%
                                    </Text>
                                  </View>
                                  <View
                                    style={[
                                      styles.barTrack,
                                      {
                                        backgroundColor: isLight ? '#F0EBE7' : colors.border,
                                      },
                                    ]}>
                                    <View
                                      style={[
                                        styles.barFill,
                                        {
                                          width: `${Math.max(4, Math.min(100, Math.round(pct)))}%`,
                                          backgroundColor: color,
                                        },
                                      ]}
                                    />
                                  </View>
                                  <MoneyFigure
                                    amount={item.total}
                                    symbol={symbol}
                                    color={amountTint}
                                    size={12}
                                    prefix={item.kind === 'income' ? '+' : ''}
                                  />
                                </View>
                              </Pressable>
                            );
                          })
                        : null}
                    </>
                  ) : null}
                </View>
              </View>
            )}
          </View>

          {/* —— Transactions (EVERY type shown accurately) —— */}
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionTitle, { color: ink, marginTop: 0, marginBottom: 0 }]}>
              {t('stats.transactions')}
            </Text>
            {filteredTransactions.length > 0 ? (
              <Pressable onPress={openViewAll} hitSlop={8}>
                <Text style={styles.viewAll}>{t('stats.viewAll')}</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={[styles.card, { backgroundColor: cardBg }]}>
            {transactions.length === 0 ? (
              <EmptyState
                title={t('stats.empty.transactionsTitle')}
                body={
                  chartFilter
                    ? 'No transactions in this slice for the selected filters.'
                    : t('stats.empty.transactionsBody')
                }
              />
            ) : (
              transactions.map((item, index) => {
                const isTransfer = item.type === 'transfer';
                const isLifecycle = isAccountLifecycleCategory(item.category);
                const incVal = incomeTotalOf(item);
                const expVal = spendTotalOf(item);
                const catColor = getCategoryColor(item.category);

                let displayAmount: number;
                let prefix: string;
                let tintColor: string;

                if (tab === 'both' && isTransfer) {
                  displayAmount = Number(item.amount) || 0;
                  prefix = '↔ ';
                  tintColor = colors.primary;
                } else if (isLifecycle) {
                  displayAmount = Number(item.amount) || 0;
                  prefix = '';
                  tintColor = muted;
                } else if (tab === 'income' || (tab === 'both' && incVal > 0)) {
                  displayAmount = incVal;
                  prefix = '+';
                  tintColor = incomeGreen;
                } else {
                  displayAmount = expVal;
                  prefix = '- ';
                  tintColor = expenseRed;
                }

                return (
                  <Pressable
                    key={item.id}
                    onPress={() => router.push(transactionScreen(item))}
                    style={[
                      styles.txRow,
                      index < transactions.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: isLight ? '#F0EBE7' : colors.border,
                      },
                    ]}>
                    <View style={[styles.txIcon, { backgroundColor: catColor + '22' }]}>
                      <FontAwesome
                        name={getCategoryIcon(item.category)}
                        size={14}
                        color={catColor}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.txTitle, { color: ink }]} numberOfLines={1}>
                        {formatTransactionDescription(item, accountNames, savingsIds)}
                      </Text>
                      <Text
                        style={{
                          color: muted,
                          fontSize: 12,
                          marginTop: 2,
                          fontFamily: APP_FONT_FAMILY,
                        }}>
                        {formatTxWhen(item)}
                        {isTransfer && (Number(item.fee_amount) || 0) > 0
                          ? ` · Fee ${symbol} ${Number(item.fee_amount).toLocaleString()}`
                          : ''}
                      </Text>
                    </View>
                    <MoneyFigure
                      amount={displayAmount}
                      symbol={symbol}
                      color={tintColor}
                      size={14}
                      prefix={prefix}
                    />
                    <FontAwesome
                      name="chevron-right"
                      size={11}
                      color={muted}
                      style={{ marginLeft: 6 }}
                    />
                  </Pressable>
                );
              })
            )}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    zIndex: 2,
  },
  headerCopy: {
    flex: 1,
    paddingRight: 112,
  },
  title: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 34,
    lineHeight: 38,
    fontWeight: fw('800'),
    color: C.title,
    letterSpacing: -0.5,
  },
  subtitle: {
    fontFamily: APP_FONT_FAMILY,
    marginTop: 4,
    fontSize: 13,
    fontWeight: fw('500'),
    color: C.subtitle,
  },
  heroTotalLabel: {
    marginTop: 12,
    fontSize: 13,
    fontWeight: fw('600'),
    fontFamily: APP_FONT_FAMILY,
  },
  heroComparePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  heroCompareText: {
    fontSize: 12,
    fontWeight: fw('700'),
    fontFamily: APP_FONT_FAMILY,
  },
  heroMix: {
    marginTop: 10,
    marginBottom: 4,
    fontSize: 12,
    fontWeight: fw('700'),
    fontFamily: APP_FONT_FAMILY,
  },
  docBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({
      ios: {
        shadowColor: '#E8A090',
        shadowOpacity: 0.28,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
      },
      android: { elevation: 4 },
    }),
  },
  sheet: {
    paddingHorizontal: 16,
    marginTop: -36,
  },
  filterCard: {
    borderRadius: 28,
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 16,
    ...Platform.select({
      ios: {
        shadowColor: '#E8A090',
        shadowOpacity: 0.28,
        shadowRadius: 20,
        shadowOffset: { width: 0, height: 10 },
      },
      android: { elevation: 8 },
    }),
  },
  segRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segChip: {
    flex: 1,
    borderRadius: 999,
    paddingVertical: 10,
    alignItems: 'center',
  },
  segOn: {
    backgroundColor: C.brand,
  },
  segLabel: {
    fontFamily: APP_FONT_FAMILY,
    fontWeight: fw('700'),
    fontSize: 13,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    gap: 8,
  },
  navBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navLabel: {
    flex: 1,
    textAlign: 'center',
    fontWeight: fw('700'),
    fontSize: 15,
    fontFamily: APP_FONT_FAMILY,
  },
  rangeRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  accountRow: {
    gap: 8,
    paddingTop: 14,
    paddingBottom: 2,
  },
  accountChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1.5,
    paddingHorizontal: 12,
    paddingVertical: 9,
    maxWidth: 160,
  },
  sectionTitle: {
    marginTop: 18,
    marginBottom: 10,
    fontSize: 17,
    fontWeight: fw('800'),
    fontFamily: APP_FONT_FAMILY,
    letterSpacing: -0.2,
  },
  sectionHead: {
    marginTop: 18,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  viewAll: {
    color: C.brand,
    fontWeight: fw('700'),
    fontSize: 13,
    fontFamily: APP_FONT_FAMILY,
  },
  card: {
    borderRadius: 22,
    paddingHorizontal: 14,
    paddingVertical: 12,
    ...Platform.select({
      ios: {
        shadowColor: '#D4B8AE',
        shadowOpacity: 0.18,
        shadowRadius: 14,
        shadowOffset: { width: 0, height: 5 },
      },
      android: { elevation: 3 },
    }),
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: fw('800'),
    fontFamily: APP_FONT_FAMILY,
    letterSpacing: -0.2,
    marginBottom: 12,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 4,
  },
  resetBtn: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  resetBtnText: {
    fontSize: 12,
    fontWeight: fw('700'),
    fontFamily: APP_FONT_FAMILY,
  },
  filterHint: {
    fontSize: 11,
    fontWeight: fw('500'),
    fontFamily: APP_FONT_FAMILY,
    marginBottom: 10,
    lineHeight: 15,
  },
  moreToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 4,
    marginBottom: 2,
  },
  moreToggleText: {
    flex: 1,
    fontSize: 12,
    fontWeight: fw('700'),
    fontFamily: APP_FONT_FAMILY,
  },
  breakLayout: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  pieCol: {
    width: 150,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 2,
  },
  pieCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    maxWidth: 86,
  },
  pieCenterLabel: {
    fontSize: 10,
    fontWeight: fw('600'),
    fontFamily: APP_FONT_FAMILY,
  },
  catCol: {
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  catRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },
  catIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  catTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 4,
  },
  catName: {
    flex: 1,
    fontWeight: fw('700'),
    fontSize: 12,
    fontFamily: APP_FONT_FAMILY,
  },
  catPct: {
    fontSize: 11,
    fontWeight: fw('600'),
    fontFamily: APP_FONT_FAMILY,
  },
  barTrack: {
    height: 5,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 3,
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  txIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txTitle: {
    fontWeight: fw('700'),
    fontSize: 14,
    fontFamily: APP_FONT_FAMILY,
  },
});
