import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { endOfMonth, format, startOfMonth, subDays, subMonths } from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BouncePressable, FadeInView, PopInView, SlideUpView } from '@/components/Motion';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { formatTimeDisplay } from '@/components/TimeField';
import { CATEGORIES, getCategoryColor, getCategoryIcon } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { getMonthlyBudget, processRecurringForCurrentMonth } from '@/lib/budgets';
import { useCurrency } from '@/lib/currency';
import { getPeriodTotals, listExpensesInRange } from '@/lib/expenses';
import { syncOfflineDrafts } from '@/lib/offline';
import { ensureProfile, friendlyDbError } from '@/lib/profiles';
import type { Expense } from '@/types/expense';

function relativeDate(spentAt: string) {
  const today = format(new Date(), 'yyyy-MM-dd');
  const yesterday = format(subDays(new Date(), 1), 'yyyy-MM-dd');
  if (spentAt === today) return 'Today';
  if (spentAt === yesterday) return 'Yesterday';
  return format(new Date(spentAt + 'T12:00:00'), 'MMM d');
}

function formatTimeShort(spentTime: string) {
  try {
    return formatTimeDisplay(spentTime.slice(0, 5));
  } catch {
    return spentTime.slice(0, 5);
  }
}

export default function HomeScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { session, user } = useAuth();
  const { formatMoney } = useCurrency();
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [budgetAmount, setBudgetAmount] = useState<number | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fabOpen, setFabOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const hasLoadedOnce = useRef(false);

  const load = useCallback(
    async (opts?: { soft?: boolean }) => {
      if (!session || !user) return;
      const soft = opts?.soft || hasLoadedOnce.current;
      try {
        setError(null);
        if (!soft) setLoading(true);

        const now = new Date();
        const rangeStart = format(startOfMonth(subMonths(now, 1)), 'yyyy-MM-dd');
        const rangeEnd = format(endOfMonth(now), 'yyyy-MM-dd');

        const [rangeRows, budget, profile] = await Promise.all([
          listExpensesInRange(rangeStart, rangeEnd),
          getMonthlyBudget(user.id).catch(() => null),
          ensureProfile(user.id).catch(() => null),
        ]);

        const sorted = [...rangeRows].sort((a, b) => {
          if (a.spent_at === b.spent_at) return b.created_at.localeCompare(a.created_at);
          return b.spent_at.localeCompare(a.spent_at);
        });

        setExpenses(sorted);
        setBudgetAmount(budget?.amount ?? null);
        setDisplayName(profile?.display_name?.trim() || '');
        hasLoadedOnce.current = true;
        setLoading(false);
        setRefreshing(false);

        void processRecurringForCurrentMonth(user.id).catch(() => undefined);
        void syncOfflineDrafts(user.id).catch(() => undefined);
      } catch (err) {
        setError(friendlyDbError(err));
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session, user]
  );

  useFocusEffect(
    useCallback(() => {
      load({ soft: true });
    }, [load])
  );

  const totals = getPeriodTotals(expenses);
  const balance = totals.monthBalance;

  const recent = expenses
    .filter((e) => e.type !== 'transfer')
    .filter((e) => (selectedCategory ? e.category === selectedCategory : true))
    .slice(0, 12);

  const greetingName = displayName || user?.email?.split('@')[0] || 'there';
  const greeting = greetingName.charAt(0).toUpperCase() + greetingName.slice(1);

  if (loading && !hasLoadedOnce.current) {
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
              load({ soft: true });
            }}
            tintColor="#fff"
          />
        }>
        <FadeInView>
          <LinearGradient
            colors={[colors.gradientFrom, colors.gradientTo]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.hero}>
            <View style={styles.heroTop}>
              <Text style={styles.hey}>Hey {greeting}</Text>
              <BouncePressable
                onPress={() => router.push('/search')}
                style={styles.heroIconBtn}>
                <FontAwesome name="search" size={16} color="#fff" />
              </BouncePressable>
            </View>
            <Text style={styles.balanceLabel}>Your balance</Text>
            <Text style={styles.balanceValue}>{formatMoney(balance)}</Text>
            {budgetAmount ? (
              <Text style={styles.budgetHint}>
                Budget {formatMoney(budgetAmount)} · spent {formatMoney(totals.month)}
              </Text>
            ) : null}
          </LinearGradient>
        </FadeInView>

        <SlideUpView delay={30}>
          <View
            style={[
              styles.overviewCard,
              {
                backgroundColor: colors.card,
                shadowColor: '#1A1D26',
              },
            ]}>
            <View style={styles.overviewCol}>
              <View style={styles.overviewHead}>
                <View style={[styles.overviewBadge, { backgroundColor: '#EAF9F0' }]}>
                  <FontAwesome name="arrow-up" size={11} color={colors.success} />
                </View>
                <Text style={[styles.overviewLabel, { color: colors.success }]}>Income</Text>
              </View>
              <Text style={[styles.overviewValue, { color: colors.text }]}>
                {formatMoney(totals.monthIncome)}
              </Text>
            </View>
            <View style={[styles.overviewDivider, { backgroundColor: colors.border }]} />
            <View style={styles.overviewCol}>
              <View style={styles.overviewHead}>
                <View style={[styles.overviewBadge, { backgroundColor: colors.primarySoft }]}>
                  <FontAwesome name="arrow-down" size={11} color={colors.primary} />
                </View>
                <Text style={[styles.overviewLabel, { color: colors.primary }]}>Expenses</Text>
              </View>
              <Text style={[styles.overviewValue, { color: colors.text }]}>
                {formatMoney(totals.month)}
              </Text>
            </View>
          </View>
        </SlideUpView>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pills}>
          <Pressable
            onPress={() => setSelectedCategory(null)}
            style={[
              styles.pill,
              {
                borderColor: !selectedCategory ? colors.primary : colors.border,
                backgroundColor: !selectedCategory ? colors.primarySoft : colors.card,
              },
            ]}>
            <Text
              style={{
                color: !selectedCategory ? colors.primary : colors.textMuted,
                fontWeight: '700',
                fontSize: 13,
              }}>
              All
            </Text>
          </Pressable>
          {CATEGORIES.filter((c) => c !== 'Salary').map((cat) => {
            const active = selectedCategory === cat;
            return (
              <Pressable
                key={cat}
                onPress={() => setSelectedCategory(active ? null : cat)}
                style={[
                  styles.pill,
                  {
                    borderColor: active ? colors.primary : colors.primary + '55',
                    backgroundColor: active ? colors.primarySoft : colors.card,
                  },
                ]}>
                <FontAwesome
                  name={getCategoryIcon(cat)}
                  size={12}
                  color={active ? colors.primary : colors.textMuted}
                />
                <Text
                  style={{
                    color: active ? colors.primary : colors.text,
                    fontWeight: '600',
                    fontSize: 13,
                  }}>
                  {cat}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.sectionHead}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Latest Transactions</Text>
          <Pressable onPress={() => router.push('/search')}>
            <Text style={{ color: colors.primary, fontWeight: '700' }}>See all</Text>
          </Pressable>
        </View>

        <ErrorText message={error} />

        <View style={[styles.txCard, { backgroundColor: colors.card }]}>
          {recent.length === 0 ? (
            <EmptyState
              title="No transactions yet"
              body="Tap + to add your first expense or income."
            />
          ) : (
            recent.map((expense, index) => {
              const isIncome = expense.type === 'income';
              const catColor = getCategoryColor(expense.category);
              return (
                <SlideUpView key={expense.id} index={Math.min(index, 6)} delay={60}>
                  <BouncePressable
                    onPress={() =>
                      router.push({
                        pathname: '/expense-form',
                        params: { id: expense.id },
                      })
                    }
                    style={[
                      styles.txRow,
                      index < recent.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.border,
                      },
                    ]}>
                    <View style={[styles.txIcon, { backgroundColor: catColor + '22' }]}>
                      <FontAwesome
                        name={getCategoryIcon(expense.category)}
                        size={16}
                        color={catColor}
                      />
                    </View>
                    <View style={styles.txMeta}>
                      <Text style={[styles.txTitle, { color: colors.text }]} numberOfLines={1}>
                        {expense.note?.trim() || expense.category}
                      </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                          {relativeDate(expense.spent_at)}
                          {expense.spent_time ? ` · ${formatTimeShort(expense.spent_time)}` : ''}
                        </Text>
                    </View>
                    <Text
                      style={{
                        color: isIncome ? colors.success : colors.danger,
                        fontWeight: '800',
                        fontSize: 15,
                      }}>
                      {isIncome ? '+' : '-'}
                      {formatMoney(expense.amount)}
                    </Text>
                  </BouncePressable>
                </SlideUpView>
              );
            })
          )}
        </View>
      </ScrollView>

      <Modal visible={fabOpen} transparent animationType="fade" onRequestClose={() => setFabOpen(false)}>
        <Pressable style={styles.fabBackdrop} onPress={() => setFabOpen(false)}>
          <PopInView>
            <View style={[styles.fabMenu, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <BouncePressable
                onPress={() => {
                  setFabOpen(false);
                  router.push({ pathname: '/expense-form', params: { type: 'expense' } });
                }}
                style={styles.fabMenuItem}>
                <FontAwesome name="minus-circle" size={18} color={colors.primary} />
                <Text style={{ color: colors.text, fontWeight: '600' }}>Add expense</Text>
              </BouncePressable>
              <BouncePressable
                onPress={() => {
                  setFabOpen(false);
                  router.push({ pathname: '/expense-form', params: { type: 'income' } });
                }}
                style={styles.fabMenuItem}>
                <FontAwesome name="plus-circle" size={18} color={colors.success} />
                <Text style={{ color: colors.text, fontWeight: '600' }}>Add income</Text>
              </BouncePressable>
              <BouncePressable
                onPress={() => {
                  setFabOpen(false);
                  router.push('/goals');
                }}
                style={styles.fabMenuItem}>
                <FontAwesome name="flag" size={18} color={colors.info} />
                <Text style={{ color: colors.text, fontWeight: '600' }}>Goals</Text>
              </BouncePressable>
            </View>
          </PopInView>
        </Pressable>
      </Modal>

      <BouncePressable onPress={() => setFabOpen(true)} style={styles.fabWrap}>
        <LinearGradient colors={[colors.gradientFrom, colors.gradientTo]} style={styles.fab}>
          <FontAwesome name="plus" size={26} color="#fff" />
        </LinearGradient>
      </BouncePressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 120 },
  hero: {
    paddingTop: 54,
    paddingHorizontal: 22,
    paddingBottom: 56,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 28,
  },
  hey: { color: '#fff', fontSize: 28, fontWeight: '800' },
  heroIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  balanceLabel: {
    color: 'rgba(255,255,255,0.88)',
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '600',
  },
  balanceValue: {
    color: '#fff',
    textAlign: 'center',
    fontSize: 42,
    fontWeight: '800',
    marginTop: 6,
    letterSpacing: -0.8,
  },
  budgetHint: {
    color: 'rgba(255,255,255,0.8)',
    textAlign: 'center',
    marginTop: 8,
    fontSize: 12,
  },
  overviewCard: {
    marginTop: -36,
    marginHorizontal: 20,
    borderRadius: 22,
    paddingVertical: 18,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    elevation: 8,
    shadowOpacity: 0.1,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  overviewCol: { flex: 1, paddingHorizontal: 14 },
  overviewDivider: { width: 1, height: 44 },
  overviewHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  overviewBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overviewLabel: { fontSize: 13, fontWeight: '700' },
  overviewValue: { fontSize: 20, fontWeight: '800' },
  pills: { gap: 8, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1.5,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  sectionHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginTop: 16,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 18, fontWeight: '800' },
  txCard: {
    marginHorizontal: 20,
    borderRadius: 22,
    paddingHorizontal: 14,
    paddingVertical: 4,
    marginBottom: 8,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
  },
  txIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txMeta: { flex: 1 },
  txTitle: { fontSize: 15, fontWeight: '700', marginBottom: 2 },
  fabWrap: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 16,
    zIndex: 20,
  },
  fab: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#FF6B5B',
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  fabBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'flex-end',
    padding: 20,
    paddingBottom: 100,
  },
  fabMenu: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 8,
    gap: 2,
  },
  fabMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
  },
});
