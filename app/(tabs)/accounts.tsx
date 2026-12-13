import FontAwesome from '@expo/vector-icons/FontAwesome';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { formatDistanceToNow, parseISO } from 'date-fns';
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

import { AccountCardStack } from '@/components/AccountCardStack';
import { AccountIcon } from '@/components/AccountIcon';
import { MoneyFigure } from '@/components/MoneyFigure';
import { ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import { WalletDarkAtmosphere, WalletHeroShell } from '@/components/WalletBackdrop';
import type { Account } from '@/constants/Banks';
import { getCategoryColor, getCategoryIcon, isLoanMoneyInCategory } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { APP_FONT_FAMILY, SCRIPT_FONT_FAMILY } from '@/constants/Typography';
import {
  accountHasFunds,
  archiveAccount,
  deleteAccount,
  listAccounts,
  savingsFlagMap,
  splitWallet,
  unarchiveAccount,
} from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import {
  displayedTxAmount,
  formatTransactionDescription,
  formatTransactionTitle,
  listExpensesForAccount,
  transactionScreen,
} from '@/lib/expenses';
import { guestAccountSlots } from '@/lib/guest';
import { useLanguage } from '@/lib/i18n';
import { getUnreadInboxCount, subscribeInbox } from '@/lib/notificationInbox';
import {
  authPictureUrl,
  ensureProfile,
  friendlyDbError,
  peekCachedAvatarUrl,
  resolveAvatarDisplayUrl,
} from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { confirmAction, showMessage } from '@/lib/uiFeedback';
import type { Expense } from '@/types/expense';

const PAGE_BG_DARK = '#0C0D11';
const PAGE_BG_LIGHT = '#FFFFFF';
const PANEL_BG_DARK = '#1C1F27';
const PANEL_BG_LIGHT = '#F4F5F7';
const CHIP_IDLE_DARK = '#2A2F3A';
const CHIP_IDLE_LIGHT = '#E5E7EB';
const ACCENT = '#FF5B3D';
const HIDE_BALANCE_KEY = 'wallex_hide_wallet_balance';

const SUMMARY_ICON: Record<string, string> = {
  bank: '#E53935',
  wallet: '#FF5B3D',
  cash: '#FF5B3D',
};

function kindLabel(kind: Account['kind']) {
  if (kind === 'cash') return 'Cash wallet';
  if (kind === 'wallet') return 'Mobile wallet';
  if (kind === 'bank') return 'Bank account';
  return 'Custom account';
}

function formatHolderName(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function relativeShort(value: string) {
  try {
    const iso = value.includes('T') ? value : `${value}T12:00:00`;
    const parsed = parseISO(iso);
    if (Number.isNaN(parsed.getTime())) return value;
    const raw = formatDistanceToNow(parsed, { addSuffix: true });
    return raw
      .replace(/^about /i, '')
      .replace(/^less than a minute ago$/i, 'just now')
      .replace(/(\d+)\s+minutes? ago/i, '$1m ago')
      .replace(/(\d+)\s+hours? ago/i, '$1h ago')
      .replace(/(\d+)\s+days? ago/i, '$1d ago')
      .replace(/(\d+)\s+months? ago/i, '$1mo ago')
      .replace(/(\d+)\s+years? ago/i, '$1y ago')
      .replace(/^a minute ago$/i, '1m ago')
      .replace(/^an hour ago$/i, '1h ago')
      .replace(/^a day ago$/i, '1d ago')
      .replace(/^a month ago$/i, '1mo ago')
      .replace(/^a year ago$/i, '1y ago');
  } catch {
    return value;
  }
}

type FilterKey = 'all' | Account['kind'] | 'savings' | 'archived';

const FILTER_KEYS: FilterKey[] = ['all', 'bank', 'wallet', 'cash', 'custom', 'savings', 'archived'];

export default function AccountsScreen() {
  // Wallet hero is always vibrant coral orange -> crisp white status bar icons on focus.
  useFocusedStatusBar('light');

  const scheme = useColorScheme();
  const colors = Colors[scheme];
  const isDark = scheme === 'dark';
  const { t } = useLanguage();
  const filterLabels: Record<FilterKey, string> = {
    all: t('wallet.filter.all'),
    bank: t('wallet.filter.banks'),
    wallet: t('wallet.filter.wallets'),
    cash: t('wallet.filter.cash'),
    custom: t('wallet.filter.custom'),
    savings: t('wallet.filter.savings'),
    archived: t('wallet.filter.archived'),
  };
  const FILTERS = FILTER_KEYS.map((key) => ({ key, label: filterLabels[key] }));
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { formatMoney, symbol } = useCurrency();
  const cachedAccounts =
    cacheGet<Account[]>('accounts:true') ?? cacheGet<Account[]>('accounts:false');
  const [accounts, setAccounts] = useState<Account[]>(cachedAccounts ?? []);
  const [holderName, setHolderName] = useState('Card holder');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(cachedAccounts === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuAccount, setMenuAccount] = useState<Account | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [activity, setActivity] = useState<Expense[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityTick, setActivityTick] = useState(0);
  const [hideBalance, setHideBalance] = useState(false);
  const [hasUnread, setHasUnread] = useState(false);

  const busyRef = useRef(false);

  const pageBg = isDark ? PAGE_BG_DARK : PAGE_BG_LIGHT;
  const panelBg = isDark ? PANEL_BG_DARK : PANEL_BG_LIGHT;
  const chipIdle = isDark ? CHIP_IDLE_DARK : CHIP_IDLE_LIGHT;
  const bodyInk = isDark ? '#F8FAFC' : '#1A1D26';
  const bodyMuted = isDark ? '#94A3B8' : '#5C6378';
  const summaryCardBg = isDark ? PANEL_BG_DARK : '#FFFFFF';
  const summaryInk = isDark ? '#F8FAFC' : '#1A1D26';
  const summaryMuted = isDark ? '#94A3B8' : '#5C6378';
  const moveMoneyBg = isDark ? PANEL_BG_DARK : '#FFFFFF';
  const moveMoneyInk = isDark ? '#F8FAFC' : '#1A1D26';
  const filterIdleText = isDark ? '#FFFFFF' : '#1A1D26';
  const activityBorder = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
  const incomeGreen = isDark ? '#4ADE80' : '#15803D';
  const expenseRed = isDark ? '#F87171' : '#DC2626';
  const transferMuted = isDark ? '#94A3B8' : '#5C6378';

  const accountNames = useMemo(
    () => Object.fromEntries(accounts.map((a) => [a.id, a.name])),
    [accounts]
  );
  const savingsIds = useMemo(() => savingsFlagMap(accounts), [accounts]);

  useEffect(() => {
    void AsyncStorage.getItem(HIDE_BALANCE_KEY).then((raw) => {
      if (raw === '1') setHideBalance(true);
    });
  }, []);

  useEffect(() => {
    const refreshUnread = () => {
      void getUnreadInboxCount().then((n) => setHasUnread(n > 0));
    };
    refreshUnread();
    return subscribeInbox(refreshUnread);
  }, []);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [data, profile] = await Promise.all([
        listAccounts(true),
        user ? ensureProfile(user.id).catch(() => null) : Promise.resolve(null),
      ]);
      setAccounts(data);
      setActivityTick((n) => n + 1);
      const raw =
        profile?.display_name?.trim() ||
        user?.user_metadata?.full_name?.trim?.() ||
        user?.user_metadata?.name?.trim?.() ||
        user?.email?.split('@')[0] ||
        'Card holder';
      setHolderName(formatHolderName(String(raw)));
      const avatarPath = profile?.avatar_path ?? null;
      const oauthPic = authPictureUrl(user?.user_metadata as Record<string, unknown>);
      const instant = (avatarPath ? peekCachedAvatarUrl(avatarPath) : null) || oauthPic;
      if (instant) setAvatarUrl(instant);
      void resolveAvatarDisplayUrl({
        avatarPath,
        authMeta: (user?.user_metadata ?? null) as Record<string, unknown> | null,
        userId: user?.id ?? null,
      })
        .then((signed) => {
          if (signed) setAvatarUrl(signed);
          else if (!avatarPath && !oauthPic) setAvatarUrl(null);
        })
        .catch(() => {
          if (!instant && oauthPic) setAvatarUrl(oauthPic);
        });
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    setAccounts([]);
    setActivity([]);
    setError(null);
    setLoading(true);
    if (user) void load();
  }, [user?.id, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  async function toggleHideBalance() {
    const next = !hideBalance;
    setHideBalance(next);
    await AsyncStorage.setItem(HIDE_BALANCE_KEY, next ? '1' : '0').catch(() => undefined);
  }

  async function promptTransferFundsFirst(account: Account, action: 'archive' | 'delete') {
    const others = accounts.filter((a) => !a.is_archived && a.id !== account.id);
    setMenuAccount(null);
    setConfirmDelete(false);
    const verb = action === 'archive' ? 'archive' : 'delete';
    if (others.length === 0) {
      showMessage(
        'Transfer funds first',
        `This account still has money in it. Add another account, transfer the balance there, then you can ${verb} this one.`
      );
      return;
    }
    const go = await confirmAction(
      'Transfer funds first',
      `This account still has ${formatMoney(account.balance)}. Transfer it to another account, then ${verb}.`,
      { confirmLabel: 'Transfer', cancelLabel: 'Cancel' }
    );
    if (go) {
      router.push({ pathname: '/transfer-form', params: { from: account.id, move: 'all' } });
    }
  }

  async function onArchive() {
    if (!menuAccount || busyRef.current) return;
    if (accountHasFunds(menuAccount.balance)) {
      await promptTransferFundsFirst(menuAccount, 'archive');
      return;
    }
    const target = menuAccount;
    const ok = await confirmAction(
      'Archive this account?',
      'Archive hides an empty account from your active wallet. Transactions stay in history. You can restore it anytime from the Archived filter.',
      { confirmLabel: 'Archive', cancelLabel: 'Cancel' }
    );
    if (!ok) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await archiveAccount(target.id);
      setMenuAccount(null);
      await load();
    } catch (err) {
      const msg = friendlyDbError(err);
      setError(msg);
      showMessage('Could not archive', msg);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function onRestore() {
    if (!menuAccount || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await unarchiveAccount(menuAccount.id);
      setMenuAccount(null);
      setFilter('all');
      await load();
    } catch (err) {
      const msg = friendlyDbError(err);
      setError(msg);
      showMessage('Could not restore', msg);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function onDelete() {
    if (!menuAccount || busyRef.current) return;
    if (accountHasFunds(menuAccount.balance)) {
      await promptTransferFundsFirst(menuAccount, 'delete');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await deleteAccount(menuAccount.id, user?.id);
      setConfirmDelete(false);
      setMenuAccount(null);
      await load();
    } catch (err) {
      const msg = friendlyDbError(err);
      setError(msg);
      showMessage('Could not delete', msg);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const netWorth = useMemo(() => splitWallet(accounts), [accounts]);
  const archivedAccounts = useMemo(() => accounts.filter((a) => a.is_archived), [accounts]);
  const activeAccounts = useMemo(() => accounts.filter((a) => !a.is_archived), [accounts]);
  const guestSlots = useMemo(
    () => (isGuest ? guestAccountSlots(activeAccounts) : null),
    [isGuest, activeAccounts]
  );
  const canAddAccount = !isGuest || Boolean(guestSlots?.canAdd);

  function onAddAccount() {
    if (!canAddAccount) {
      showMessage(
        'Guest limit',
        'Guest mode includes one cash wallet and one bank or mobile account. Create an account to add more.'
      );
      return;
    }
    router.push('/account-form');
  }
  const savingsAccounts = useMemo(
    () => activeAccounts.filter((a) => a.is_savings),
    [activeAccounts]
  );

  // Reconcile summary buckets: include ALL active non-savings accounts (folding custom into Wallets)
  // and surface Savings explicitly underneath when present so Total Balance always reconciles 100%.
  const kindTotals = useMemo(() => {
    const map = { bank: 0, wallet: 0, cash: 0 };
    for (const a of activeAccounts) {
      if (a.is_savings) continue;
      if (a.kind === 'bank') map.bank += Number(a.balance) || 0;
      else if (a.kind === 'cash') map.cash += Number(a.balance) || 0;
      else map.wallet += Number(a.balance) || 0;
    }
    return map;
  }, [activeAccounts]);

  const filtered = useMemo(() => {
    if (filter === 'archived') return archivedAccounts;
    if (filter === 'savings') return savingsAccounts;
    if (filter === 'all') return activeAccounts;
    return activeAccounts.filter((a) => a.kind === filter && !a.is_savings);
  }, [activeAccounts, archivedAccounts, savingsAccounts, filter]);

  const availableFilters = useMemo(() => {
    return FILTERS.filter((f) => {
      if (f.key === 'all') return true;
      if (f.key === 'archived') return archivedAccounts.length > 0;
      if (f.key === 'savings') return savingsAccounts.length > 0;
      return activeAccounts.some((a) => a.kind === f.key && !a.is_savings);
    });
  }, [FILTERS, activeAccounts, archivedAccounts, savingsAccounts]);

  const activeAccount = filtered[activeIndex] ?? filtered[0] ?? null;
  const avatarInitial = holderName.trim().charAt(0).toUpperCase() || 'U';

  useEffect(() => {
    if (filter === 'all') return;
    if (!availableFilters.some((f) => f.key === filter)) {
      setFilter('all');
      setActiveIndex(0);
    }
  }, [availableFilters, filter]);

  useEffect(() => {
    if (filtered.length === 0) {
      if (activeIndex !== 0) setActiveIndex(0);
      return;
    }
    if (activeIndex > filtered.length - 1) {
      setActiveIndex(filtered.length - 1);
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!activeAccount) {
      setActivity([]);
      return;
    }
    let alive = true;
    const cached = cacheGet<Expense[]>(`expenses:account:${activeAccount.id}:8`);
    if (cached) {
      setActivity(cached);
      setActivityLoading(false);
    } else {
      setActivityLoading(true);
    }
    listExpensesForAccount(activeAccount.id, 8)
      .then((rows) => {
        if (alive) setActivity(rows);
      })
      .catch(() => {
        if (alive) setActivity([]);
      })
      .finally(() => {
        if (alive) setActivityLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeAccount?.id, activityTick]);

  function onFilterChange(next: FilterKey) {
    setFilter(next);
    setActiveIndex(0);
  }

  function openMenu(account: Account) {
    setConfirmDelete(false);
    setMenuAccount(account);
  }

  if (loading) return <LoadingView />;

  const kindColumns: {
    key: string;
    label: string;
    icon: 'university' | 'credit-card' | 'money';
    value: number;
  }[] = [
    { key: 'bank', label: t('wallet.summary.banks'), icon: 'university', value: kindTotals.bank },
    {
      key: 'wallet',
      label: t('wallet.summary.wallets'),
      icon: 'credit-card',
      value: kindTotals.wallet,
    },
    { key: 'cash', label: t('wallet.summary.cash'), icon: 'money', value: kindTotals.cash },
  ];

  return (
    <View style={[styles.container, { backgroundColor: pageBg }]}>
      <WalletDarkAtmosphere height={900} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor="#fff"
          />
        }>
        <View style={styles.heroBlock}>
          <WalletHeroShell
            height={300 + Math.max(insets.top, 12)}
            waveStartY={155 + Math.max(insets.top, 12)}
          />
          <View style={[styles.hero, { paddingTop: Math.max(insets.top, 12) + 10 }]}>
            <View style={styles.heroHeader}>
              <Text style={styles.heroTitle}>{t('wallet.title')}</Text>
              <View style={styles.heroActions}>
                <Pressable
                  onPress={() => router.push('/notifications')}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Notifications"
                  style={styles.bellBtn}>
                  <FontAwesome name="bell-o" size={16} color="#fff" />
                  {hasUnread ? <View style={styles.bellDot} /> : null}
                </Pressable>
                <Pressable
                  onPress={() => router.push('/profile')}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Open profile"
                  style={styles.avatarBtn}>
                  {avatarUrl ? (
                    <Image
                      source={{ uri: avatarUrl }}
                      style={styles.avatarImg}
                      onError={() => {
                        const fallback = authPictureUrl(
                          user?.user_metadata as Record<string, unknown>
                        );
                        if (fallback && fallback !== avatarUrl) setAvatarUrl(fallback);
                        else setAvatarUrl(null);
                      }}
                    />
                  ) : (
                    <Text style={styles.avatarInitial}>{avatarInitial}</Text>
                  )}
                </Pressable>
              </View>
            </View>

            <View style={styles.balanceRow}>
              <View style={styles.balanceCol}>
                <Text style={styles.balanceLabel}>{t('wallet.totalBalance')}</Text>
                <View style={styles.balanceAmountRow}>
                  <MoneyFigure
                    amount={netWorth.total}
                    symbol={symbol}
                    color="#fff"
                    size={36}
                    hidden={hideBalance}
                  />
                  <Pressable
                    onPress={() => void toggleHideBalance()}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={
                      hideBalance ? t('home.a11y.showBalances') : t('home.a11y.hideBalances')
                    }
                    style={styles.eyeBtn}>
                    <FontAwesome name={hideBalance ? 'eye-slash' : 'eye'} size={16} color="#fff" />
                  </Pressable>
                </View>
              </View>
              <View style={styles.taglineCol}>
                <Text style={styles.tagline}>
                  {t('wallet.taglineLine1')}
                  {'\n'}
                  {t('wallet.taglineLine2')}
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.body}>
          <View style={[styles.summaryCardWrap, { backgroundColor: summaryCardBg }]}>
            <View style={styles.summaryCard}>
              {kindColumns.map((col, index) => (
                <View key={col.key} style={styles.summaryColWrap}>
                  {index > 0 ? (
                    <View
                      style={[
                        styles.summarySep,
                        {
                          backgroundColor: isDark
                            ? 'rgba(255,255,255,0.08)'
                            : 'rgba(0,0,0,0.08)',
                        },
                      ]}
                    />
                  ) : null}
                  <View style={styles.summaryInner}>
                    <FontAwesome
                      name={col.icon}
                      size={16}
                      color={SUMMARY_ICON[col.key] ?? ACCENT}
                    />
                    <Text style={[styles.summaryLabel, { color: summaryMuted }]}>{col.label}</Text>
                    <MoneyFigure
                      amount={col.value}
                      symbol={symbol}
                      color={summaryInk}
                      size={15}
                      hidden={hideBalance}
                    />
                  </View>
                </View>
              ))}
            </View>
            {netWorth.hasSavings ? (
              <Pressable
                onPress={() => onFilterChange('savings')}
                style={[
                  styles.savingsFoot,
                  {
                    borderTopColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                  },
                ]}>
                <FontAwesome name="shield" size={12} color={ACCENT} />
                <Text style={{ color: summaryMuted, fontSize: 12, fontWeight: '600', flex: 1 }}>
                  Savings accounts included in total
                </Text>
                <MoneyFigure
                  amount={netWorth.savings}
                  symbol={symbol}
                  color={summaryInk}
                  size={13}
                  hidden={hideBalance}
                />
              </Pressable>
            ) : null}
          </View>

          <View style={styles.actionRow}>
            <Pressable
              onPress={onAddAccount}
              style={({ pressed }) => [
                styles.actionPill,
                styles.actionPrimary,
                {
                  backgroundColor: ACCENT,
                  opacity: pressed ? 0.9 : canAddAccount ? 1 : 0.5,
                },
              ]}>
              <FontAwesome name="plus" size={14} color="#fff" />
              <Text style={styles.actionPrimaryText}>{t('wallet.addAccount')}</Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/transfer-form')}
              style={({ pressed }) => [
                styles.actionPill,
                styles.actionSecondary,
                {
                  backgroundColor: moveMoneyBg,
                  opacity: pressed ? 0.9 : 1,
                  borderWidth: isDark ? 0 : StyleSheet.hairlineWidth,
                  borderColor: 'rgba(0,0,0,0.1)',
                },
              ]}>
              <FontAwesome name="exchange" size={14} color={moveMoneyInk} />
              <Text style={[styles.actionSecondaryText, { color: moveMoneyInk }]}>
                {t('wallet.moveMoney')}
              </Text>
            </Pressable>
          </View>

          <ErrorText message={error} />

          {activeAccounts.length === 0 && archivedAccounts.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: panelBg }]}>
              <View style={styles.emptyIcon}>
                <FontAwesome name="credit-card" size={28} color={ACCENT} />
              </View>
              <Text style={[styles.emptyTitle, { color: bodyInk }]}>{t('wallet.emptyTitle')}</Text>
              <Text style={[styles.emptyBody, { color: bodyMuted }]}>{t('wallet.emptyBody')}</Text>
              <PrimaryButton label={t('wallet.emptyCta')} onPress={onAddAccount} gradient />
            </View>
          ) : (
            <>
              {availableFilters.length > 1 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filterRow}>
                  {availableFilters.map((f) => {
                    const active = filter === f.key;
                    return (
                      <Pressable
                        key={f.key}
                        onPress={() => onFilterChange(f.key)}
                        style={[
                          styles.filterPill,
                          {
                            backgroundColor: active ? ACCENT : chipIdle,
                          },
                        ]}>
                        <Text
                          style={[
                            styles.filterPillText,
                            { color: active ? '#fff' : filterIdleText },
                          ]}>
                          {f.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {filtered.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: panelBg }]}>
                  <Text style={[styles.emptyTitle, { color: bodyInk }]}>
                    {filter === 'archived'
                      ? t('wallet.empty.archivedTitle')
                      : filter === 'savings'
                        ? t('wallet.empty.savingsTitle')
                        : t('wallet.empty.filterTitle')}
                  </Text>
                  <Text style={[styles.emptyBody, { color: bodyMuted }]}>
                    {filter === 'archived'
                      ? t('wallet.empty.archivedBody')
                      : filter === 'savings'
                        ? t('wallet.empty.savingsBody')
                        : t('wallet.empty.filterBody')}
                  </Text>
                </View>
              ) : (
                <>
                  <AccountCardStack
                    accounts={filtered}
                    symbol={symbol}
                    holderName={holderName}
                    activeIndex={activeIndex}
                    onIndexChange={setActiveIndex}
                    onPressMenu={openMenu}
                    onLongPress={openMenu}
                  />

                  {activeAccount ? (
                    <View style={[styles.activityPanel, { backgroundColor: panelBg }]}>
                      <View style={styles.activityHeader}>
                        <Text style={[styles.activityHeading, { color: bodyInk }]}>
                          {t('wallet.activity')}
                        </Text>
                        <Pressable
                          onPress={() =>
                            router.push({
                              pathname: '/account-activity' as never,
                              params: {
                                accountId: activeAccount.id,
                                name: activeAccount.name,
                              },
                            })
                          }
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={t('wallet.viewAll')}>
                          <Text style={styles.viewAll}>{t('wallet.viewAll')}</Text>
                        </Pressable>
                      </View>

                      {activityLoading ? (
                        <Text style={[styles.activityEmpty, { color: bodyMuted }]}>
                          {t('common.loading')}
                        </Text>
                      ) : activity.length === 0 ? (
                        <Text style={[styles.activityEmpty, { color: bodyMuted }]}>
                          {t('wallet.activityEmpty')}
                        </Text>
                      ) : (
                        activity.map((tx, index) => {
                          const isIncome = tx.type === 'income';
                          const isTransfer = tx.type === 'transfer';
                          const transferIn =
                            isTransfer && tx.to_account_id === activeAccount.id;
                          const transferOut =
                            isTransfer && tx.account_id === activeAccount.id;
                          const moneyIn = isIncome || isLoanMoneyInCategory(tx.category) || transferIn;
                          const catColor = getCategoryColor(tx.category);
                          const open = transactionScreen(tx);
                          const when = relativeShort(tx.created_at || tx.spent_at);
                          const title = formatTransactionTitle(tx, accountNames, savingsIds);
                          const subtitle = formatTransactionDescription(tx, accountNames, savingsIds);
                          const rowAmount =
                            transferOut && (Number(tx.fee_amount) || 0) > 0
                              ? (Number(tx.amount) || 0) + (Number(tx.fee_amount) || 0)
                              : displayedTxAmount(tx);
                          return (
                            <Pressable
                              key={tx.id}
                              onPress={() => router.push(open)}
                              style={[
                                styles.activityRow,
                                index < activity.length - 1 && {
                                  borderBottomWidth: StyleSheet.hairlineWidth,
                                  borderBottomColor: activityBorder,
                                },
                              ]}>
                              <View
                                style={[
                                  styles.activityIcon,
                                  { backgroundColor: catColor + '28' },
                                ]}>
                                <FontAwesome
                                  name={getCategoryIcon(tx.category)}
                                  size={14}
                                  color={catColor}
                                />
                              </View>
                              <View style={{ flex: 1, minWidth: 0 }}>
                                <Text
                                  style={[styles.activityTitle, { color: bodyInk }]}
                                  numberOfLines={1}>
                                  {title}
                                </Text>
                                <Text
                                  style={[styles.activityMeta, { color: bodyMuted }]}
                                  numberOfLines={1}>
                                  {subtitle}
                                </Text>
                              </View>
                              <View style={styles.activityRight}>
                                <MoneyFigure
                                  amount={rowAmount}
                                  symbol={symbol}
                                  color={
                                    isTransfer && !transferIn && !transferOut
                                      ? transferMuted
                                      : moneyIn
                                        ? incomeGreen
                                        : expenseRed
                                  }
                                  size={14}
                                  prefix={
                                    isTransfer && !transferIn && !transferOut
                                      ? ''
                                      : moneyIn
                                        ? '+ '
                                        : '- '
                                  }
                                />
                                <Text style={[styles.activityWhen, { color: bodyMuted }]}>
                                  {when}
                                </Text>
                              </View>
                            </Pressable>
                          );
                        })
                      )}
                    </View>
                  ) : null}
                </>
              )}
            </>
          )}
        </View>
      </ScrollView>

      <Modal
        visible={menuAccount != null}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        onRequestClose={() => {
          setConfirmDelete(false);
          setMenuAccount(null);
        }}>
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              setConfirmDelete(false);
              setMenuAccount(null);
            }}
          />
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16) + 8,
              },
            ]}>
            <View
              style={[
                styles.sheetHandle,
                { backgroundColor: isDark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.16)' },
              ]}
            />
            {menuAccount ? (
              <View style={styles.sheetHeader}>
                <AccountIcon
                  name={menuAccount.name}
                  kind={menuAccount.kind}
                  size={48}
                  iconPath={menuAccount.icon_path}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.sheetTitle, { color: colors.text }]} numberOfLines={1}>
                    {menuAccount.name}
                  </Text>
                  <Text style={[styles.sheetSub, { color: colors.textMuted }]}>
                    {confirmDelete
                      ? accountHasFunds(menuAccount.balance)
                        ? 'Move the remaining money to another account first.'
                        : 'This permanently deletes the account. Past transactions stay in history.'
                      : `${kindLabel(menuAccount.kind)}${
                          menuAccount.is_savings ? ' · Savings' : ''
                        } · ${formatMoney(menuAccount.balance)}${
                          menuAccount.is_archived ? ' · Archived' : ''
                        }`}
                  </Text>
                </View>
              </View>
            ) : null}

            {!confirmDelete ? (
              <>
                <Pressable
                  onPress={() => {
                    if (!menuAccount) return;
                    const id = menuAccount.id;
                    setMenuAccount(null);
                    router.push({ pathname: '/account-form', params: { id } });
                  }}
                  disabled={busy}
                  style={[styles.sheetRow, { borderColor: colors.border }]}>
                  <FontAwesome name="pencil" size={16} color={colors.text} />
                  <Text style={[styles.sheetRowText, { color: colors.text }]}>Edit account</Text>
                </Pressable>
                {menuAccount && !menuAccount.is_archived ? (
                  <Pressable
                    onPress={() => {
                      const id = menuAccount.id;
                      setMenuAccount(null);
                      router.push({ pathname: '/transfer-form', params: { from: id } });
                    }}
                    disabled={busy}
                    style={[styles.sheetRow, { borderColor: colors.border }]}>
                    <FontAwesome name="exchange" size={16} color={colors.text} />
                    <Text style={[styles.sheetRowText, { color: colors.text }]}>Move money</Text>
                  </Pressable>
                ) : null}
                {menuAccount?.is_archived ? (
                  <Pressable
                    onPress={() => void onRestore()}
                    disabled={busy}
                    style={[styles.sheetRow, { borderColor: colors.border }]}>
                    <FontAwesome name="undo" size={16} color={colors.text} />
                    <Text style={[styles.sheetRowText, { color: colors.text }]}>
                      Restore account
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => void onArchive()}
                    disabled={busy}
                    style={[styles.sheetRow, { borderColor: colors.border }]}>
                    <FontAwesome name="archive" size={16} color={colors.text} />
                    <Text style={[styles.sheetRowText, { color: colors.text }]}>Archive</Text>
                  </Pressable>
                )}
                <Pressable
                  onPress={() => {
                    if (menuAccount && accountHasFunds(menuAccount.balance)) {
                      void onDelete();
                    } else {
                      setConfirmDelete(true);
                    }
                  }}
                  disabled={busy}
                  style={[styles.sheetRow, { borderColor: colors.border }]}>
                  <FontAwesome name="trash-o" size={16} color={colors.danger} />
                  <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                    Delete account
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setMenuAccount(null)}
                  disabled={busy}
                  style={[
                    styles.sheetRow,
                    styles.sheetCancel,
                    { backgroundColor: colors.backgroundAlt },
                  ]}>
                  <Text
                    style={[
                      styles.sheetRowText,
                      { color: colors.textMuted, textAlign: 'center', flex: 1 },
                    ]}>
                    Cancel
                  </Text>
                </Pressable>
              </>
            ) : (
              <>
                <PrimaryButton
                  label={busy ? 'Deleting…' : 'Yes, delete'}
                  variant="danger"
                  onPress={() => void onDelete()}
                  loading={busy}
                />
                <View style={{ height: 10 }} />
                <PrimaryButton
                  label="Back"
                  variant="ghost"
                  onPress={() => setConfirmDelete(false)}
                  disabled={busy}
                />
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { backgroundColor: 'transparent' },
  content: { paddingBottom: 48 },
  heroBlock: {
    position: 'relative',
    overflow: 'visible',
    minHeight: 200,
  },
  hero: {
    paddingHorizontal: 20,
    paddingBottom: 56,
    zIndex: 2,
  },
  heroHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
    zIndex: 2,
  },
  heroTitle: {
    color: '#fff',
    fontFamily: APP_FONT_FAMILY,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  heroActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bellBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellDot: {
    position: 'absolute',
    top: 7,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: ACCENT,
  },
  avatarBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.28)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.65)',
  },
  avatarImg: { width: 36, height: 36 },
  avatarInitial: {
    color: '#fff',
    fontFamily: APP_FONT_FAMILY,
    fontWeight: '800',
    fontSize: 14,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    zIndex: 2,
  },
  balanceCol: { flex: 1, minWidth: 0 },
  balanceLabel: {
    color: 'rgba(255,255,255,0.9)',
    fontFamily: APP_FONT_FAMILY,
    fontSize: 13,
    fontWeight: '500',
    marginBottom: 2,
  },
  balanceAmountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  eyeBtn: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  taglineCol: {
    alignItems: 'flex-end',
    maxWidth: 132,
    transform: [{ rotate: '-8deg' }],
    marginRight: 2,
    marginBottom: 6,
  },
  tagline: {
    color: '#fff',
    fontFamily: SCRIPT_FONT_FAMILY,
    fontSize: 16,
    lineHeight: 20,
    textAlign: 'right',
  },
  body: { marginTop: -44, paddingHorizontal: 16, zIndex: 3 },
  summaryCardWrap: {
    borderRadius: 22,
    marginBottom: 14,
    overflow: 'hidden',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  summaryCard: {
    paddingVertical: 18,
    paddingHorizontal: 6,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  savingsFoot: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  summaryColWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  summarySep: {
    width: StyleSheet.hairlineWidth,
    marginVertical: 4,
  },
  summaryInner: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 4,
  },
  summaryLabel: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 12,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  actionPill: {
    flex: 1,
    minHeight: 50,
    borderRadius: 999,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  actionPrimary: {},
  actionSecondary: {
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  actionPrimaryText: {
    color: '#fff',
    fontFamily: APP_FONT_FAMILY,
    fontWeight: '800',
    fontSize: 14,
  },
  actionSecondaryText: {
    fontFamily: APP_FONT_FAMILY,
    fontWeight: '800',
    fontSize: 14,
  },
  emptyCard: {
    borderRadius: 22,
    padding: 20,
    alignItems: 'center',
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    backgroundColor: 'rgba(255,91,61,0.16)',
  },
  emptyTitle: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 6,
  },
  emptyBody: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 16,
  },
  filterRow: {
    gap: 8,
    paddingBottom: 6,
    paddingRight: 8,
  },
  filterPill: {
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  filterPillText: {
    fontFamily: APP_FONT_FAMILY,
    fontWeight: '700',
    fontSize: 13,
  },
  activityPanel: {
    marginTop: 4,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  activityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  activityHeading: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 16,
    fontWeight: '800',
  },
  viewAll: {
    color: ACCENT,
    fontFamily: APP_FONT_FAMILY,
    fontSize: 13,
    fontWeight: '700',
  },
  activityEmpty: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 13,
    lineHeight: 18,
    paddingVertical: 10,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  activityIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityTitle: {
    fontFamily: APP_FONT_FAMILY,
    fontWeight: '700',
    fontSize: 14,
  },
  activityMeta: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 11,
    marginTop: 3,
  },
  activityRight: {
    alignItems: 'flex-end',
    gap: 3,
    marginLeft: 6,
  },
  activityWhen: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 11,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 999,
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  sheetTitle: { fontSize: 18, fontWeight: '800', fontFamily: APP_FONT_FAMILY },
  sheetSub: { fontSize: 13, marginTop: 4, lineHeight: 18, fontFamily: APP_FONT_FAMILY },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 14,
    marginBottom: 10,
  },
  sheetCancel: { borderWidth: 0 },
  sheetRowText: { fontSize: 15, fontWeight: '700', fontFamily: APP_FONT_FAMILY },
});
