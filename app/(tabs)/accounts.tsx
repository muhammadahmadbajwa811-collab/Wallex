import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dimensions,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountAtmCard } from '@/components/AccountAtmCard';
import { AccountIcon } from '@/components/AccountIcon';
import { EmptyState, ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import { getCategoryColor, getCategoryIcon, isLoanMoneyInCategory } from '@/constants/Categories';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { accountHasFunds, archiveAccount, deleteAccount, listAccounts, savingsFlagMap, splitWallet, unarchiveAccount } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { guestAccountSlots } from '@/lib/guest';
import { useCurrency } from '@/lib/currency';
import { formatTransactionDescription, displayedTxAmount, listExpensesForAccount, transactionScreen } from '@/lib/expenses';
import { ensureProfile, friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import type { Expense } from '@/types/expense';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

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

type FilterKey = 'all' | Account['kind'] | 'savings' | 'archived';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'bank', label: 'Banks' },
  { key: 'wallet', label: 'Wallets' },
  { key: 'cash', label: 'Cash' },
  { key: 'custom', label: 'Custom' },
  { key: 'savings', label: 'Savings' },
  { key: 'archived', label: 'Archived' },
];

export default function AccountsScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { formatMoney } = useCurrency();
  const cachedAccounts = cacheGet<Account[]>('accounts:true') ?? cacheGet<Account[]>('accounts:false');
  const [accounts, setAccounts] = useState<Account[]>(cachedAccounts ?? []);
  const [holderName, setHolderName] = useState('Card holder');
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
  const carouselRef = useRef<ScrollView>(null);

  const screenWidth = Dimensions.get('window').width;
  const cardWidth = Math.min(screenWidth - 48, 340);
  const cardGap = 14;
  const sidePad = (screenWidth - cardWidth) / 2;
  const accountNames = useMemo(
    () => Object.fromEntries(accounts.map((a) => [a.id, a.name])),
    [accounts]
  );
  const savingsIds = useMemo(() => savingsFlagMap(accounts), [accounts]);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [data, profile] = await Promise.all([
        listAccounts(true),
        user ? ensureProfile(user.id).catch(() => null) : Promise.resolve(null),
      ]);
      setAccounts(data);
      const raw =
        profile?.display_name?.trim() ||
        user?.user_metadata?.full_name?.trim?.() ||
        user?.user_metadata?.name?.trim?.() ||
        user?.email?.split('@')[0] ||
        'Card holder';
      setHolderName(formatHolderName(String(raw)));
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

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
    if (!menuAccount) return;
    if (accountHasFunds(menuAccount.balance)) {
      await promptTransferFundsFirst(menuAccount, 'archive');
      return;
    }
    const ok = await confirmAction(
      'Archive this account?',
      'Archive hides an empty account from your active wallet. Transactions stay in history. You can restore it anytime from the Archived list on this screen.',
      { confirmLabel: 'Archive', cancelLabel: 'Cancel' }
    );
    if (!ok) return;
    setBusy(true);
    try {
      await archiveAccount(menuAccount.id);
      setMenuAccount(null);
      await load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onRestore() {
    if (!menuAccount) return;
    setBusy(true);
    try {
      await unarchiveAccount(menuAccount.id);
      setMenuAccount(null);
      setFilter('all');
      await load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onDelete() {
    if (!menuAccount) return;
    if (accountHasFunds(menuAccount.balance)) {
      await promptTransferFundsFirst(menuAccount, 'delete');
      return;
    }
    setBusy(true);
    try {
      await deleteAccount(menuAccount.id, user?.id);
      setConfirmDelete(false);
      setMenuAccount(null);
      await load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusy(false);
    }
  }

  const netWorth = splitWallet(accounts);
  const archivedAccounts = useMemo(
    () => accounts.filter((a) => a.is_archived),
    [accounts]
  );
  const activeAccounts = useMemo(
    () => accounts.filter((a) => !a.is_archived),
    [accounts]
  );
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

  const kindTotals = useMemo(() => {
    const map: Record<string, number> = { bank: 0, wallet: 0, cash: 0, custom: 0 };
    for (const a of activeAccounts) {
      if (a.is_savings) continue;
      map[a.kind] = (map[a.kind] ?? 0) + Number(a.balance);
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
  }, [activeAccounts, archivedAccounts, savingsAccounts]);

  const kindChips = useMemo(() => {
    const chips: { key: string; label: string; value: number }[] = [];
    if (activeAccounts.some((a) => a.kind === 'bank' && !a.is_savings)) {
      chips.push({ key: 'bank', label: 'Banks', value: kindTotals.bank });
    }
    if (activeAccounts.some((a) => a.kind === 'wallet' && !a.is_savings)) {
      chips.push({ key: 'wallet', label: 'Wallets', value: kindTotals.wallet });
    }
    if (activeAccounts.some((a) => a.kind === 'cash' && !a.is_savings)) {
      chips.push({ key: 'cash', label: 'Cash', value: kindTotals.cash });
    }
    if (activeAccounts.some((a) => a.kind === 'custom' && !a.is_savings)) {
      chips.push({ key: 'custom', label: 'Custom', value: kindTotals.custom });
    }
    return chips;
  }, [activeAccounts, kindTotals]);

  const activeAccount = filtered[activeIndex] ?? filtered[0] ?? null;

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
      const next = filtered.length - 1;
      setActiveIndex(next);
      requestAnimationFrame(() => {
        carouselRef.current?.scrollTo({ x: next * (cardWidth + cardGap), animated: false });
      });
    }
  }, [filtered.length, activeIndex, cardWidth, cardGap]);

  // Load recent activity for the focused card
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
  }, [activeAccount?.id]);

  function onCarouselScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const x = e.nativeEvent.contentOffset.x;
    const index = Math.round(x / (cardWidth + cardGap));
    if (index !== activeIndex && index >= 0 && index < filtered.length) {
      setActiveIndex(index);
    }
  }

  function onFilterChange(next: FilterKey) {
    setFilter(next);
    setActiveIndex(0);
    requestAnimationFrame(() => {
      carouselRef.current?.scrollTo({ x: 0, animated: false });
    });
  }

  function openMenu(account: Account) {
    setConfirmDelete(false);
    setMenuAccount(account);
  }

  if (loading) return <LoadingView />;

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
          <Text style={styles.heroTitle}>Wallet</Text>
          <Text style={styles.heroSub}>
            {activeAccounts.length === 0
              ? 'Banks, wallets, and cash'
              : `${activeAccounts.length} account${activeAccounts.length === 1 ? '' : 's'}`}
          </Text>

          <Text style={styles.heroNetLabel}>Net worth</Text>
          <Text style={styles.heroNetValue} numberOfLines={1} adjustsFontSizeToFit>
            {formatMoney(netWorth.total)}
          </Text>

          {netWorth.hasSavings ? (
            <View style={styles.chipRow}>
              <View style={styles.chip}>
                <Text style={styles.chipLabel}>Available</Text>
                <Text style={styles.chipValue} numberOfLines={1}>
                  {formatMoney(netWorth.available)}
                </Text>
              </View>
              <View style={styles.chip}>
                <Text style={styles.chipLabel}>Savings</Text>
                <Text style={styles.chipValue} numberOfLines={1}>
                  {formatMoney(netWorth.savings)}
                </Text>
              </View>
            </View>
          ) : null}

          {kindChips.length > 0 ? (
            <View style={styles.chipRow}>
              {kindChips.map((chip) => (
                <View key={chip.key} style={styles.chip}>
                  <Text style={styles.chipLabel}>{chip.label}</Text>
                  <Text style={styles.chipValue} numberOfLines={1}>
                    {formatMoney(chip.value)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </LinearGradient>

        <View style={styles.body}>
          <View style={styles.actionRow}>
            <Pressable
              onPress={onAddAccount}
              style={({ pressed }) => [
                styles.actionPill,
                { backgroundColor: colors.primary, opacity: pressed ? 0.9 : canAddAccount ? 1 : 0.5 },
              ]}>
              <FontAwesome name="plus" size={14} color="#fff" />
              <Text style={styles.actionPrimaryText}>Add account</Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/transfer-form')}
              style={({ pressed }) => [
                styles.actionPill,
                styles.actionSecondary,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  opacity: pressed ? 0.9 : 1,
                },
              ]}>
              <FontAwesome name="exchange" size={14} color={colors.primary} />
              <Text style={[styles.actionSecondaryText, { color: colors.primary }]}>Transfer</Text>
            </Pressable>
            <Pressable
              onPress={() => router.push({ pathname: '/transfer-form', params: { mode: 'atm' } })}
              style={({ pressed }) => [
                styles.actionPill,
                styles.actionSecondary,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  opacity: pressed ? 0.9 : 1,
                },
              ]}>
              <FontAwesome name="money" size={14} color={colors.primary} />
              <Text style={[styles.actionSecondaryText, { color: colors.primary }]}>ATM</Text>
            </Pressable>
          </View>

          <ErrorText message={error} />

          {activeAccounts.length === 0 && archivedAccounts.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <View style={[styles.emptyIcon, { backgroundColor: colors.primarySoft }]}>
                <FontAwesome name="credit-card" size={28} color={colors.primary} />
              </View>
            <EmptyState
              title="No accounts yet"
                body="Add your first bank, wallet, or cash account — it’ll show as a card here."
              />
              <PrimaryButton
                label="Add your first account"
                onPress={onAddAccount}
                gradient
              />
            </View>
          ) : (
            <>
              {availableFilters.length > 2 || archivedAccounts.length > 0 || savingsAccounts.length > 0 ? (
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
                            backgroundColor: active ? colors.primary : colors.card,
                            borderColor: active ? colors.primary : colors.border,
                          },
                        ]}>
                        <Text
                          style={{
                            color: active ? '#fff' : colors.text,
                            fontWeight: '700',
                            fontSize: 13,
                          }}>
                          {f.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {filtered.length === 0 ? (
                <View
                  style={[
                    styles.emptyCard,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}>
                  <EmptyState
                    title={
                      filter === 'archived'
                        ? 'No archived accounts'
                        : filter === 'savings'
                          ? 'No savings accounts'
                          : 'Nothing in this filter'
                    }
                    body={
                      filter === 'archived'
                        ? 'Archived accounts are hidden from your wallet until you restore them.'
                        : filter === 'savings'
                          ? 'Mark an account as savings when you create or edit it.'
                          : 'Try All, or add an account of this type.'
                    }
                  />
                </View>
              ) : (
                <>
                  <ScrollView
                    ref={carouselRef}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    decelerationRate="fast"
                    snapToInterval={cardWidth + cardGap}
                    snapToAlignment="start"
                    disableIntervalMomentum
                    onScroll={onCarouselScroll}
                    scrollEventThrottle={16}
                    contentContainerStyle={{
                      paddingHorizontal: sidePad,
                      paddingVertical: 8,
                    }}>
                    {filtered.map((account, index) => (
                      <View
                        key={account.id}
                        style={{ marginRight: index === filtered.length - 1 ? 0 : cardGap }}>
                        <AccountAtmCard
                          account={account}
                          width={cardWidth}
                          formatMoney={formatMoney}
                          holderName={account.holder_name?.trim() || holderName}
                          onPress={() => {
                            setActiveIndex(index);
                            carouselRef.current?.scrollTo({
                              x: index * (cardWidth + cardGap),
                              animated: true,
                            });
                          }}
                          onPressMenu={() => openMenu(account)}
                          onLongPress={() => openMenu(account)}
                        />
                      </View>
                    ))}
                  </ScrollView>

                  {filtered.length > 1 ? (
                    <View style={styles.dots}>
                      {filtered.map((a, i) => (
                        <View
                          key={a.id}
                          style={[
                            styles.dot,
                            {
                              backgroundColor:
                                i === activeIndex ? colors.primary : colors.border,
                              width: i === activeIndex ? 18 : 7,
                            },
                          ]}
                        />
                      ))}
                    </View>
                  ) : null}

                  {activeAccount ? (
                    <View
                      style={[
                        styles.detailCard,
                        { backgroundColor: colors.card, borderColor: colors.border },
                      ]}>
                      <Text style={[styles.detailTitle, { color: colors.text }]}>
                        {activeAccount.name}
                      </Text>
                      <Text style={[styles.detailSub, { color: colors.textMuted }]}>
                        {kindLabel(activeAccount.kind)}
                        {activeAccount.is_savings ? ' · Savings' : ''}
                        {activeAccount.is_archived ? ' · Archived' : ''}
                        {' · '}
                        {activeAccount.holder_name?.trim() || holderName}
                      </Text>
                      <View style={styles.detailActions}>
                        <Pressable
                          onPress={() =>
                            router.push({
                              pathname: '/account-form',
                              params: { id: activeAccount.id },
                            })
                          }
                          style={[styles.detailBtn, { backgroundColor: colors.primarySoft }]}>
                          <FontAwesome name="pencil" size={14} color={colors.primary} />
                          <Text style={{ color: colors.primary, fontWeight: '800' }}>Edit</Text>
                        </Pressable>
                        {activeAccount.is_archived ? null : (
                        <Pressable
                          onPress={() =>
                            router.push({
                              pathname: '/transfer-form',
                              params: { from: activeAccount.id },
                            })
                          }
                          style={[styles.detailBtn, { backgroundColor: colors.backgroundAlt }]}>
                          <FontAwesome name="exchange" size={14} color={colors.text} />
                          <Text style={{ color: colors.text, fontWeight: '800' }}>Transfer</Text>
                        </Pressable>
                        )}
                        {activeAccount.is_archived ? null : (
                        <Pressable
                          onPress={() =>
                            router.push({
                              pathname: '/transfer-form',
                              params: { from: activeAccount.id, mode: 'atm' },
                            })
                          }
                          style={[styles.detailBtn, { backgroundColor: colors.backgroundAlt }]}>
                          <FontAwesome name="money" size={14} color={colors.text} />
                          <Text style={{ color: colors.text, fontWeight: '800' }}>ATM</Text>
                        </Pressable>
                        )}
                        <Pressable
                          onPress={() => openMenu(activeAccount)}
                          style={[styles.detailBtn, { backgroundColor: colors.backgroundAlt }]}>
                          <FontAwesome name="ellipsis-h" size={14} color={colors.text} />
                          <Text style={{ color: colors.text, fontWeight: '800' }}>More</Text>
                        </Pressable>
                      </View>

                      <Text style={[styles.activityHeading, { color: colors.text }]}>
                        Recent activity
                      </Text>
                      {activityLoading ? (
                        <Text style={{ color: colors.textMuted, fontSize: 13 }}>Loading…</Text>
                      ) : activity.length === 0 ? (
                        <Text style={{ color: colors.textMuted, fontSize: 13, lineHeight: 18 }}>
                          No transactions on this account yet.
                        </Text>
                      ) : (
                        activity.map((tx, index) => {
                          const isIncome = tx.type === 'income';
                          const isTransfer = tx.type === 'transfer';
                          const moneyIn = isIncome || isLoanMoneyInCategory(tx.category);
                          const catColor = getCategoryColor(tx.category);
                          const open = transactionScreen(tx);
                          return (
                            <Pressable
                              key={tx.id}
                              onPress={() => router.push(open)}
                              style={[
                                styles.activityRow,
                                index < activity.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.border,
                    },
                  ]}>
                              <View
                                style={[
                                  styles.activityIcon,
                                  { backgroundColor: catColor + '22' },
                                ]}>
                                <FontAwesome
                                  name={getCategoryIcon(tx.category)}
                                  size={14}
                                  color={catColor}
                                />
                  </View>
                              <View style={{ flex: 1 }}>
                                <Text
                                  style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}
                                  numberOfLines={2}>
                                  {formatTransactionDescription(tx, accountNames, savingsIds)}
                                </Text>
                                <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                                  {tx.spent_at}
                                  {isTransfer ? ' · Transfer' : tx.type === 'loan' ? ' · Loan' : ''}
                                </Text>
                  </View>
                  <Text
                                style={{
                                  color: moneyIn
                                    ? colors.success
                                    : isTransfer
                                      ? colors.textMuted
                                      : colors.danger,
                                  fontWeight: '800',
                                  fontSize: 14,
                                }}>
                                {isTransfer ? '' : moneyIn ? '+' : '-'}
                                {formatMoney(displayedTxAmount(tx))}
                  </Text>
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
            <View style={styles.sheetHandle} />
            {menuAccount ? (
              <View style={styles.sheetHeader}>
                <AccountIcon name={menuAccount.name} kind={menuAccount.kind} size={48} iconPath={menuAccount.icon_path} />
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
                  <>
                    <Pressable
                      onPress={() => {
                        const id = menuAccount.id;
                        setMenuAccount(null);
                        router.push({ pathname: '/transfer-form', params: { from: id, mode: 'atm' } });
                      }}
                      disabled={busy}
                      style={[styles.sheetRow, { borderColor: colors.border }]}>
                      <FontAwesome name="money" size={16} color={colors.text} />
                      <Text style={[styles.sheetRowText, { color: colors.text }]}>ATM cash</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        const id = menuAccount.id;
                        setMenuAccount(null);
                        router.push({ pathname: '/transfer-form', params: { from: id, mode: 'fee' } });
                      }}
                      disabled={busy}
                      style={[styles.sheetRow, { borderColor: colors.border }]}>
                      <FontAwesome name="credit-card" size={16} color={colors.text} />
                      <Text style={[styles.sheetRowText, { color: colors.text }]}>Fee only (failed send)</Text>
                    </Pressable>
                  </>
                ) : null}
                {menuAccount?.is_archived ? (
                  <Pressable
                    onPress={onRestore}
                    disabled={busy}
                    style={[styles.sheetRow, { borderColor: colors.border }]}>
                    <FontAwesome name="undo" size={16} color={colors.text} />
                    <Text style={[styles.sheetRowText, { color: colors.text }]}>Restore account</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={onArchive}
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
                  onPress={onDelete}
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
  content: { paddingBottom: 48 },
  hero: {
    paddingHorizontal: 22,
    paddingBottom: 36,
  },
  heroTitle: { color: '#fff', fontSize: 28, fontWeight: '800', letterSpacing: -0.3 },
  heroSub: { color: 'rgba(255,255,255,0.88)', marginTop: 4, fontWeight: '600', fontSize: 13 },
  heroNetLabel: {
    color: 'rgba(255,255,255,0.85)',
    marginTop: 22,
    fontSize: 13,
    fontWeight: '600',
  },
  heroNetValue: {
    color: '#fff',
    fontSize: 38,
    fontWeight: '800',
    marginTop: 4,
    letterSpacing: -0.6,
  },
  chipRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  chip: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.16)',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  chipLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 11, fontWeight: '700' },
  chipValue: { color: '#fff', fontSize: 13, fontWeight: '800', marginTop: 3 },
  body: { marginTop: -18 },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
    paddingHorizontal: 16,
  },
  actionPill: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    elevation: 4,
    shadowColor: '#1A1D26',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  actionSecondary: { borderWidth: 1 },
  actionPrimaryText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  actionSecondaryText: { fontWeight: '800', fontSize: 14 },
  emptyCard: {
    marginHorizontal: 16,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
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
  },
  filterRow: {
    paddingHorizontal: 16,
    gap: 8,
    paddingBottom: 8,
  },
  filterPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    marginBottom: 14,
  },
  dot: {
    height: 7,
    borderRadius: 999,
  },
  detailCard: {
    marginHorizontal: 16,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  detailTitle: { fontSize: 17, fontWeight: '800' },
  detailSub: { fontSize: 12, fontWeight: '600', marginTop: 4 },
  detailActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  detailBtn: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  activityHeading: {
    marginTop: 18,
    marginBottom: 8,
    fontSize: 14,
    fontWeight: '800',
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  activityIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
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
    backgroundColor: 'rgba(0,0,0,0.15)',
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  sheetTitle: { fontSize: 18, fontWeight: '800' },
  sheetSub: { fontSize: 13, marginTop: 4, lineHeight: 18 },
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
  sheetRowText: { fontSize: 15, fontWeight: '700' },
});
