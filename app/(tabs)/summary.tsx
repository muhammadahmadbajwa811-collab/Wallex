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
  subDays,
  subMonths,
} from 'date-fns';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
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
import { LineChart } from 'react-native-gifted-charts';

import { formatMonthLabel } from '@/components/AuthGate';
import { ProgressRing } from '@/components/ProgressRing';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { getCategoryColor } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { exportExpensesCsv } from '@/lib/export';
import {
  groupByCategory,
  listExpensesInRange,
  onlyExpenses,
  onlyIncome,
  sumAmounts,
} from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import type { Expense } from '@/types/expense';

type Period = 'daily' | 'weekly' | 'monthly';
type TabType = 'income' | 'expenses';

function rowsForTab(expenses: Expense[], tab: TabType) {
  return tab === 'income' ? onlyIncome(expenses) : onlyExpenses(expenses);
}

function groupIncomeByCategory(expenses: Expense[]) {
  const map = new Map<string, number>();
  for (const item of onlyIncome(expenses)) {
    map.set(item.category, (map.get(item.category) ?? 0) + Number(item.amount));
  }
  return Array.from(map.entries())
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);
}

function notesForCategory(expenses: Expense[], category: string, tab: TabType) {
  const rows = rowsForTab(expenses, tab).filter((e) => e.category === category);
  const notes = rows
    .map((e) => e.note?.trim())
    .filter((n): n is string => Boolean(n))
    .slice(0, 3);
  if (notes.length) return notes.join(', ');
  return category;
}

function chartPointsForPeriod(
  rows: Expense[],
  period: Period,
  monthDate: Date
): { label: string; value: number }[] {
  const totals = new Map<string, number>();
  for (const item of rows) {
    totals.set(item.spent_at, (totals.get(item.spent_at) ?? 0) + Number(item.amount));
  }

  if (period === 'daily') {
    const end = startOfDay(new Date());
    return Array.from({ length: 7 }, (_, i) => {
      const day = subDays(end, 6 - i);
      const key = format(day, 'yyyy-MM-dd');
      return { label: format(day, 'EEE'), value: totals.get(key) ?? 0 };
    });
  }

  if (period === 'weekly') {
    const start = startOfWeek(new Date(), { weekStartsOn: 1 });
    const end = endOfWeek(new Date(), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end }).map((day) => {
      const key = format(day, 'yyyy-MM-dd');
      return { label: format(day, 'EEE'), value: totals.get(key) ?? 0 };
    });
  }

  const start = startOfMonth(monthDate);
  const end = endOfMonth(monthDate);
  return eachDayOfInterval({ start, end }).map((day) => {
    const key = format(day, 'yyyy-MM-dd');
    return { label: String(day.getDate()), value: totals.get(key) ?? 0 };
  });
}

export default function SummaryScreen() {
  const colors = Colors[useColorScheme()];
  const { session } = useAuth();
  const { formatMoney } = useCurrency();
  const [period, setPeriod] = useState<Period>('weekly');
  const [tab, setTab] = useState<TabType>('expenses');
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    try {
      setError(null);
      const now = new Date();
      let start: string;
      let end: string;

      if (period === 'daily') {
        // Load last 7 days so the line chart has shape; total still uses today rows below.
        start = format(subDays(startOfDay(now), 6), 'yyyy-MM-dd');
        end = format(startOfDay(now), 'yyyy-MM-dd');
      } else if (period === 'weekly') {
        start = format(startOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
        end = format(endOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
      } else {
        start = format(startOfMonth(month), 'yyyy-MM-dd');
        end = format(endOfMonth(month), 'yyyy-MM-dd');
      }

      const data = await listExpensesInRange(start, end);
      setExpenses(data);
      setFocusIndex(null);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [session, period, month]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load])
  );

  const filteredRows = useMemo(() => {
    const rows = rowsForTab(expenses, tab);
    if (period !== 'daily') return rows;
    const today = format(startOfDay(new Date()), 'yyyy-MM-dd');
    return rows.filter((e) => e.spent_at === today);
  }, [expenses, tab, period]);

  const periodTotal = useMemo(() => sumAmounts(filteredRows), [filteredRows]);

  const chartRows = useMemo(() => rowsForTab(expenses, tab), [expenses, tab]);

  const breakdown = useMemo(() => {
    const source = period === 'daily' ? filteredRows : expenses;
    if (tab === 'expenses') return groupByCategory(source);
    return groupIncomeByCategory(source);
  }, [expenses, tab, period, filteredRows]);

  const breakdownTotal = useMemo(
    () => breakdown.reduce((sum, item) => sum + item.total, 0),
    [breakdown]
  );

  const points = useMemo(
    () => chartPointsForPeriod(chartRows, period, month),
    [chartRows, period, month]
  );

  const lineData = useMemo(
    () =>
      points.map((item, index) => ({
        value: item.value,
        label: period === 'monthly' && index % 4 !== 0 ? '' : item.label,
        dataPointText: '',
      })),
    [points, period]
  );

  const chartWidth = Dimensions.get('window').width - 64;
  const exportMonth = period === 'monthly' ? month : startOfMonth(new Date());
  const focused = focusIndex != null ? points[focusIndex] : null;

  async function onExport() {
    setExporting(true);
    try {
      const filename = `expenses-${format(exportMonth, 'yyyy-MM')}.csv`;
      await exportExpensesCsv(expenses, filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }

  const periodOptions: { key: Period; label: string }[] = [
    { key: 'daily', label: 'Daily' },
    { key: 'weekly', label: 'Weekly' },
    { key: 'monthly', label: 'Monthly' },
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
          style={styles.hero}>
          <View style={styles.heroTop}>
            <Text style={styles.heroTitle}>Statistics</Text>
            <Pressable onPress={onExport} disabled={exporting} style={styles.exportBtn}>
              <FontAwesome name="download" size={16} color="#fff" />
            </Pressable>
          </View>

          <View style={styles.periodRow}>
            {periodOptions.map((opt) => {
              const active = period === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => setPeriod(opt.key)}
                  style={[
                    styles.periodPill,
                    active && { backgroundColor: 'rgba(0,0,0,0.22)' },
                  ]}>
                  <Text style={[styles.periodText, active && styles.periodTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {period === 'monthly' ? (
            <View style={styles.monthRow}>
              <Pressable
                onPress={() => setMonth((current) => startOfMonth(subMonths(current, 1)))}
                style={styles.monthBtn}>
                <FontAwesome name="chevron-left" size={12} color="#fff" />
              </Pressable>
              <Text style={styles.monthLabel}>{formatMonthLabel(month)}</Text>
              <Pressable
                onPress={() => setMonth((current) => startOfMonth(addMonths(current, 1)))}
                style={styles.monthBtn}>
                <FontAwesome name="chevron-right" size={12} color="#fff" />
              </Pressable>
            </View>
          ) : null}

          <View style={styles.tabRow}>
            {(['income', 'expenses'] as const).map((key) => {
              const active = tab === key;
              return (
                <Pressable key={key} onPress={() => setTab(key)} style={styles.tabBtn}>
                  <Text style={[styles.tabText, active && styles.tabTextActive]}>
                    {key === 'income' ? 'Income' : 'Expenses'}
                  </Text>
                  {active ? <View style={styles.tabUnderline} /> : <View style={styles.tabSpacer} />}
                </Pressable>
              );
            })}
          </View>
        </LinearGradient>

        <View style={[styles.chartCard, { backgroundColor: colors.card, shadowColor: '#1A1D26' }]}>
          <Text style={[styles.totalLabel, { color: colors.textMuted }]}>
            Total {tab === 'income' ? 'income' : 'expenses'}
          </Text>
          <Text
            style={[
              styles.totalValue,
              { color: tab === 'income' ? colors.success : colors.text },
            ]}>
            {formatMoney(periodTotal)}
          </Text>

          <ErrorText message={error} />

          {filteredRows.length === 0 && period !== 'daily' ? (
            <EmptyState
              title="No data yet"
              body={`Add ${tab} for this ${period} to see the chart.`}
            />
          ) : (
            <View>
              {focused ? (
                <View style={[styles.tooltip, { backgroundColor: colors.primary }]}>
                  <Text style={styles.tooltipText}>
                    {focused.label}: {formatMoney(focused.value)}
                  </Text>
                </View>
              ) : null}
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <LineChart
                  data={lineData}
                  width={Math.max(chartWidth, lineData.length * (period === 'monthly' ? 18 : 42))}
                  height={170}
                  curved
                  areaChart
                  startFillColor={colors.info}
                  endFillColor={colors.card}
                  startOpacity={0.25}
                  endOpacity={0.02}
                  color={colors.info}
                  thickness={3}
                  hideDataPoints={false}
                  dataPointsColor={colors.primary}
                  dataPointsRadius={4}
                  yAxisThickness={0}
                  xAxisThickness={0}
                  yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }}
                  xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 11 }}
                  rulesColor={colors.border}
                  noOfSections={4}
                  isAnimated
                  onPress={(_item: unknown, index: number) => setFocusIndex(index)}
                />
              </ScrollView>
            </View>
          )}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          {tab === 'income' ? 'Income' : 'Expenses'} Breakdown
        </Text>

        {breakdown.length === 0 ? (
          <View style={[styles.breakdownCard, { backgroundColor: colors.card }]}>
            <EmptyState title="Nothing here" body="Breakdown appears once you add transactions." />
          </View>
        ) : (
          <View style={[styles.breakdownCard, { backgroundColor: colors.card }]}>
            {breakdown.map((item, index) => {
              const pct = breakdownTotal > 0 ? (item.total / breakdownTotal) * 100 : 0;
              const ringColor =
                tab === 'income' ? colors.success : getCategoryColor(item.category);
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
                  <ProgressRing
                    percent={pct}
                    color={ringColor}
                    trackColor={colors.border}
                    labelColor={colors.text}
                  />
                  <View style={styles.breakdownMeta}>
                    <Text style={[styles.breakdownTitle, { color: colors.text }]}>
                      {item.category}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>
                      {notesForCategory(expenses, item.category, tab)}
                    </Text>
                  </View>
                  <Text style={[styles.breakdownAmount, { color: colors.info }]}>
                    {formatMoney(item.total)}
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 40 },
  hero: {
    paddingTop: 54,
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 18,
  },
  heroTitle: { color: '#fff', fontSize: 28, fontWeight: '800' },
  exportBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 999,
    padding: 4,
    marginBottom: 14,
  },
  periodPill: {
    flex: 1,
    borderRadius: 999,
    paddingVertical: 10,
    alignItems: 'center',
  },
  periodText: { color: 'rgba(255,255,255,0.8)', fontWeight: '600', fontSize: 13 },
  periodTextActive: { color: '#fff', fontWeight: '800' },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginBottom: 12,
  },
  monthBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthLabel: { color: '#fff', fontWeight: '700', fontSize: 15 },
  tabRow: { flexDirection: 'row', gap: 28, marginTop: 4 },
  tabBtn: { alignItems: 'flex-start' },
  tabText: { color: 'rgba(255,255,255,0.7)', fontWeight: '700', fontSize: 16 },
  tabTextActive: { color: '#fff', fontWeight: '800' },
  tabUnderline: {
    height: 3,
    width: '100%',
    backgroundColor: '#fff',
    borderRadius: 2,
    marginTop: 8,
  },
  tabSpacer: { height: 3, marginTop: 8 },
  chartCard: {
    marginTop: -22,
    marginHorizontal: 16,
    borderRadius: 24,
    padding: 18,
    elevation: 6,
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  totalLabel: { fontSize: 13, fontWeight: '600' },
  totalValue: { fontSize: 34, fontWeight: '800', marginTop: 4, marginBottom: 12 },
  tooltip: {
    alignSelf: 'center',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 8,
  },
  tooltipText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  sectionTitle: {
    marginTop: 22,
    marginBottom: 12,
    marginHorizontal: 20,
    fontSize: 18,
    fontWeight: '800',
  },
  breakdownCard: {
    marginHorizontal: 16,
    borderRadius: 22,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  breakdownMeta: { flex: 1 },
  breakdownTitle: { fontSize: 15, fontWeight: '700', marginBottom: 2 },
  breakdownAmount: { fontSize: 15, fontWeight: '800' },
});
