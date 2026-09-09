import FontAwesome from '@expo/vector-icons/FontAwesome';
import {
  format,
  isSameDay,
  isSameMonth,
  isSameWeek,
  startOfDay,
  startOfMonth,
} from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image,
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
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { getCategoryColor, getCategoryIcon } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { APP_FONT_FAMILY } from '@/constants/Typography';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { listAccounts, savingsFlagMap } from '@/lib/accounts';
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
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import {
  clampStatsCursor,
  shiftCustomRange,
  shiftStatsCursor,
  statsPeriodBounds,
  statsRangeKey,
  type StatsPeriod,
} from '@/lib/statsRange';
import { useWeekStart } from '@/lib/weekStart';
import type { Expense } from '@/types/expense';

type MoneyTab = 'expenses' | 'income' | 'both';

const STATS_HEADER_LIGHT = require('../../assets/images/stats-header.webp');
const STATS_HEADER_DARK = require('../../assets/images/stats-header-dark.webp');

/** Tokens matched to the approved Stats mock (Loans-adjacent). */
const C = {
  page: '#FFF9F5',
  title: '#E64A19',
  subtitle: '#C49A8A',
  brand: '#FF5B3D',
  card: '#FFFFFF',
  ink: '#1A1D26',
  muted: '#8B90A0',
  chipIdle: '#F3EEEA',
};

function sortNewest(rows: Expense[]) {
  return [...rows].sort((a, b) => {
    if (a.spent_at !== b.spent_at) return b.spent_at.localeCompare(a.spent_at);
    return b.created_at.localeCompare(a.created_at);
  });
}

function fw(weight: '400' | '500' | '600' | '700' | '800') {
  return weight;
}

export default function SummaryScreen() {
  const scheme = useColorScheme();
  const colors = Colors[scheme];
  const isLight = scheme === 'light';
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
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>(cachedAccounts ?? []);
  const [accountNames, setAccountNames] = useState<Record<string, string>>(() =>
    cachedAccounts ? Object.fromEntries(cachedAccounts.map((a) => [a.id, a.name])) : {}
  );
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(cachedRange === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  /** Donut slice filter — null means show everything. */
  const [chartFilter, setChartFilter] = useState<{
    kind: 'income' | 'expense';
    baseCategory: string;
    label: string;
  } | null>(null);
  const [moreCatsOpen, setMoreCatsOpen] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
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
      if (cachedRows) {
        setExpenses(cachedRows);
        setDataRange(key);
      }

      const [data, previous, accountList] = await Promise.all([
        listExpensesInRange(start, end),
        listExpensesInRange(prevStart, prevEnd).catch(() => [] as Expense[]),
        listAccounts().catch(() => []),
      ]);
      setExpenses(data);
      setDataRange(key);
      setCompareRows(previous);
      setAccounts(accountList.map((a) => ({ id: a.id, name: a.name })));
      setAccountNames(Object.fromEntries(accountList.map((a) => [a.id, a.name])));
      setSavingsIds(savingsFlagMap(accountList));
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user, period, cursor, weekStartsOn, customStart, customEnd]);

  useEffect(() => {
    setExpenses([]);
    setCompareRows([]);
    setAccounts([]);
    setAccountNames({});
    setDataRange(null);
    setError(null);
    setLoading(true);
    if (user) void load();
  }, [user?.id, isGuest]);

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
    if (prevTotal === 0) return null;
    return ((periodTotal - prevTotal) / Math.abs(prevTotal)) * 100;
  }, [prevTotal, periodTotal]);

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
      }));
    }
    if (tab === 'both') {
      const spend = groupByCategory(viewExpenses).map((item) => ({
        ...item,
        kind: 'expense' as const,
        label: item.category,
      }));
      const income = groupIncomeByCategory(viewExpenses).map((item) => ({
        ...item,
        kind: 'income' as const,
        label: item.category,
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

  const breakdownTotal = breakdown.reduce((sum, item) => sum + item.total, 0);
  const topCats = useMemo(() => breakdown.slice(0, 4), [breakdown]);
  const moreCats = useMemo(() => breakdown.slice(4), [breakdown]);

  /** Every category gets its own donut slice (no grey “Other” bucket). */
  const pieSlices = breakdown;

  function colorForSlice(item: {
    kind: 'income' | 'expense';
    category: string;
    baseCategory?: string;
  }) {
    const base =
      'baseCategory' in item && item.baseCategory
        ? item.baseCategory
        : item.category.replace(/ · In$/, '');
    return getCategoryColor(base);
  }

  const pieData = useMemo(
    () =>
      pieSlices.map((item) => {
        const base =
          'baseCategory' in item && item.baseCategory
            ? item.baseCategory
            : item.category.replace(/ · In$/, '');
        const color = colorForSlice(item);
        const selected =
          chartFilter != null &&
          chartFilter.kind === item.kind &&
          chartFilter.baseCategory === base;
        return {
          value: Math.max(item.total, 0.01),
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pieSlices, chartFilter]
  );

  const filteredBreakdown = useMemo(() => {
    if (!chartFilter) return breakdown;
    return breakdown.filter((item) => {
      const base =
        'baseCategory' in item && item.baseCategory ? item.baseCategory : item.category;
      return item.kind === chartFilter.kind && base === chartFilter.baseCategory;
    });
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
      if (tx.category !== chartFilter.baseCategory) return false;
      if (chartFilter.kind === 'income') return incomeTotalOf(tx) > 0;
      return spendTotalOf(tx) > 0;
    });
  }, [allTransactions, chartFilter]);

  const transactions = filteredTransactions.slice(0, chartFilter ? 12 : 3);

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
    if (period === 'weekly') {
      return `${format(bounds.start, 'MMM d')} – ${format(bounds.end, 'MMM d')}`;
    }
    if (period === 'custom') {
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
      const filename = `Expense-Tracker-Stats-${format(new Date(), 'd-MMM-yyyy')}.pdf`;
      await exportStatsStatementPdf(
        viewExpenses,
        {
          accountHolder: user?.email?.split('@')[0] || 'Account holder',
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

  if (loading) return <LoadingView />;

  const topPad = Math.max(insets.top, Platform.OS === 'web' ? 16 : 10);
  // Reserve room for compare pill + Both "In / Out" so they never sit under the filter sheet.
  const heroExtra = (comparePct != null ? 34 : 0) + (tab === 'both' ? 40 : 0);
  const heroH = 208 + topPad + heroExtra;
  const sky = isLight ? '#FFF6F0' : '#12141C';
  const totalLabel =
    tab === 'income'
      ? t('stats.totalIncome')
      : tab === 'both'
        ? t('stats.net')
        : t('stats.totalSpending');
  const amountColor = isLight ? C.title : '#FF8A65';
  const incomeGreen = colors.success;
  const expenseRed = isLight ? '#E4564A' : colors.danger;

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
              load();
            }}
            tintColor={C.brand}
          />
        }>
        {/* —— Header banner (clean dunes art; copy on the left) —— */}
        <View style={{ height: heroH, overflow: 'hidden', backgroundColor: sky }}>
          <Image
            source={isLight ? STATS_HEADER_LIGHT : STATS_HEADER_DARK}
            style={styles.headerBanner}
            resizeMode="cover"
          />

          <View
            style={[
              styles.headerRow,
              {
                paddingTop: topPad + 4,
                paddingBottom: 52 + (tab === 'both' ? 12 : 0) + (comparePct != null ? 4 : 0),
              },
            ]}>
            <View style={styles.headerCopy}>
              <Text style={[styles.title, !isLight && { color: '#FF8A65' }]}>
                {t('stats.title')}
              </Text>
              <Text style={[styles.subtitle, !isLight && { color: 'rgba(255,200,180,0.75)' }]}>
                {t('stats.subtitle')}
              </Text>

              <Text
                style={[
                  styles.heroTotalLabel,
                  { color: isLight ? 'rgba(230,74,25,0.9)' : 'rgba(255,255,255,0.85)' },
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
                        ? 'rgba(255,255,255,0.92)'
                        : 'rgba(28,32,48,0.88)',
                    },
                  ]}>
                  <FontAwesome
                    name={comparePct >= 0 ? 'arrow-up' : 'arrow-down'}
                    size={10}
                    color={compareGood ? '#2E7D32' : '#C62828'}
                  />
                  <Text
                    style={[
                      styles.heroCompareText,
                      { color: compareGood ? '#2E7D32' : '#C62828' },
                    ]}>
                    {`${comparePct >= 0 ? '+' : ''}${comparePct.toFixed(0)}% ${compareVsLabel}`}
                  </Text>
                </View>
              ) : null}
              {tab === 'both' ? (
                <Text
                  style={[
                    styles.heroMix,
                    { color: isLight ? 'rgba(230,74,25,0.85)' : 'rgba(255,255,255,0.8)' },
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
                accessibilityLabel="Download PDF"
                style={[styles.docBtn, { backgroundColor: cardBg }]}>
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
                    <Text
                      style={[
                        styles.segLabel,
                        { color: active ? '#fff' : ink },
                      ]}>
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
                  style={[styles.resetBtn, { backgroundColor: isLight ? '#F3EEEA' : colors.backgroundAlt }]}>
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
                        <Text style={[styles.pieCenterLabel, { color: muted }]}>
                          {tab === 'both' ? t('stats.net') : 'Total'}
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
                    const scopeTotal = chartFilter
                      ? filteredBreakdown.reduce((s, i) => s + i.total, 0)
                      : breakdownTotal;
                    const pct = scopeTotal > 0 ? (item.total / scopeTotal) * 100 : 0;
                    const base =
                      'baseCategory' in item && item.baseCategory
                        ? item.baseCategory
                        : item.category;
                    const color = getCategoryColor(base);
                    const amountTint = item.kind === 'income' ? incomeGreen : expenseRed;
                    return (
                      <Pressable
                        key={`${item.kind}-${item.category}-${index}`}
                        onPress={() =>
                          setChartFilter({
                            kind: item.kind,
                            baseCategory: base,
                            label: item.category,
                          })
                        }
                        style={styles.catRow}>
                        <View style={[styles.catIcon, { backgroundColor: color + '22' }]}>
                          <FontAwesome
                            name={getCategoryIcon(base)}
                            size={12}
                            color={color}
                          />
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
                                  width: `${Math.max(4, Math.round(pct))}%`,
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
                            const base =
                              'baseCategory' in item && item.baseCategory
                                ? item.baseCategory
                                : item.category;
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
                                        backgroundColor: isLight
                                          ? '#F0EBE7'
                                          : colors.border,
                                      },
                                    ]}>
                                    <View
                                      style={[
                                        styles.barFill,
                                        {
                                          width: `${Math.max(4, Math.round(pct))}%`,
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

          {/* —— Transactions —— */}
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionTitle, { color: ink, marginTop: 0, marginBottom: 0 }]}>
              {t('stats.transactions')}
            </Text>
            {filteredTransactions.length > 0 ? (
              <Pressable onPress={() => router.push('/transactions' as never)} hitSlop={8}>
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
                const amount =
                  tab === 'income'
                    ? incomeTotalOf(item)
                    : tab === 'both'
                      ? incomeTotalOf(item) > 0
                        ? incomeTotalOf(item)
                        : spendTotalOf(item)
                      : spendTotalOf(item);
                const moneyIn = tab === 'income' || (tab === 'both' && incomeTotalOf(item) > 0);
                const catColor = getCategoryColor(item.category);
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
                        {format(new Date(item.spent_at + 'T12:00:00'), 'MMM d · h:mm a')}
                      </Text>
                    </View>
                    <MoneyFigure
                      amount={amount}
                      symbol={symbol}
                      color={moneyIn ? incomeGreen : expenseRed}
                      size={14}
                      prefix={moneyIn ? '+' : '- '}
                    />
                    <FontAwesome name="chevron-right" size={11} color="#C4B8B2" style={{ marginLeft: 6 }} />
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
  headerBanner: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    zIndex: 2,
  },
  headerCopy: {
    flex: 1,
    paddingRight: 96,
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
    fontWeight: fw('600'),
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
    maxWidth: 90,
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
