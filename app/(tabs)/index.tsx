import FontAwesome from '@expo/vector-icons/FontAwesome';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { endOfMonth, format, getDate, parseISO, startOfMonth, subMonths } from 'date-fns';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import {
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { MoneyFigure } from '@/components/MoneyFigure';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import type { Account } from '@/constants/Banks';
import {
  getCategoryColor,
  getCategoryIcon,
  isAccountLifecycleCategory,
  isLoanLedgerCategory,
  isLoanMoneyInCategory,
} from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { listAccounts, splitWallet } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { processRecurringForCurrentMonth } from '@/lib/budgets';
import { useCurrency } from '@/lib/currency';
import {
  displayedTxAmount,
  formatTransactionTitle,
  getPeriodTotals,
  incomeTotalOf,
  listExpenses,
  listExpensesInRange,
  spendTotalOf,
  transactionScreen,
} from '@/lib/expenses';
import { useLanguage } from '@/lib/i18n';
import { getUnreadInboxCount, subscribeInbox } from '@/lib/notificationInbox';
import { hydrateNotificationSchedules } from '@/lib/notifications';
import {
  getLastSyncError,
  listPendingSync,
  subscribeOfflineSync,
  syncOfflineDrafts,
} from '@/lib/offline';
import {
  authPictureUrl,
  ensureProfile,
  friendlyDbError,
  peekCachedAvatarUrl,
  resolveAvatarDisplayUrl,
} from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { listPendingCapture, subscribeCaptureQueue } from '@/lib/transactionCapture/store';
import { showMessage } from '@/lib/uiFeedback';
import { useWeekStart } from '@/lib/weekStart';
import type { Expense } from '@/types/expense';

const HIDE_BALANCE_KEY = 'wallex_hide_home_balance';
const INK = '#1B2740';
const MUTED = '#5C6378';
const BRAND_ORANGE = '#FF5B3D';
const INCOME_GREEN = '#15803D';
const INCOME_GREEN_DARK = '#4ADE80';
const EXPENSE_RED = '#DC2626';
const EXPENSE_RED_DARK = '#F87171';
const TRANSFER_PINK = '#EC4899';
const LOAN_BLUE = '#4C7DFF';
const WALLET_LOGO = require('../../assets/images/wallet-mark.webp');

function sortExpensesNewest(rows: Expense[]) {
  return [...rows].sort((a, b) => {
    if (a.spent_at === b.spent_at) return b.created_at.localeCompare(a.created_at);
    return b.spent_at.localeCompare(a.spent_at);
  });
}

function safeFormatDate(iso: string) {
  try {
    const parsed = parseISO(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return format(parsed, 'MMM d, yyyy');
  } catch {
    return iso;
  }
}

function timeGreeting(
  now: Date,
  morning: string,
  afternoon: string,
  evening: string,
  night: string
) {
  const hour = now.getHours();
  if (hour >= 5 && hour < 12) return morning;
  if (hour >= 12 && hour < 17) return afternoon;
  if (hour >= 17 && hour < 21) return evening;
  return night;
}

function DayPartMark({ night }: { night: boolean }) {
  if (!night) {
    return (
      <Svg width={18} height={18} viewBox="0 0 24 24">
        <Circle cx="12" cy="12" r="5" fill="#F5C400" />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
          const rad = (deg * Math.PI) / 180;
          const x1 = 12 + Math.cos(rad) * 7.2;
          const y1 = 12 + Math.sin(rad) * 7.2;
          const x2 = 12 + Math.cos(rad) * 10.2;
          const y2 = 12 + Math.sin(rad) * 10.2;
          return (
            <Path
              key={deg}
              d={`M${x1.toFixed(2)} ${y1.toFixed(2)} L${x2.toFixed(2)} ${y2.toFixed(2)}`}
              stroke="#F5C400"
              strokeWidth={1.7}
              strokeLinecap="round"
            />
          );
        })}
      </Svg>
    );
  }
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path
        d="M14.5 3.5a8.5 8.5 0 1 0 6 14.2A7.2 7.2 0 0 1 14.5 3.5z"
        fill="#7B8CDE"
      />
      <Circle cx="16.2" cy="7.2" r="0.9" fill="#C9D2F5" />
      <Circle cx="18.4" cy="10.1" r="0.55" fill="#C9D2F5" />
    </Svg>
  );
}

function smoothLinePath(coords: { x: number; y: number }[]) {
  if (coords.length < 2) return '';
  let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i === 0 ? 0 : i - 1];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[i + 2] ?? p2;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

function SparkArea({
  points,
  color,
  width = 72,
  height = 28,
}: {
  points: number[];
  color: string;
  width?: number;
  height?: number;
}) {
  const safe = points.map((v) => (Number.isFinite(v) && v >= 0 ? v : 0));
  const hasSignal = safe.some((v) => v > 0);
  if (!hasSignal || safe.length < 2) {
    const y = (height - 6).toFixed(2);
    return (
      <Svg width={width} height={height}>
        <Path
          d={`M 0 ${y} L ${width.toFixed(2)} ${y}`}
          fill="none"
          stroke={color}
          strokeWidth={1.6}
          strokeOpacity={0.35}
          strokeDasharray="4 4"
          strokeLinecap="round"
        />
      </Svg>
    );
  }
  const max = Math.max(...safe);
  const min = Math.min(...safe);
  const range = max - min || 1;
  const step = width / (safe.length - 1);
  const coords = safe.map((v, i) => ({
    x: i * step,
    y: 3 + (1 - (v - min) / range) * (height - 8),
  }));
  const line = smoothLinePath(coords);
  const area = `${line} L ${width.toFixed(2)} ${height.toFixed(2)} L 0 ${height.toFixed(2)} Z`;
  return (
    <Svg width={width} height={height}>
      <Path d={area} fill={color} opacity={0.14} />
      <Path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export default function HomeScreen() {
  const scheme = useColorScheme();
  const isLight = scheme === 'light';
  useFocusedStatusBar(isLight ? 'dark' : 'light');

  const colors = Colors[scheme];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { t } = useLanguage();
  const { formatMoney, symbol } = useCurrency();
  const { weekStartsOn } = useWeekStart();
  const now = new Date();
  const rangeStart = format(startOfMonth(subMonths(now, 1)), 'yyyy-MM-dd');
  const rangeEnd = format(endOfMonth(now), 'yyyy-MM-dd');
  const cachedExpenses = isGuest
    ? undefined
    : cacheGet<Expense[]>(`expenses:${rangeStart}:${rangeEnd}`);
  const cachedAccounts = isGuest
    ? undefined
    : cacheGet<Account[]>('accounts:true') ?? cacheGet<Account[]>('accounts:false');
  const hasSnapshot = cachedExpenses !== undefined || cachedAccounts !== undefined;

  const [expenses, setExpenses] = useState<Expense[]>(() =>
    cachedExpenses ? sortExpensesNewest(cachedExpenses) : []
  );
  const [wallet, setWallet] = useState(() =>
    cachedAccounts
      ? splitWallet(cachedAccounts)
      : { total: 0, available: 0, savings: 0, hasSavings: false }
  );
  const [pendingDrafts, setPendingDrafts] = useState(0);
  const [syncingDrafts, setSyncingDrafts] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(!hasSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latest, setLatest] = useState<Expense[]>([]);
  const [recurringWarning, setRecurringWarning] = useState<string | null>(null);
  const [hideBalance, setHideBalance] = useState(false);
  const [hasUnread, setHasUnread] = useState(false);
  const [pendingCaptureCount, setPendingCaptureCount] = useState(0);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});

  const hasLoadedOnce = useRef(hasSnapshot);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    void AsyncStorage.getItem(HIDE_BALANCE_KEY).then((raw) => {
      if (raw === '1') setHideBalance(true);
    });
  }, []);

  useEffect(() => {
    const refresh = () => {
      void getUnreadInboxCount().then((n) => setHasUnread(n > 0));
    };
    refresh();
    return subscribeInbox(refresh);
  }, []);

  useEffect(() => {
    if (!user || isGuest) {
      setPendingCaptureCount(0);
      return;
    }
    const refreshCapture = () => {
      void listPendingCapture(user.id)
        .then((rows) => setPendingCaptureCount(rows.length))
        .catch(() => setPendingCaptureCount(0));
    };
    refreshCapture();
    return subscribeCaptureQueue(refreshCapture);
  }, [user, isGuest]);

  const load = useCallback(
    async (opts?: { soft?: boolean; skipSync?: boolean }) => {
      if (!user) return;
      const seq = ++loadSeqRef.current;
      const soft = opts?.soft || hasLoadedOnce.current;
      const skipSync = Boolean(opts?.skipSync);
      try {
        setError(null);
        if (!soft) setLoading(true);

        const currentNow = new Date();
        const rStart = format(startOfMonth(subMonths(currentNow, 1)), 'yyyy-MM-dd');
        const rEnd = format(endOfMonth(currentNow), 'yyyy-MM-dd');

        const [rangeRows, profile, accounts, drafts, latestRows] = await Promise.all([
          listExpensesInRange(rStart, rEnd),
          ensureProfile(user.id).catch(() => null),
          listAccounts(true),
          listPendingSync().catch(() => []),
          listExpenses(24).catch(() => [] as Expense[]),
        ]);
        if (seq !== loadSeqRef.current) return;

        const sorted = sortExpensesNewest(rangeRows);

        setExpenses(sorted);
        setLatest(sortExpensesNewest(latestRows));
        setWallet(splitWallet(accounts));
        setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
        setPendingDrafts(drafts.length);
        setDisplayName(profile?.display_name?.trim() || '');
        hasLoadedOnce.current = true;
        setLoading(false);
        setRefreshing(false);
        const avatarPath = profile?.avatar_path ?? null;
        const oauthPic = authPictureUrl(user.user_metadata as Record<string, unknown>);
        const instant = (avatarPath ? peekCachedAvatarUrl(avatarPath) : null) || oauthPic;
        if (instant) setAvatarUrl(instant);
        void resolveAvatarDisplayUrl({
          avatarPath,
          authMeta: user.user_metadata as Record<string, unknown>,
          userId: user.id,
        })
          .then((signed) => {
            if (seq !== loadSeqRef.current) return;
            if (signed) setAvatarUrl(signed);
            else if (!avatarPath && !oauthPic) setAvatarUrl(null);
          })
          .catch(() => {
            if (!instant && oauthPic) setAvatarUrl(oauthPic);
          });

        if (!isGuest) {
          void processRecurringForCurrentMonth(user.id)
            .then(async ({ posted, skipped }) => {
              if (seq !== loadSeqRef.current) return;
              setRecurringWarning(skipped.length ? skipped[0] : null);
              if (posted < 1) return;
              const [fresh, rangeRows2, latest2] = await Promise.all([
                listAccounts(true),
                listExpensesInRange(rStart, rEnd),
                listExpenses(24).catch(() => [] as Expense[]),
              ]);
              if (seq !== loadSeqRef.current) return;
              setWallet(splitWallet(fresh));
              setExpenses(sortExpensesNewest(rangeRows2));
              setLatest(sortExpensesNewest(latest2));
            })
            .catch(() => undefined);

          void hydrateNotificationSchedules(user.id, {
            dailyEnabled: Boolean(profile?.notify_daily),
          }).catch(() => undefined);

          if (!skipSync) {
            void syncOfflineDrafts(user.id)
              .then(async (synced) => {
                const left = await listPendingSync(user.id).catch(() => []);
                if (seq !== loadSeqRef.current) return;
                setPendingDrafts(left.length);
                if (synced < 1) return;
                const [freshRows, freshAccounts, freshLatest] = await Promise.all([
                  listExpensesInRange(rStart, rEnd),
                  listAccounts(true).catch(() => null),
                  listExpenses(24).catch(() => null),
                ]);
                if (seq !== loadSeqRef.current) return;
                setExpenses(sortExpensesNewest(freshRows));
                if (freshAccounts) setWallet(splitWallet(freshAccounts));
                if (freshLatest) setLatest(sortExpensesNewest(freshLatest));
              })
              .catch(() => undefined);
          }
        }
      } catch (err) {
        if (seq === loadSeqRef.current) {
          setError(friendlyDbError(err));
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, isGuest]
  );

  // Only reset painted balances on real identity switches (not weekStartsOn or load ref changes).
  useEffect(() => {
    setExpenses([]);
    setWallet({ total: 0, available: 0, savings: 0, hasSavings: false });
    setLatest([]);
    setPendingDrafts(0);
    setError(null);
    hasLoadedOnce.current = false;
    if (user) void load({ soft: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load({ soft: true });
    }, [load])
  );

  useEffect(() => {
    if (!user || isGuest) return;
    return subscribeOfflineSync(() => {
      void load({ soft: true, skipSync: true });
    });
  }, [user, isGuest, load]);

  const totals = useMemo(
    () => getPeriodTotals(expenses, new Date(), weekStartsOn),
    [expenses, weekStartsOn]
  );
  const monthNet = totals.monthBalance;
  const monthKeyStr = format(new Date(), 'yyyy-MM');
  const prevMonthKey = format(subMonths(new Date(), 1), 'yyyy-MM');

  const { incomePct, spendPct, incomeSeries, spendSeries } = useMemo(() => {
    let lastIncome = 0;
    let lastSpend = 0;
    const buckets = 5;
    const income = new Array<number>(buckets).fill(0);
    const spend = new Array<number>(buckets).fill(0);
    const daysInMonth = getDate(endOfMonth(new Date()));
    for (const row of expenses) {
      if (row.spent_at.startsWith(prevMonthKey)) {
        lastIncome += incomeTotalOf(row);
        lastSpend += spendTotalOf(row);
        continue;
      }
      if (!row.spent_at.startsWith(monthKeyStr)) continue;
      const day = Number(row.spent_at.slice(8, 10)) || 1;
      const bucket = Math.min(buckets - 1, Math.floor(((day - 1) / daysInMonth) * buckets));
      income[bucket] += incomeTotalOf(row);
      spend[bucket] += spendTotalOf(row);
    }
    const pctOf = (current: number, last: number) =>
      last > 0 ? Math.round(((current - last) / last) * 100) : null;
    return {
      incomePct: pctOf(totals.monthIncome, lastIncome),
      spendPct: pctOf(totals.month, lastSpend),
      incomeSeries: income,
      spendSeries: spend,
    };
  }, [expenses, monthKeyStr, prevMonthKey, totals.monthIncome, totals.month]);

  const recent = useMemo(() => {
    const src = latest.length ? latest : expenses;
    return src.filter((row) => !isAccountLifecycleCategory(row.category)).slice(0, 25);
  }, [latest, expenses]);

  async function onRetryDrafts() {
    if (!user || syncingDrafts) return;
    setSyncingDrafts(true);
    try {
      const synced = await syncOfflineDrafts(user.id, { force: true });
      const left = await listPendingSync(user.id);
      setPendingDrafts(left.length);
      if (synced > 0) {
        showMessage('Backed up', `${synced} change${synced === 1 ? '' : 's'} uploaded.`);
        void load({ soft: true, skipSync: true });
      } else if (left.length === 0) {
        showMessage('All synced', 'Nothing left to back up.');
      } else {
        const err = getLastSyncError();
        showMessage(
          'Could not sync',
          err || 'Still waiting to upload. Check Storage settings and try again.'
        );
      }
    } catch (err) {
      showMessage('Could not sync', err instanceof Error ? err.message : 'Try again in a moment.');
    } finally {
      setSyncingDrafts(false);
    }
  }

  async function toggleHideBalance() {
    const next = !hideBalance;
    setHideBalance(next);
    await AsyncStorage.setItem(HIDE_BALANCE_KEY, next ? '1' : '0').catch(() => undefined);
  }

  const ink = isLight ? INK : colors.text;
  const sub = isLight ? MUTED : colors.textMuted;
  const incomeColor = isLight ? INCOME_GREEN : INCOME_GREEN_DARK;
  const expenseColor = isLight ? EXPENSE_RED : EXPENSE_RED_DARK;

  const greetingName =
    displayName || user?.email?.split('@')[0] || t('home.greeting.fallbackName');
  const greeting = greetingName
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

  const quickActions: {
    key: string;
    label: string;
    icon: ComponentProps<typeof FontAwesome>['name'];
    color: string;
    onPress: () => void;
  }[] = [
    {
      key: 'expense',
      label: t('home.addExpense'),
      icon: 'plus',
      color: BRAND_ORANGE,
      onPress: () => router.push({ pathname: '/expense-form', params: { type: 'expense' } }),
    },
    {
      key: 'income',
      label: t('home.addIncome'),
      icon: 'arrow-up',
      color: '#22A35A',
      onPress: () => router.push({ pathname: '/expense-form', params: { type: 'income' } }),
    },
    {
      key: 'transfer',
      label: t('home.transfer'),
      icon: 'exchange',
      color: TRANSFER_PINK,
      onPress: () => router.push('/transfer-form'),
    },
    {
      key: 'loan',
      label: t('home.addLoan'),
      icon: 'handshake-o',
      color: LOAN_BLUE,
      onPress: () => router.push(isGuest ? '/(tabs)/loans' : '/loan-form'),
    },
  ];

  if (loading && !hasLoadedOnce.current) {
    return <LoadingView />;
  }

  const screenBg = isLight ? '#FBF4EC' : colors.background;
  const incomeCardBg = isLight ? '#E7F6EC' : '#16291E';
  const expenseCardBg = isLight ? '#FCECEA' : '#331E1C';
  const openWallet = () => router.push('/(tabs)/accounts');
  const hourNow = now.getHours();
  const isNight = hourNow >= 19 || hourNow < 6;

  return (
    <View style={[styles.container, { backgroundColor: screenBg }]}>
      <View pointerEvents="none" style={styles.wash}>
        {isLight ? (
          <LinearGradient
            colors={['#FDE3D2', '#FBF4EC', '#FBF4EC']}
            locations={[0, 0.42, 1]}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <LinearGradient
            colors={['#3A241C', '#1A1518', colors.background]}
            locations={[0, 0.38, 1]}
            style={StyleSheet.absoluteFill}
          />
        )}
        <View style={[styles.washBlobA, !isLight && styles.washBlobADark]} />
        <View style={[styles.washBlobB, !isLight && styles.washBlobBDark]} />
        {!isLight ? <View style={styles.washBlobCDark} /> : null}
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, 12) + 8 }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load({ soft: true });
            }}
            tintColor={BRAND_ORANGE}
          />
        }>
        <View style={styles.header}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.greetLine}>
              <Text style={[styles.greetSmall, { color: ink }]}>
                {timeGreeting(
                  now,
                  t('home.greeting.morning'),
                  t('home.greeting.afternoon'),
                  t('home.greeting.evening'),
                  t('home.greeting.night')
                )}
              </Text>
              <DayPartMark night={isNight} />
            </View>
            <Text style={[styles.greetName, { color: ink }]} numberOfLines={2}>
              {greeting}
            </Text>
            <Text style={[styles.greetSub, { color: sub }]} numberOfLines={2}>
              {t('home.tagline')}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => router.push('/notifications')}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Notifications"
              style={[styles.bellBtn, { backgroundColor: isLight ? '#fff' : colors.card }]}>
              <FontAwesome name="bell-o" size={16} color={ink} />
              {hasUnread ? <View style={styles.bellDot} /> : null}
            </Pressable>
            <Pressable
              onPress={() => router.push('/profile')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Open profile"
              style={[
                styles.avatarBtn,
                { backgroundColor: colors.primarySoft, borderColor: isLight ? '#fff' : colors.border },
              ]}>
              {avatarUrl ? (
                <Image
                  source={{ uri: avatarUrl }}
                  style={styles.avatarImg}
                  onError={() => {
                    const fallback = authPictureUrl(user?.user_metadata as Record<string, unknown>);
                    if (fallback && fallback !== avatarUrl) setAvatarUrl(fallback);
                    else setAvatarUrl(null);
                  }}
                />
              ) : (
                <Text style={[styles.avatarInitial, { color: colors.primary }]}>
                  {greeting.charAt(0).toUpperCase() || 'U'}
                </Text>
              )}
            </Pressable>
          </View>
        </View>

        <LinearGradient
          colors={[colors.gradientFrom, BRAND_ORANGE, colors.gradientTo]}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.balanceCard}>
          <View style={styles.balanceSheen} />
          <View style={styles.balanceInner}>
            <View style={styles.walletIconBox}>
              <Image
                source={WALLET_LOGO}
                style={styles.walletLogo}
                resizeMode="contain"
                tintColor={BRAND_ORANGE}
              />
            </View>
            <Pressable onPress={openWallet} style={styles.balanceCopy} accessibilityRole="button">
              <Text style={styles.balanceLabel}>{t('home.totalBalance')}</Text>
              <MoneyFigure
                amount={wallet.total}
                symbol={symbol}
                color="#fff"
                size={28}
                hidden={hideBalance}
              />
              <Text style={styles.balanceMonthLabel}>{t('home.monthBalance')}</Text>
              <MoneyFigure
                amount={monthNet}
                symbol={symbol}
                color="#fff"
                size={16}
                hidden={hideBalance}
              />
            </Pressable>
            <View style={styles.balanceActions}>
              <Pressable
                onPress={() => void toggleHideBalance()}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={
                  hideBalance ? t('home.a11y.showBalances') : t('home.a11y.hideBalances')
                }
                style={styles.balanceActionBtn}>
                <FontAwesome name={hideBalance ? 'eye-slash' : 'eye'} size={15} color="#fff" />
              </Pressable>
              <Pressable
                onPress={openWallet}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('home.a11y.openWallet')}
                style={styles.balanceActionBtn}>
                <FontAwesome name="chevron-right" size={13} color="#fff" />
              </Pressable>
            </View>
          </View>
        </LinearGradient>

        <View style={styles.statsRow}>
          <View style={[styles.statCard, { backgroundColor: incomeCardBg }]}>
            <View style={styles.sparkWrap} pointerEvents="none">
              <SparkArea points={incomeSeries} color={incomeColor} />
            </View>
            <View style={styles.statHead}>
              <View style={[styles.statBadge, { backgroundColor: '#22A35A' }]}>
                <FontAwesome name="arrow-up" size={11} color="#fff" />
              </View>
              <Text style={[styles.statLabel, { color: incomeColor }]}>{t('home.income')}</Text>
            </View>
            <MoneyFigure amount={totals.monthIncome} symbol={symbol} color={ink} size={18} />
            <Text style={[styles.statPct, { color: incomeColor }]}>
              {incomePct == null ? ' ' : `${incomePct >= 0 ? '+' : ''}${incomePct}%`}
            </Text>
          </View>

          <View style={[styles.statCard, { backgroundColor: expenseCardBg }]}>
            <View style={styles.sparkWrap} pointerEvents="none">
              <SparkArea points={spendSeries} color={expenseColor} />
            </View>
            <View style={styles.statHead}>
              <View style={[styles.statBadge, { backgroundColor: '#E4564A' }]}>
                <FontAwesome name="arrow-down" size={11} color="#fff" />
              </View>
              <Text style={[styles.statLabel, { color: expenseColor }]}>{t('home.expenses')}</Text>
            </View>
            <MoneyFigure amount={totals.month} symbol={symbol} color={ink} size={18} />
            <Text style={[styles.statPct, { color: expenseColor }]}>
              {spendPct == null ? ' ' : `${spendPct >= 0 ? '+' : ''}${spendPct}%`}
            </Text>
          </View>
        </View>

        {isGuest ? (
          <Pressable
            onPress={() => router.push('/(auth)/signup')}
            style={[
              styles.draftBanner,
              { backgroundColor: colors.primarySoft, borderColor: BRAND_ORANGE },
            ]}>
            <Text style={{ color: colors.primaryDark, fontWeight: '700', flex: 1 }}>
              {t('home.guestBanner')}
            </Text>
          </Pressable>
        ) : null}

        {pendingCaptureCount > 0 && !isGuest ? (
          <Pressable
            onPress={() => router.push('/balance-checks' as Href)}
            style={[
              styles.draftBanner,
              { backgroundColor: colors.primarySoft, borderColor: BRAND_ORANGE },
            ]}>
            <Text style={{ color: colors.primaryDark, fontWeight: '700', flex: 1 }}>
              {pendingCaptureCount} bank alert{pendingCaptureCount === 1 ? '' : 's'} waiting to
              confirm
            </Text>
            <Text style={{ color: BRAND_ORANGE, fontWeight: '800' }}>Review ›</Text>
          </Pressable>
        ) : null}

        {pendingDrafts > 0 && !isGuest ? (
          <View
            style={[
              styles.draftBanner,
              { backgroundColor: colors.primarySoft, borderColor: BRAND_ORANGE },
            ]}>
            <Text style={{ color: colors.primaryDark, fontWeight: '700', flex: 1 }}>
              {t('home.pendingDrafts', undefined, { n: pendingDrafts })}
            </Text>
            <Pressable onPress={() => void onRetryDrafts()} disabled={syncingDrafts} hitSlop={8}>
              <Text style={{ color: BRAND_ORANGE, fontWeight: '800' }}>
                {syncingDrafts ? '…' : t('home.sync')}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {recurringWarning ? (
          <View
            style={[
              styles.draftBanner,
              { backgroundColor: colors.primarySoft, borderColor: expenseColor },
            ]}>
            <Text style={{ color: expenseColor, fontWeight: '700', flex: 1 }}>
              Recurring skipped: {recurringWarning}
            </Text>
          </View>
        ) : null}

        <Text style={[styles.sectionTitle, { color: ink }]}>{t('home.quickActions')}</Text>
        <View style={styles.quickRow}>
          {quickActions.map((action) => (
            <Pressable
              key={action.key}
              onPress={action.onPress}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              style={({ pressed }) => [styles.quickItem, { opacity: pressed ? 0.82 : 1 }]}>
              <View style={[styles.quickCircle, { backgroundColor: action.color }]}>
                <FontAwesome name={action.icon} size={18} color="#fff" />
              </View>
              <Text style={[styles.quickLabel, { color: ink }]}>{action.label}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.sectionHead}>
          <Text style={[styles.sectionTitle, { color: ink, marginTop: 0, paddingHorizontal: 0 }]}>
            {t('home.recent')}
          </Text>
          <Pressable onPress={() => router.push('/transactions' as never)} hitSlop={8}>
            <Text style={styles.seeAll}>{t('home.seeAll')}</Text>
          </Pressable>
        </View>

        <ErrorText message={error} />

        <View style={[styles.txCard, { backgroundColor: isLight ? '#fff' : colors.card }]}>
          {recent.length === 0 ? (
            <EmptyState
              icon="credit-card"
              title={t('home.emptyTitle')}
              body={t('home.emptyBody')}
            />
          ) : (
            recent.map((expense, index) => {
              const isIncome = expense.type === 'income';
              const isTransfer = expense.type === 'transfer';
              const isLoan = expense.type === 'loan' || isLoanLedgerCategory(expense.category);
              const loanIn = isLoanMoneyInCategory(expense.category);
              const moneyIn = isIncome || loanIn;
              const catColor = getCategoryColor(expense.category);
              const amountColor = moneyIn ? incomeColor : isTransfer ? sub : expenseColor;
              const amountPrefix = moneyIn ? '+ ' : isTransfer ? '↔ ' : isLoan ? '− ' : '- ';
              const open = transactionScreen(expense);
              const title = formatTransactionTitle(expense, accountNames);
              return (
                <Pressable
                  key={expense.id}
                  onPress={() => router.push(open)}
                  style={({ pressed }) => [
                    styles.txRow,
                    { opacity: pressed ? 0.85 : 1 },
                    index < recent.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: isLight ? '#E8E6E1' : colors.border,
                    },
                  ]}>
                  <View style={[styles.txIcon, { backgroundColor: catColor }]}>
                    <FontAwesome name={getCategoryIcon(expense.category)} size={15} color="#fff" />
                  </View>
                  <View style={styles.txMeta}>
                    <Text style={[styles.txTitle, { color: ink }]} numberOfLines={1}>
                      {title}
                    </Text>
                    <Text style={{ color: sub, fontSize: 12, marginTop: 2 }}>
                      {safeFormatDate(expense.spent_at)}
                    </Text>
                  </View>
                  <Text
                    style={{
                      color: amountColor,
                      fontWeight: '700',
                      fontSize: 14,
                      letterSpacing: 0.2,
                    }}>
                    {amountPrefix}
                    {formatMoney(displayedTxAmount(expense))}
                  </Text>
                </Pressable>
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
  wash: { ...StyleSheet.absoluteFill, height: 280 },
  washBlobA: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(255, 186, 140, 0.28)',
    top: -70,
    right: -40,
  },
  washBlobB: {
    position: 'absolute',
    width: 160,
    height: 160,
    borderRadius: 80,
    backgroundColor: 'rgba(255, 214, 170, 0.4)',
    top: 40,
    left: -70,
  },
  washBlobADark: {
    backgroundColor: 'rgba(255, 150, 110, 0.26)',
  },
  washBlobBDark: {
    backgroundColor: 'rgba(255, 175, 130, 0.3)',
  },
  washBlobCDark: {
    position: 'absolute',
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: 'rgba(255, 120, 80, 0.18)',
    top: 110,
    right: -50,
  },
  content: { paddingBottom: 28, paddingHorizontal: 20 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 18,
    gap: 12,
  },
  greetSmall: { fontSize: 16, fontWeight: '500', letterSpacing: -0.2 },
  greetLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  greetName: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
    marginTop: 2,
    lineHeight: 28,
    paddingRight: 4,
  },
  greetSub: { fontSize: 12.5, fontWeight: '500', marginTop: 6 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bellBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1A1D26',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  avatarBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: '#1A1D26',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  avatarImg: { width: 42, height: 42, borderRadius: 21 },
  avatarInitial: { fontSize: 16, fontWeight: '700' },
  bellDot: {
    position: 'absolute',
    top: 10,
    right: 11,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: BRAND_ORANGE,
  },
  balanceCard: {
    borderRadius: 30,
    paddingVertical: 20,
    paddingHorizontal: 18,
    overflow: 'hidden',
    shadowColor: BRAND_ORANGE,
    shadowOpacity: 0.38,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  balanceSheen: {
    position: 'absolute',
    top: -30,
    left: -20,
    width: 180,
    height: 120,
    borderRadius: 90,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  balanceInner: { flexDirection: 'row', alignItems: 'center' },
  walletIconBox: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#C2410C',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  walletLogo: { width: 38, height: 38 },
  balanceCopy: { flex: 1, marginLeft: 14, minWidth: 0, gap: 2 },
  balanceLabel: {
    color: 'rgba(255,255,255,0.95)',
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.15,
    marginBottom: 2,
  },
  balanceMonthLabel: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.1,
    marginTop: 10,
    marginBottom: 2,
  },
  balanceActions: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 18,
    paddingLeft: 6,
    alignSelf: 'stretch',
    paddingVertical: 4,
  },
  balanceActionBtn: { padding: 4 },
  statsRow: { flexDirection: 'row', gap: 12, marginTop: 14 },
  statCard: {
    flex: 1,
    borderRadius: 22,
    paddingTop: 14,
    paddingHorizontal: 14,
    paddingBottom: 12,
    minHeight: 118,
    overflow: 'hidden',
  },
  sparkWrap: { position: 'absolute', right: 8, bottom: 8 },
  statHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8, zIndex: 1 },
  statBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statLabel: { fontSize: 13, fontWeight: '700', letterSpacing: 0.1 },
  statPct: { fontSize: 12, fontWeight: '700', marginTop: 6, zIndex: 1, letterSpacing: 0.2 },
  draftBanner: {
    marginTop: 14,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
    marginTop: 22,
  },
  quickRow: {
    flexDirection: 'row',
    marginTop: 14,
    justifyContent: 'space-between',
  },
  quickItem: { width: '23%', alignItems: 'center', gap: 8 },
  quickCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1A1D26',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  quickLabel: { fontSize: 11, fontWeight: '700', textAlign: 'center', lineHeight: 14 },
  sectionHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 24,
    marginBottom: 12,
  },
  seeAll: { color: BRAND_ORANGE, fontWeight: '700', fontSize: 13 },
  txCard: {
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
  },
  txIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txMeta: { flex: 1, minWidth: 0 },
  txTitle: { fontSize: 14.5, fontWeight: '700' },
});
