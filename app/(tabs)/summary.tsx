import FontAwesome from '@expo/vector-icons/FontAwesome';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subMonths,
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
import { BarChart, LineChart } from 'react-native-gifted-charts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatMonthLabel } from '@/components/AuthGate';
import { formatTimeDisplay } from '@/components/TimeField';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { BANK_FEE, getCategoryColor, getCategoryIcon } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { listAccounts, savingsFlagMap } from '@/lib/accounts';
import {
  displayedTxAmount,
  feeAmountOf,
  formatTransactionDescription,
  incomeTotalOf,
  listExpensesInRange,
  onlyExpenses,
  onlyIncome,
  peekCachedExpensesInRange,
  spendTotalOf,
} from '@/lib/expenses';
import { ensureProfile, friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import type { Expense } from '@/types/expense';

type Period = 'daily' | 'weekly' | 'monthly';
type TabType = 'income' | 'expenses';

function rowsForTab(expenses: Expense[], tab: TabType) {
  return tab === 'income' ? onlyIncome(expenses) : onlyExpenses(expenses);
}

function hourFromExpense(item: Expense): number {
  const raw = item.spent_time?.slice(0, 5);
  if (raw && /^\d{1,2}:\d{2}$/.test(raw)) {
    return Math.min(23, Math.max(0, Number(raw.split(':')[0])));
  }
  // Fallback: spread unknown times into midday so they still appear
  return 12;
}

function formatHourLabel(hour: number): string {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  return format(date, 'ha').toLowerCase();
}

function rowImpact(item: Expense, tab: TabType) {
  return tab === 'income' ? incomeTotalOf(item) : spendTotalOf(item);
}

function groupByCategory(rows: Expense[], tab: TabType) {
  const map = new Map<string, number>();
  for (const item of rows) {
    if (tab === 'income') {
      map.set(item.category, (map.get(item.category) ?? 0) + incomeTotalOf(item));
    } else {
      map.set(item.category, (map.get(item.category) ?? 0) + Number(item.amount));
      const fee = feeAmountOf(item);
      if (fee > 0 && item.category !== BANK_FEE) {
        map.set(BANK_FEE, (map.get(BANK_FEE) ?? 0) + fee);
      }
    }
  }
  return Array.from(map.entries())
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);
}

function sortByTimeDesc(rows: Expense[]) {
  return [...rows].sort((a, b) => {
    const ta = a.spent_time?.slice(0, 5) || '00:00';
    const tb = b.spent_time?.slice(0, 5) || '00:00';
    if (ta === tb) return b.created_at.localeCompare(a.created_at);
    return tb.localeCompare(ta);
  });
}

export default function SummaryScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session, user } = useAuth();
  const { formatMoney, currency } = useCurrency();

  const [period, setPeriod] = useState<Period>('daily');
  const [tab, setTab] = useState<TabType>('expenses');
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const todayKey = format(startOfDay(new Date()), 'yyyy-MM-dd');
  const cachedToday = peekCachedExpensesInRange(todayKey, todayKey);
  const cachedAccounts = cacheGet<{ id: string; name: string }[]>('accounts:false');
  const [expenses, setExpenses] = useState<Expense[]>(cachedToday ?? []);
  const [accountNames, setAccountNames] = useState<Record<string, string>>(() =>
    cachedAccounts ? Object.fromEntries(cachedAccounts.map((a) => [a.id, a.name])) : {}
  );
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(cachedToday === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [focusLabel, setFocusLabel] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    try {
      setError(null);
      const now = new Date();
      let start: string;
      let end: string;

      if (period === 'daily') {
        start = format(startOfDay(now), 'yyyy-MM-dd');
        end = start;
      } else if (period === 'weekly') {
        start = format(startOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
        end = format(endOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
      } else {
        start = format(startOfMonth(month), 'yyyy-MM-dd');
        end = format(endOfMonth(month), 'yyyy-MM-dd');
      }

      const cachedRows = peekCachedExpensesInRange(start, end);
      if (cachedRows) setExpenses(cachedRows);
      const cachedAccts = cacheGet<{ id: string; name: string }[]>('accounts:false');
      if (cachedAccts) {
        setAccountNames(Object.fromEntries(cachedAccts.map((a) => [a.id, a.name])));
      }

      const [data, accounts] = await Promise.all([
        listExpensesInRange(start, end),
        listAccounts().catch(() => []),
      ]);
      setExpenses(data);
      setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
      setSavingsIds(savingsFlagMap(accounts));
      setFocusLabel(null);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [session, period, month]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const filteredRows = useMemo(() => rowsForTab(expenses, tab), [expenses, tab]);
  const periodTotal = useMemo(
    () => filteredRows.reduce((sum, item) => sum + rowImpact(item, tab), 0),
    [filteredRows, tab]
  );
  const breakdown = useMemo(() => groupByCategory(filteredRows, tab), [filteredRows, tab]);
  const breakdownTotal = useMemo(
    () => breakdown.reduce((sum, item) => sum + item.total, 0),
    [breakdown]
  );

  const periodSubtitle = useMemo(() => {
    if (period === 'daily') return format(new Date(), 'EEEE, MMM d');
    if (period === 'weekly') {
      const start = startOfWeek(new Date(), { weekStartsOn: 1 });
      const end = endOfWeek(new Date(), { weekStartsOn: 1 });
      return `${format(start, 'MMM d')} – ${format(end, 'MMM d')}`;
    }
    return formatMonthLabel(month);
  }, [period, month]);

  const chartPoints = useMemo(() => {
    if (period === 'daily') {
      const totals = new Array(24).fill(0) as number[];
      for (const item of filteredRows) {
        totals[hourFromExpense(item)] += rowImpact(item, tab);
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
      const points: { label: string; value: number; frontColor?: string; meta?: string }[] = [];
      for (let h = first; h <= last; h += 1) {
        points.push({
          label: h % 2 === 0 ? formatHourLabel(h) : '',
          value: totals[h],
          frontColor: colors.primary,
          meta: formatHourLabel(h),
        });
      }
      return points;
    }

    if (period === 'weekly') {
      const start = startOfWeek(new Date(), { weekStartsOn: 1 });
      const end = endOfWeek(new Date(), { weekStartsOn: 1 });
      const totals = new Map<string, number>();
      for (const item of filteredRows) {
        totals.set(item.spent_at, (totals.get(item.spent_at) ?? 0) + rowImpact(item, tab));
      }
      return eachDayOfInterval({ start, end }).map((day) => {
        const key = format(day, 'yyyy-MM-dd');
        return {
          label: format(day, 'EEE'),
          value: totals.get(key) ?? 0,
          frontColor: colors.primary,
          meta: format(day, 'EEE'),
        };
      });
    }

    const start = startOfMonth(month);
    const end = endOfMonth(month);
    const totals = new Map<string, number>();
    for (const item of filteredRows) {
      totals.set(item.spent_at, (totals.get(item.spent_at) ?? 0) + rowImpact(item, tab));
    }
    return eachDayOfInterval({ start, end }).map((day) => {
      const key = format(day, 'yyyy-MM-dd');
      const d = day.getDate();
      const showLabel = d === 1 || d % 5 === 0 || d === end.getDate();
      return {
        label: showLabel ? String(d) : '',
        value: totals.get(key) ?? 0,
        meta: format(day, 'MMM d'),
      };
    });
  }, [filteredRows, period, month, colors.primary, tab]);

  const insights = useMemo(() => {
    const top = breakdown[0];
    const biggest = filteredRows.reduce<Expense | null>((best, row) => {
      if (!best || rowImpact(row, tab) > rowImpact(best, tab)) return row;
      return best;
    }, null);

    let averageLabel = 'Average';
    let averageValue = 0;
    if (period === 'daily') {
      averageLabel = 'Per hour';
      const activeHours = chartPoints.filter((p) => p.value > 0).length || 1;
      averageValue = periodTotal / activeHours;
    } else if (period === 'weekly') {
      averageLabel = 'Per day';
      averageValue = periodTotal / 7;
    } else {
      averageLabel = 'Per day';
      const days = endOfMonth(month).getDate();
      averageValue = periodTotal / Math.max(days, 1);
    }

    return {
      topCategory: top?.category ?? '—',
      topAmount: top?.total ?? 0,
      averageLabel,
      averageValue,
      biggestAmount: biggest ? rowImpact(biggest, tab) : 0,
      biggestLabel: biggest
        ? formatTransactionDescription(biggest, accountNames, savingsIds)
        : '—',
    };
  }, [breakdown, filteredRows, period, periodTotal, chartPoints, month, accountNames, savingsIds, tab]);

  const timeline = useMemo(
    () => (period === 'daily' ? sortByTimeDesc(filteredRows) : []),
    [period, filteredRows]
  );

  const chartWidth = Dimensions.get('window').width - 56;
  const hasData = filteredRows.length > 0;
  const chartColor = tab === 'income' ? colors.success : colors.primary;

  async function onExport() {
    setExporting(true);
    try {
      const [profile, accounts] = await Promise.all([
        user ? ensureProfile(user.id).catch(() => null) : Promise.resolve(null),
        listAccounts().catch(() => []),
      ]);
      const accountNames = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
      const holder =
        profile?.display_name?.trim() ||
        user?.email?.split('@')[0] ||
        'Account holder';

      const { exportStatsStatementPdf } = await import('@/lib/statementPdf');
      const filename =
        period === 'daily'
          ? `Expense-Tracker-Statement-${format(new Date(), 'd-MMM-yyyy')}.pdf`
          : period === 'weekly'
            ? `Expense-Tracker-Statement-${format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'd-MMM')}-to-${format(endOfWeek(new Date(), { weekStartsOn: 1 }), 'd-MMM-yyyy')}.pdf`
            : `Expense-Tracker-Statement-${format(month, 'MMMM-yyyy')}.pdf`;
      await exportStatsStatementPdf(
        expenses,
        {
          accountHolder: holder,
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

  const periodOptions: { key: Period; label: string }[] = [
    { key: 'daily', label: 'Today' },
    { key: 'weekly', label: 'Week' },
    { key: 'monthly', label: 'Month' },
  ];

  if (loading) {
    return <LoadingView />;
  }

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
            tintColor="#fff"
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
            <Pressable
              onPress={onExport}
              disabled={exporting}
              style={styles.exportBtn}
              accessibilityLabel="Download PDF statement">
              <FontAwesome name={exporting ? 'spinner' : 'file-pdf-o'} size={16} color="#fff" />
            </Pressable>
          </View>

          <Text style={styles.totalLabel}>
            Total {tab === 'income' ? 'income' : 'spending'}
          </Text>
          <Text style={styles.totalValue}>{formatMoney(periodTotal)}</Text>
        </LinearGradient>

        <View style={styles.controls}>
          <View style={styles.periodRow}>
            {periodOptions.map((opt) => {
              const active = period === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => setPeriod(opt.key)}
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

          {period === 'monthly' ? (
            <View style={[styles.monthRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Pressable
                onPress={() => setMonth((current) => startOfMonth(subMonths(current, 1)))}
                style={[styles.monthBtn, { backgroundColor: colors.backgroundAlt }]}>
                <FontAwesome name="chevron-left" size={12} color={colors.text} />
              </Pressable>
              <Text style={[styles.monthLabel, { color: colors.text }]}>
                {formatMonthLabel(month)}
              </Text>
              <Pressable
                onPress={() => setMonth((current) => startOfMonth(addMonths(current, 1)))}
                style={[styles.monthBtn, { backgroundColor: colors.backgroundAlt }]}>
                <FontAwesome name="chevron-right" size={12} color={colors.text} />
              </Pressable>
            </View>
          ) : null}

          <View style={styles.tabRow}>
            {(['expenses', 'income'] as const).map((key) => {
              const active = tab === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setTab(key)}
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
                    {key === 'income' ? 'Income' : 'Expenses'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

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
            <Text style={[styles.chartTitle, { color: colors.text }]}>
              {period === 'daily' ? 'By hour' : period === 'weekly' ? 'By day' : 'This month'}
            </Text>
            {focusLabel ? (
              <Text style={[styles.focusHint, { color: colors.primary }]}>{focusLabel}</Text>
            ) : null}
          </View>

          <ErrorText message={error} />

          {!hasData ? (
            <EmptyState
              title={period === 'daily' ? 'Nothing today yet' : 'No data yet'}
              body={
                period === 'daily'
                  ? `Add ${tab === 'income' ? 'income' : 'an expense'} today to see the hourly chart.`
                  : `Add ${tab} for this ${period === 'weekly' ? 'week' : 'month'} to see the chart.`
              }
            />
          ) : period === 'monthly' ? (
            (() => {
              const values = chartPoints.map((p) => p.value);
              const peak = Math.max(...values, 0);
              const chartMax = peak > 0 ? peak * 1.15 : 100;
              const daySpacing = 22;
              const lineWidth = Math.max(chartWidth, chartPoints.length * daySpacing + 40);
              return (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  nestedScrollEnabled>
                  <LineChart
                    data={chartPoints.map((p) => ({
                      value: p.value,
                      label: p.label,
                    }))}
                    width={lineWidth}
                    height={200}
                    maxValue={chartMax}
                    mostNegativeValue={0}
                    spacing={daySpacing}
                    initialSpacing={16}
                    endSpacing={24}
                    curved
                    curvature={0.15}
                    areaChart
                    startFillColor={chartColor}
                    endFillColor={chartColor}
                    startOpacity={0.22}
                    endOpacity={0.02}
                    color={chartColor}
                    thickness={2.5}
                    hideDataPoints={false}
                    dataPointsColor={chartColor}
                    dataPointsRadius={3}
                    focusedDataPointRadius={5}
                    focusEnabled
                    showDataPointOnFocus
                    showStripOnFocus
                    stripColor={chartColor}
                    stripOpacity={0.18}
                    yAxisThickness={0}
                    xAxisThickness={0}
                    yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                    xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                    rulesColor={colors.border}
                    noOfSections={4}
                    isAnimated={false}
                    disableScroll
                    onPress={(item: { value?: number; label?: string }, index: number) => {
                      const point = chartPoints[index];
                      const label = point?.meta || item.label || 'Day';
                      setFocusLabel(
                        `${label}: ${formatMoney(Number(item.value ?? point?.value ?? 0))}`
                      );
                    }}
                  />
                </ScrollView>
              );
            })()
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <BarChart
                data={chartPoints.map((p) => ({
                  ...p,
                  frontColor: chartColor,
                }))}
                width={Math.max(chartWidth, chartPoints.length * (period === 'daily' ? 28 : 44))}
                height={180}
                barWidth={period === 'daily' ? 14 : 22}
                spacing={period === 'daily' ? 10 : 16}
                roundedTop
                roundedBottom
                hideRules={false}
                rulesColor={colors.border}
                yAxisThickness={0}
                xAxisThickness={0}
                yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                noOfSections={4}
                isAnimated={false}
                onPress={(item: { value?: number; label?: string }, index: number) => {
                  const point = chartPoints[index];
                  const display = point?.meta || point?.label || item.label || 'Selected';
                  setFocusLabel(`${display}: ${formatMoney(Number(item.value ?? point?.value ?? 0))}`);
                }}
              />
            </ScrollView>
          )}
        </View>

        {period === 'daily' ? (
          <>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Today’s timeline</Text>
            <View style={[styles.listCard, { backgroundColor: colors.card }]}>
              {timeline.length === 0 ? (
                <EmptyState title="No transactions" body="Today’s timed list will show up here." />
              ) : (
                timeline.map((item, index) => {
                  const isIncome = item.type === 'income';
                  const catColor = getCategoryColor(item.category);
                  const timeLabel = item.spent_time
                    ? formatTimeDisplay(item.spent_time.slice(0, 5))
                    : 'No time';
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() =>
                        router.push({ pathname: '/expense-form', params: { id: item.id } })
                      }
                      style={[
                        styles.txRow,
                        index < timeline.length - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: colors.border,
                        },
                      ]}>
                      <View style={[styles.txIcon, { backgroundColor: catColor + '22' }]}>
                        <FontAwesome name={getCategoryIcon(item.category)} size={15} color={catColor} />
                      </View>
                      <View style={styles.txMeta}>
                        <Text style={[styles.txTitle, { color: colors.text }]} numberOfLines={2}>
                          {formatTransactionDescription(item, accountNames, savingsIds)}
                        </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600' }}>
                          {timeLabel} · {item.category}
                        </Text>
                      </View>
                      <Text
                        style={{
                          color: isIncome ? colors.success : colors.text,
                          fontWeight: '800',
                          fontSize: 15,
                        }}>
                        {isIncome ? '+' : '-'}
                        {formatMoney(displayedTxAmount(item))}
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
        <View style={[styles.listCard, { backgroundColor: colors.card }]}>
          {breakdown.length === 0 ? (
            <EmptyState title="No breakdown" body="Categories appear once you add transactions." />
          ) : (
            breakdown.map((item, index) => {
              const pct = breakdownTotal > 0 ? (item.total / breakdownTotal) * 100 : 0;
              const barColor = tab === 'income' ? colors.success : getCategoryColor(item.category);
              return (
                <View
                  key={item.category}
                  style={[
                    styles.breakdownRow,
                    index < breakdown.length - 1 && {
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
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </View>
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
  controls: {
    marginTop: -18,
    marginHorizontal: 16,
    marginBottom: 8,
    gap: 10,
  },
  periodRow: {
    flexDirection: 'row',
    gap: 8,
  },
  periodPill: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 11,
    alignItems: 'center',
  },
  periodText: { fontWeight: '700', fontSize: 13 },
  periodTextActive: { fontWeight: '800' },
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
  tabRow: { flexDirection: 'row', gap: 8 },
  tabChip: {
    flex: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  tabChipText: { fontWeight: '700', fontSize: 13 },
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
  },
  chartHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  chartTitle: { fontSize: 16, fontWeight: '800' },
  focusHint: { fontSize: 12, fontWeight: '700' },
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
  breakdownTitle: { fontSize: 15, fontWeight: '700' },
  breakdownAmount: { fontSize: 14, fontWeight: '800' },
  barTrack: { height: 8, borderRadius: 999, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999 },
});
