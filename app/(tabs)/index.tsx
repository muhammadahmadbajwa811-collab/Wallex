import FontAwesome from '@expo/vector-icons/FontAwesome';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import { endOfMonth, format, startOfDay, startOfMonth, startOfWeek, subDays, subMonths } from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BouncePressable, FadeInView, PopInView, SlideUpView } from '@/components/Motion';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { formatTimeDisplay } from '@/components/TimeField';
import { getCategoryColor, getCategoryIcon, isBalanceAdjustmentCategory, isIncomeOnlyCategory, isLoanLedgerCategory, isLoanMoneyInCategory, BANK_FEE } from '@/constants/Categories';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts, savingsFlagMap, splitWallet } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { dailyCapFromStanding, getMonthlyBudget, getStandingBudget, listCategoryBudgets, processRecurringForCurrentMonth } from '@/lib/budgets';
import { budgetSuggestions, effectiveDailyCap, monthPaceHint, suggestionCopy } from '@/lib/budgetInsights';
import { useCurrency } from '@/lib/currency';
import { getPeriodTotals, listExpenses, listExpensesInRange, formatTransactionDescription, displayedTxAmount, feeAmountOf, spendTotalOf, transactionScreen } from '@/lib/expenses';
import { notifyBudgetWarning, refreshMoneyReminders } from '@/lib/notifications';
import { clearOfflineDrafts, listOfflineDrafts, subscribeOfflineSync, syncOfflineDrafts } from '@/lib/offline';
import { ensureProfile, friendlyDbError, getAvatarSignedUrl } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import type { Budget, Expense } from '@/types/expense';
import { showMessage } from '@/lib/uiFeedback';
import { useWeekStart } from '@/lib/weekStart';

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

function groupByDay(rows: Expense[]) {
  const map = new Map<string, Expense[]>();
  for (const row of rows) {
    const key = row.spent_at;
    const list = map.get(key) ?? [];
    list.push(row);
    map.set(key, list);
  }
  return Array.from(map.entries()).map(([date, items]) => ({
    date,
    label: relativeDate(date),
    items,
  }));
}

function sortExpensesNewest(rows: Expense[]) {
  return [...rows].sort((a, b) => {
    if (a.spent_at === b.spent_at) return b.created_at.localeCompare(a.created_at);
    return b.spent_at.localeCompare(a.spent_at);
  });
}

export default function HomeScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { formatMoney } = useCurrency();
  const { weekStartsOn } = useWeekStart();
  const now = new Date();
  const rangeStart = format(startOfMonth(subMonths(now, 1)), 'yyyy-MM-dd');
  const rangeEnd = format(endOfMonth(now), 'yyyy-MM-dd');
  const monthKeyNow = format(now, 'yyyy-MM');
  const cachedExpenses = isGuest
    ? undefined
    : cacheGet<Expense[]>(`expenses:${rangeStart}:${rangeEnd}`);
  const cachedAccounts = isGuest
    ? undefined
    : cacheGet<Account[]>('accounts:true') ?? cacheGet<Account[]>('accounts:false');
  const cachedBudget = user
    ? cacheGet<Budget | null>(`budget:month:${user.id}:${monthKeyNow}`)
    : undefined;
  const cachedCatBudgets = user
    ? cacheGet<Budget[]>(`budget:cats:${user.id}:${monthKeyNow}`)
    : undefined;
  const hasSnapshot = cachedExpenses !== undefined || cachedAccounts !== undefined;

  const [expenses, setExpenses] = useState<Expense[]>(() =>
    cachedExpenses ? sortExpensesNewest(cachedExpenses) : []
  );
  const [accountNames, setAccountNames] = useState<Record<string, string>>(() =>
    cachedAccounts ? Object.fromEntries(cachedAccounts.map((a) => [a.id, a.name])) : {}
  );
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>(() =>
    cachedAccounts ? savingsFlagMap(cachedAccounts) : {}
  );
  const [wallet, setWallet] = useState(() =>
    cachedAccounts
      ? splitWallet(cachedAccounts)
      : { total: 0, available: 0, savings: 0, hasSavings: false }
  );
  const [budgetAmount, setBudgetAmount] = useState<number | null>(
    cachedBudget === undefined ? null : cachedBudget?.amount ?? null
  );
  const cachedDailyBudget = user ? cacheGet<Budget | null>(`budget:standing:daily:${user.id}`) : undefined;
  const cachedWeeklyBudget = user
    ? cacheGet<Budget | null>(`budget:standing:weekly:${user.id}`)
    : undefined;
  const [dailyFallbackAmount, setDailyFallbackAmount] = useState<number | null>(
    cachedDailyBudget === undefined ? null : cachedDailyBudget?.amount ?? null
  );
  const [weekdayBudgetAmount, setWeekdayBudgetAmount] = useState<number | null>(null);
  const [weekendBudgetAmount, setWeekendBudgetAmount] = useState<number | null>(null);
  const [weeklyBudgetAmount, setWeeklyBudgetAmount] = useState<number | null>(
    cachedWeeklyBudget === undefined ? null : cachedWeeklyBudget?.amount ?? null
  );
  const [categoryBudgets, setCategoryBudgets] = useState<Budget[]>(cachedCatBudgets ?? []);
  const [pendingDrafts, setPendingDrafts] = useState(0);
  const [syncingDrafts, setSyncingDrafts] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(!hasSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fabOpen, setFabOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [budgetTab, setBudgetTab] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [latest, setLatest] = useState<Expense[]>([]);
  const [recurringWarning, setRecurringWarning] = useState<string | null>(null);
  const hasLoadedOnce = useRef(hasSnapshot);

  const load = useCallback(
    async (opts?: { soft?: boolean }) => {
      if (!user) return;
      const soft = opts?.soft || hasLoadedOnce.current;
      try {
        setError(null);
        if (!soft) setLoading(true);

        const now = new Date();
        const rangeStart = format(startOfMonth(subMonths(now, 1)), 'yyyy-MM-dd');
        const rangeEnd = format(endOfMonth(now), 'yyyy-MM-dd');

        const [rangeRows, budget, dailyBudget, weekdayBudget, weekendBudget, weeklyBudget, catBudgets, profile, accounts, drafts, latestRows] = await Promise.all([
          listExpensesInRange(rangeStart, rangeEnd),
          getMonthlyBudget(user.id).catch(() => null),
          getStandingBudget(user.id, 'daily').catch(() => null),
          getStandingBudget(user.id, 'daily-weekday').catch(() => null),
          getStandingBudget(user.id, 'daily-weekend').catch(() => null),
          getStandingBudget(user.id, 'weekly').catch(() => null),
          listCategoryBudgets(user.id).catch(() => []),
          ensureProfile(user.id).catch(() => null),
          listAccounts(true),
          listOfflineDrafts().catch(() => []),
          listExpenses(24).catch(() => [] as Expense[]),
        ]);

        const sorted = sortExpensesNewest(rangeRows);

        setExpenses(sorted);
        setLatest(sortExpensesNewest(latestRows));
        setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
        setSavingsIds(savingsFlagMap(accounts));
        setWallet(splitWallet(accounts));
        setBudgetAmount(budget?.amount ?? null);
        setDailyFallbackAmount(dailyBudget?.amount ?? null);
        setWeekdayBudgetAmount(weekdayBudget?.amount ?? null);
        setWeekendBudgetAmount(weekendBudget?.amount ?? null);
        setWeeklyBudgetAmount(weeklyBudget?.amount ?? null);
        setCategoryBudgets(catBudgets);
        setPendingDrafts(drafts.length);
        setDisplayName(profile?.display_name?.trim() || '');
        hasLoadedOnce.current = true;
        setLoading(false);
        setRefreshing(false);
        void getAvatarSignedUrl(profile?.avatar_path)
          .then((signed) => setAvatarUrl(signed))
          .catch(() => setAvatarUrl(null));

        const periodTotals = getPeriodTotals(sorted, now, weekStartsOn);
        const yesterday = subDays(startOfDay(now), 1);
        const baseToday = dailyCapFromStanding(
          now,
          weekdayBudget?.amount ?? null,
          weekendBudget?.amount ?? null,
          dailyBudget?.amount ?? null
        );
        const baseYesterday = dailyCapFromStanding(
          yesterday,
          weekdayBudget?.amount ?? null,
          weekendBudget?.amount ?? null,
          dailyBudget?.amount ?? null
        );
        const todayCap =
          baseToday != null
            ? effectiveDailyCap({
                baseToday,
                yesterdayBase: baseYesterday ?? baseToday,
                yesterdaySpend: periodTotals.yesterday,
                weekSpendBeforeToday: periodTotals.weekBeforeToday,
                weeklyCap: weeklyBudget?.amount ?? null,
              }).cap
            : null;
        const overs: string[] = [];
        if (todayCap && periodTotals.today > todayCap) {
          overs.push(`Today ${formatMoney(periodTotals.today)} of ${formatMoney(todayCap)}`);
        }
        if (weeklyBudget?.amount && periodTotals.week > weeklyBudget.amount) {
          overs.push(
            `This week ${formatMoney(periodTotals.week)} of ${formatMoney(weeklyBudget.amount)}`
          );
        }
        if (budget?.amount && periodTotals.month > budget.amount) {
          overs.push(
            `This month ${formatMoney(periodTotals.month)} of ${formatMoney(budget.amount)}`
          );
        }
        if (overs.length) {
          const popupKey = `budget:popup:${user.id}:${format(now, 'yyyy-MM-dd')}`;
          const already = await AsyncStorage.getItem(popupKey).catch(() => null);
          if (!already) {
            showMessage('Over budget', overs.join('\n'));
            await AsyncStorage.setItem(popupKey, '1').catch(() => undefined);
          }
        }
        if (profile?.notify_budget !== false) {
          const weekKey = format(startOfWeek(now, { weekStartsOn }), 'yyyy-MM-dd');
          if (todayCap) {
            void notifyBudgetWarning(periodTotals.today, todayCap, {
              userId: user.id,
              period: 'daily',
              periodKey: format(now, 'yyyy-MM-dd'),
            }).catch(() => undefined);
          }
          if (weeklyBudget?.amount) {
            void notifyBudgetWarning(periodTotals.week, weeklyBudget.amount, {
              userId: user.id,
              period: 'weekly',
              periodKey: weekKey,
            }).catch(() => undefined);
          }
          if (budget?.amount) {
            void notifyBudgetWarning(periodTotals.month, budget.amount, {
              userId: user.id,
              period: 'monthly',
              periodKey: monthKeyNow,
            }).catch(() => undefined);
          }
        }

        if (!isGuest) {
          void processRecurringForCurrentMonth(user.id)
            .then(async ({ posted, skipped }) => {
              setRecurringWarning(skipped.length ? skipped[0] : null);
              if (posted < 1) return;
              const fresh = await listAccounts(true);
              setWallet(splitWallet(fresh));
              setAccountNames(Object.fromEntries(fresh.map((a) => [a.id, a.name])));
              setSavingsIds(savingsFlagMap(fresh));
              const rangeRows2 = await listExpensesInRange(rangeStart, rangeEnd);
              setExpenses(sortExpensesNewest(rangeRows2));
              const latest2 = await listExpenses(24).catch(() => [] as Expense[]);
              setLatest(sortExpensesNewest(latest2));
            })
            .catch(() => undefined);
          void refreshMoneyReminders(user.id).catch(() => undefined);
          void syncOfflineDrafts(user.id)
            .then(async (synced) => {
              const left = await listOfflineDrafts(user.id).catch(() => []);
              setPendingDrafts(left.length);
              if (synced < 1) return;
              const [freshRows, freshAccounts] = await Promise.all([
                listExpensesInRange(rangeStart, rangeEnd),
                listAccounts(true).catch(() => null),
              ]);
              setExpenses(sortExpensesNewest(freshRows));
              if (freshAccounts) {
                setWallet(splitWallet(freshAccounts));
                setAccountNames(Object.fromEntries(freshAccounts.map((a) => [a.id, a.name])));
                setSavingsIds(savingsFlagMap(freshAccounts));
              }
            })
            .catch(() => undefined);
        }
      } catch (err) {
        setError(friendlyDbError(err));
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, isGuest, weekStartsOn, formatMoney, monthKeyNow]
  );

  useFocusEffect(
    useCallback(() => {
      load({ soft: true });
    }, [load])
  );

  useEffect(() => {
    if (!user || isGuest) return;
    return subscribeOfflineSync(() => {
      void load({ soft: true });
    });
  }, [user, isGuest, load]);

  const totals = getPeriodTotals(expenses, new Date(), weekStartsOn);
  const monthNet = totals.monthBalance;
  const monthKeyStr = format(new Date(), 'yyyy-MM');
  const categorySpend = expenses
    .filter((e) => e.spent_at.startsWith(monthKeyStr))
    .reduce<Record<string, number>>((acc, e) => {
      const add = spendTotalOf(e);
      if (add <= 0) return acc;
      if ((e.type ?? 'expense') === 'expense' && !isLoanLedgerCategory(e.category) && !isBalanceAdjustmentCategory(e.category)) {
        acc[e.category] = (acc[e.category] ?? 0) + Number(e.amount);
      }
      const fee = feeAmountOf(e);
      if (fee > 0 && e.category !== BANK_FEE && (e.type === 'expense' || e.type === 'transfer')) {
        acc[BANK_FEE] = (acc[BANK_FEE] ?? 0) + fee;
      } else if (e.category === BANK_FEE && add > 0) {
        acc[BANK_FEE] = (acc[BANK_FEE] ?? 0) + add;
      }
      return acc;
    }, {});

  const activeCategories = useMemo(() => {
    return Object.keys(categorySpend)
      .filter((c) => !isIncomeOnlyCategory(c))
      .sort((a, b) => (categorySpend[b] ?? 0) - (categorySpend[a] ?? 0));
  }, [categorySpend]);

  const recent = (latest.length ? latest : expenses)
    .filter((e) => {
      if (!selectedCategory) return true;
      if (selectedCategory === BANK_FEE) {
        return (
          e.category === BANK_FEE ||
          ((e.type === 'expense' || e.type === 'transfer') && feeAmountOf(e) > 0 && e.category !== BANK_FEE)
        );
      }
      return e.category === selectedCategory;
    })
    .slice(0, 16);

  const dayGroups = useMemo(() => groupByDay(recent), [recent]);

  const budgetPct =
    budgetAmount && budgetAmount > 0 ? Math.min(totals.month / budgetAmount, 1) : 0;
  const budgetOver = Boolean(budgetAmount && totals.month > budgetAmount);
  const nowForCaps = new Date();
  const baseToday = dailyCapFromStanding(
    nowForCaps,
    weekdayBudgetAmount,
    weekendBudgetAmount,
    dailyFallbackAmount
  );
  const baseYesterday = dailyCapFromStanding(
    subDays(startOfDay(nowForCaps), 1),
    weekdayBudgetAmount,
    weekendBudgetAmount,
    dailyFallbackAmount
  );
  const dailyPlan =
    baseToday != null
      ? effectiveDailyCap({
          baseToday,
          yesterdayBase: baseYesterday ?? baseToday,
          yesterdaySpend: totals.yesterday,
          weekSpendBeforeToday: totals.weekBeforeToday,
          weeklyCap: weeklyBudgetAmount,
        })
      : null;
  const dailyBudgetAmount = dailyPlan?.cap ?? null;
  const dailyPct =
    dailyBudgetAmount && dailyBudgetAmount > 0
      ? Math.min(totals.today / dailyBudgetAmount, 1)
      : 0;
  const dailyOver = Boolean(dailyBudgetAmount && totals.today > dailyBudgetAmount);
  const weeklyPct =
    weeklyBudgetAmount && weeklyBudgetAmount > 0
      ? Math.min(totals.week / weeklyBudgetAmount, 1)
      : 0;
  const weeklyOver = Boolean(weeklyBudgetAmount && totals.week > weeklyBudgetAmount);
  const monthPace =
    budgetAmount && budgetAmount > 0
      ? monthPaceHint(totals.month, budgetAmount, nowForCaps, formatMoney)
      : null;
  const isWeekendToday = nowForCaps.getDay() === 0 || nowForCaps.getDay() === 6;
  const budgetRows = [
    dailyBudgetAmount
      ? {
          key: 'daily',
          label: dailyOver
            ? 'Over today · '
            : isWeekendToday
              ? 'Today (weekend) '
              : 'Today (weekday) ',
          spent: totals.today,
          limit: dailyBudgetAmount,
          pct: dailyPct,
          over: dailyOver,
          hint: dailyPlan?.cappedByWeek
            ? 'Limited by this week’s remaining budget'
            : dailyPlan && dailyPlan.leftover > 0
              ? `Includes ${formatMoney(dailyPlan.leftover)} leftover from yesterday`
              : null,
        }
      : null,
    weeklyBudgetAmount
      ? {
          key: 'weekly',
          label: weeklyOver ? 'Over this week · ' : 'This week ',
          spent: totals.week,
          limit: weeklyBudgetAmount,
          pct: weeklyPct,
          over: weeklyOver,
          hint: null as string | null,
        }
      : null,
    budgetAmount
      ? {
          key: 'monthly',
          label: budgetOver ? 'Over this month · ' : 'This month ',
          spent: totals.month,
          limit: budgetAmount,
          pct: budgetPct,
          over: budgetOver,
          hint: monthPace,
        }
      : null,
  ].filter((row): row is NonNullable<typeof row> => row != null);
  const activeBudget =
    budgetRows.find((row) => row.key === budgetTab) ?? budgetRows[budgetRows.length - 1] ?? null;

  const topInsight = useMemo(
    () =>
      budgetSuggestions({
        monthSpend: totals.month,
        monthBudget: budgetAmount,
        categorySpend,
        categoryBudgets,
      })[0] ?? null,
    [totals.month, budgetAmount, categorySpend, categoryBudgets]
  );

  async function onRetryDrafts() {
    if (!user) return;
    setSyncingDrafts(true);
    try {
      const synced = await syncOfflineDrafts(user.id);
      const left = await listOfflineDrafts(user.id);
      setPendingDrafts(left.length);
      if (synced > 0) {
        showMessage('Synced', `${synced} waiting expense${synced === 1 ? '' : 's'} uploaded.`);
        void load({ soft: true });
      } else if (left.length) {
        showMessage('Still waiting', 'Could not upload yet. Check your internet and try again.');
      }
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      setSyncingDrafts(false);
    }
  }

  async function onClearDrafts() {
    await clearOfflineDrafts(user?.id);
    setPendingDrafts(0);
    showMessage('Removed', 'Unsynced changes were dropped from this phone. They were never uploaded.');
    void load({ soft: true });
  }

  const greetingName = displayName || user?.email?.split('@')[0] || 'there';
  const greeting = greetingName
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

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
            tintColor={colors.primary}
          />
        }>
        <FadeInView>
          <LinearGradient
            colors={[colors.gradientFrom, colors.gradientTo]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.hero, { paddingTop: Math.max(insets.top, 12) + 12 }]}>
            <View style={styles.heroGlow} />
            <View style={styles.heroTop}>
              <Pressable
                onPress={() => router.push('/profile')}
                hitSlop={8}
                style={styles.heroAvatar}
                accessibilityRole="button"
                accessibilityLabel="Open profile">
                {avatarUrl ? (
                  <Image
                    source={{ uri: avatarUrl }}
                    style={styles.heroAvatarImg}
                    resizeMode="cover"
                  />
                ) : (
                  <Text style={styles.heroInitials}>{greeting.charAt(0).toUpperCase()}</Text>
                )}
              </Pressable>
              <View style={styles.heroGreeting}>
                <Text style={styles.hey} numberOfLines={1}>
                  Hey, {greeting}
                </Text>
                <Text style={styles.heroSub} numberOfLines={1}>
                  Here’s your month at a glance
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Pressable
                onPress={() => router.push('/notifications')}
                hitSlop={12}
                style={[styles.heroIconBtn, { marginRight: 8 }]}
                accessibilityRole="button"
                accessibilityLabel="Notifications">
                <FontAwesome name="bell" size={17} color="#fff" />
              </Pressable>
              <Pressable
                onPress={() => router.push('/search')}
                hitSlop={12}
                style={styles.heroIconBtn}
                accessibilityRole="button"
                accessibilityLabel="Search transactions">
                <FontAwesome name="search" size={18} color="#fff" />
              </Pressable>
              </View>
            </View>

            <Text style={styles.primaryLabel}>This month</Text>
            <Text style={styles.primaryValue} numberOfLines={1} adjustsFontSizeToFit>
              {monthNet >= 0 ? '+' : ''}
              {formatMoney(monthNet)}
            </Text>

            {budgetRows.length > 0 && activeBudget ? (
              <View style={styles.budgetStack}>
                {budgetRows.length > 1 ? (
                  <View style={styles.budgetTabs}>
                    {budgetRows.map((row) => {
                      const on = row.key === activeBudget.key;
                      return (
                        <Pressable
                          key={row.key}
                          onPress={() => setBudgetTab(row.key as 'daily' | 'weekly' | 'monthly')}
                          style={[styles.budgetTab, on && styles.budgetTabOn]}>
                          <Text style={[styles.budgetTabText, on && styles.budgetTabTextOn]}>
                            {row.key === 'daily' ? 'Day' : row.key === 'weekly' ? 'Week' : 'Month'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
                <Pressable onPress={() => router.push('/budget-form')} accessibilityRole="button">
                  <View style={[styles.budgetBlock, activeBudget.over && styles.budgetBlockOver]}>
                    <View style={styles.budgetTop}>
                      <Text style={[styles.budgetLabel, activeBudget.over && styles.budgetOverText]}>
                        {activeBudget.label}
                        Spent {formatMoney(activeBudget.spent)} of {formatMoney(activeBudget.limit)}
                      </Text>
                      <Text style={[styles.budgetPct, activeBudget.over && styles.budgetOverText]}>
                        {Math.round(Math.min((activeBudget.spent / activeBudget.limit) * 100, 999))}%
                      </Text>
                    </View>
                    <View style={styles.budgetTrack}>
                      <View
                        style={[
                          styles.budgetFill,
                          {
                            width: `${Math.round(activeBudget.pct * 100)}%`,
                            backgroundColor: activeBudget.over ? '#FEE2E2' : '#fff',
                          },
                        ]}
                      />
                    </View>
                    {activeBudget.hint ? (
                      <Text style={[styles.budgetHint, activeBudget.over && styles.budgetOverText]}>
                        {activeBudget.hint}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              </View>
            ) : null}

            <Pressable
              onPress={() => router.push('/(tabs)/accounts')}
              style={styles.netWorthChip}
              accessibilityRole="button"
              accessibilityLabel="Open wallet">
              <View style={{ flex: 1 }}>
                <View style={styles.netWorthTop}>
                  <Text style={styles.netWorthLabel}>Net worth</Text>
                  <Text style={styles.netWorthValue} numberOfLines={1}>
                    {formatMoney(wallet.total)}
                  </Text>
                </View>
                {wallet.hasSavings ? (
                  <View style={styles.netWorthSplit}>
                    <Text style={styles.netWorthSplitText}>
                      Available {formatMoney(wallet.available)}
                    </Text>
                    <Text style={styles.netWorthSplitText}>
                      Savings {formatMoney(wallet.savings)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <FontAwesome name="chevron-right" size={10} color="rgba(255,255,255,0.85)" />
            </Pressable>
          </LinearGradient>
        </FadeInView>

        {isGuest ? (
          <Pressable
            onPress={() => router.push('/(auth)/signup')}
            style={[
              styles.draftBanner,
              { backgroundColor: colors.primarySoft, borderColor: colors.primary },
            ]}>
            <Text style={{ color: colors.primaryDark, fontWeight: '700', flex: 1 }}>
              Guest · data stays on this phone. Create an account to keep it.
            </Text>
          </Pressable>
        ) : null}

        {pendingDrafts > 0 && !isGuest ? (
          <View
            style={[
              styles.draftBanner,
              { backgroundColor: colors.primarySoft, borderColor: colors.primary },
            ]}>
            <Text style={{ color: colors.primaryDark, fontWeight: '700', flex: 1 }}>
              {pendingDrafts} change{pendingDrafts === 1 ? '' : 's'} saved on this phone · syncing
              when you’re online
            </Text>
            <Pressable onPress={onRetryDrafts} disabled={syncingDrafts} hitSlop={8}>
              <Text style={{ color: colors.primary, fontWeight: '800' }}>
                {syncingDrafts ? '…' : 'Sync'}
              </Text>
            </Pressable>
            <Pressable onPress={onClearDrafts} hitSlop={8} style={{ marginLeft: 14 }}>
              <Text style={{ color: colors.textMuted, fontWeight: '700' }}>Undo</Text>
            </Pressable>
          </View>
        ) : null}

        {recurringWarning ? (
          <View
            style={[
              styles.draftBanner,
              { backgroundColor: colors.primarySoft, borderColor: colors.danger },
            ]}>
            <Text style={{ color: colors.danger, fontWeight: '700', flex: 1 }}>
              Recurring skipped: {recurringWarning}
            </Text>
          </View>
        ) : null}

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

        {categoryBudgets.length > 0 ? (
          <View
            style={[
              styles.catBudgetCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <Text style={[styles.sectionTitle, { color: colors.text, marginBottom: 12 }]}>
              Category budgets
            </Text>
            {categoryBudgets.map((b) => {
              const spent = categorySpend[b.category ?? ''] ?? 0;
              const limit = b.amount || 1;
              const pct = Math.min(spent / limit, 1);
              const over = spent > b.amount;
              return (
                <View key={b.id} style={styles.catBudgetRow}>
                  <View style={styles.catBudgetTop}>
                    <Text
                      style={{ color: colors.text, fontWeight: '700', flex: 1 }}
                      numberOfLines={1}>
                      {b.category}
                    </Text>
                    <Text
                      style={{
                        color: over ? colors.danger : colors.textMuted,
                        fontSize: 12,
                        fontWeight: '700',
                      }}>
                      {formatMoney(spent)} / {formatMoney(b.amount)}
                    </Text>
                  </View>
                  <View style={[styles.catBudgetTrack, { backgroundColor: colors.border }]}>
                    <View
                      style={[
                        styles.catBudgetFill,
                        {
                          width: `${Math.round(pct * 100)}%`,
                          backgroundColor: over ? colors.danger : colors.primary,
                        },
                      ]}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {topInsight ? (
          <View
            style={[
              styles.catBudgetCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <Text style={[styles.sectionTitle, { color: colors.text, marginBottom: 12 }]}>
              Stay on budget
            </Text>
            {(() => {
              const copy = suggestionCopy(topInsight, formatMoney);
              const tint =
                topInsight.severity === 'over'
                  ? colors.danger
                  : topInsight.severity === 'ahead'
                    ? colors.warning
                    : colors.primary;
              return (
                <Pressable
                  onPress={() => setSelectedCategory(topInsight.category)}
                  style={styles.insightRow}>
                  <View style={[styles.insightIcon, { backgroundColor: tint + '22' }]}>
                    <FontAwesome name={getCategoryIcon(topInsight.category)} size={14} color={tint} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontWeight: '800' }}>{copy.title}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 3, lineHeight: 17 }}>
                      {copy.body}
                    </Text>
                  </View>
                </Pressable>
              );
            })()}
          </View>
        ) : null}

        {activeCategories.length > 0 ? (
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
            {activeCategories.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <Pressable
                  key={cat}
                  onPress={() => setSelectedCategory(active ? null : cat)}
                  style={[
                    styles.pill,
                    {
                      borderColor: active ? colors.primary : colors.border,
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
        ) : null}

        <View style={styles.sectionHead}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Latest</Text>
          {recent.length > 0 ? (
            <Pressable onPress={() => router.push('/search')} hitSlop={8}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>See all</Text>
            </Pressable>
          ) : null}
        </View>

        <ErrorText message={error} />

        <View style={[styles.txCard, { backgroundColor: colors.card }]}>
          {recent.length === 0 ? (
            <EmptyState
              icon="credit-card"
              title="No transactions yet"
              body="Add income or a transaction to start tracking this month."
            />
          ) : (
            dayGroups.map((group, groupIndex) => (
              <View key={group.date}>
                <Text
                  style={[
                    styles.dayLabel,
                    { color: colors.textMuted },
                    groupIndex > 0 && styles.dayLabelSpaced,
                  ]}>
                  {group.label}
                </Text>
                {group.items.map((expense, index) => {
                  const isIncome = expense.type === 'income';
                  const isTransfer = expense.type === 'transfer';
                  const isLoan =
                    expense.type === 'loan' || isLoanLedgerCategory(expense.category);
                  const loanIn = isLoanMoneyInCategory(expense.category);
                  const moneyIn = isIncome || loanIn;
                  const catColor = getCategoryColor(expense.category);
                  const isLast =
                    groupIndex === dayGroups.length - 1 && index === group.items.length - 1;
                  const amountColor = moneyIn
                    ? colors.success
                    : isTransfer
                      ? colors.textMuted
                      : colors.danger;
                  const amountPrefix = moneyIn ? '+' : isTransfer ? '↔ ' : isLoan ? '−' : '-';
                  const open = transactionScreen(expense);
                  return (
                    <Pressable
                      key={expense.id}
                      onPress={() => router.push(open)}
                      style={({ pressed }) => [
                        styles.txRow,
                        { opacity: pressed ? 0.85 : 1 },
                        !isLast &&
                          index < group.items.length - 1 && {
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
                        <Text style={[styles.txTitle, { color: colors.text }]} numberOfLines={2}>
                          {formatTransactionDescription(expense, accountNames, savingsIds)}
                        </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                          {expense.category}
                          {expense.spent_time ? ` · ${formatTimeShort(expense.spent_time)}` : ''}
                        </Text>
                      </View>
                      <Text
                        style={{
                          color: amountColor,
                          fontWeight: '800',
                          fontSize: 15,
                        }}>
                        {amountPrefix}
                        {formatMoney(displayedTxAmount(expense))}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))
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
                  router.push('/transfer-form');
                }}
                style={styles.fabMenuItem}>
                <FontAwesome name="exchange" size={18} color={colors.textMuted} />
                <Text style={{ color: colors.text, fontWeight: '600' }}>Transfer</Text>
              </BouncePressable>
              <BouncePressable
                onPress={() => {
                  setFabOpen(false);
                  router.push('/loan-form');
                }}
                style={styles.fabMenuItem}>
                <FontAwesome name="users" size={18} color={colors.info} />
                <Text style={{ color: colors.text, fontWeight: '600' }}>Add loan</Text>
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
    paddingHorizontal: 22,
    paddingBottom: 52,
    overflow: 'hidden',
  },
  heroGlow: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(255,255,255,0.16)',
    top: -40,
    right: -50,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
    zIndex: 2,
  },
  heroAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heroAvatarImg: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  heroInitials: { color: '#fff', fontSize: 14, fontWeight: '800' },
  heroGreeting: {
    flex: 1,
    marginLeft: 12,
    marginRight: 10,
    minWidth: 0,
  },
  hey: { color: '#fff', fontSize: 20, fontWeight: '800', zIndex: 2 },
  heroSub: {
    color: 'rgba(255,255,255,0.85)',
    marginTop: 2,
    fontSize: 12,
    fontWeight: '600',
    zIndex: 2,
  },
  heroIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  primaryLabel: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 13,
    fontWeight: '600',
    zIndex: 2,
  },
  primaryValue: {
    color: '#fff',
    fontSize: 40,
    fontWeight: '800',
    marginTop: 4,
    letterSpacing: -0.8,
    zIndex: 2,
  },
  budgetStack: { marginTop: 12, zIndex: 2, gap: 8 },
  budgetTabs: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.16)',
    borderRadius: 12,
    padding: 4,
  },
  budgetTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  budgetTabOn: { backgroundColor: 'rgba(255,255,255,0.95)' },
  budgetTabText: { color: 'rgba(255,255,255,0.85)', fontWeight: '800', fontSize: 12 },
  budgetTabTextOn: { color: '#C2410C' },
  budgetBlock: { zIndex: 2 },
  budgetBlockOver: {
    backgroundColor: 'rgba(127, 29, 29, 0.45)',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(254, 226, 226, 0.7)',
  },
  budgetOverText: { color: '#FEE2E2' },
  budgetTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  budgetLabel: { color: 'rgba(255,255,255,0.88)', fontSize: 12, fontWeight: '600' },
  budgetPct: { color: '#fff', fontSize: 12, fontWeight: '800' },
  budgetTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.18)',
    overflow: 'hidden',
  },
  budgetFill: { height: '100%', borderRadius: 999 },
  budgetHint: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 6,
  },
  netWorthChip: {
    alignSelf: 'stretch',
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.16)',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    zIndex: 2,
  },
  netWorthTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  netWorthLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 12, fontWeight: '700' },
  netWorthValue: { color: '#fff', fontSize: 14, fontWeight: '800' },
  netWorthSplit: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 6,
  },
  netWorthSplitText: { color: 'rgba(255,255,255,0.82)', fontSize: 11, fontWeight: '700' },
  draftBanner: {
    marginHorizontal: 16,
    marginTop: 14,
    marginBottom: 4,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  overviewCard: {
    marginTop: -28,
    marginHorizontal: 16,
    borderRadius: 20,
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
  catBudgetCard: {
    marginHorizontal: 16,
    marginTop: 14,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  catBudgetRow: { marginBottom: 12 },
  catBudgetTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  catBudgetTrack: { height: 8, borderRadius: 999, overflow: 'hidden' },
  catBudgetFill: { height: '100%', borderRadius: 999 },
  insightRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
    alignItems: 'flex-start',
  },
  insightIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  pills: { gap: 8, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  sectionHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginTop: 18,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  txCard: {
    marginHorizontal: 16,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginBottom: 8,
  },
  dayLabel: {
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: 6,
    marginBottom: 2,
  },
  dayLabelSpaced: { marginTop: 14 },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 12,
  },
  txIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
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
