import FontAwesome from '@expo/vector-icons/FontAwesome';
import { addDays, endOfMonth, format, startOfMonth } from 'date-fns';
import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { AppText } from '@/components/AppText';
import { CategoryPicker } from '@/components/CategoryPicker';
import { GuestLocked } from '@/components/GuestLocked';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { MoneyFigure } from '@/components/MoneyFigure';
import { SlideUpView } from '@/components/Motion';
import { ScreenHero } from '@/components/ScreenHero';
import {
  ButtonStack,
  EmptyState,
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import type { Account } from '@/constants/Banks';
import { getCategoryColor, getCategoryIcon, isIncomeOnlyCategory } from '@/constants/Categories';
import Colors, { type AppColors } from '@/constants/Colors';
import {
  presetAlreadyAdded,
  SUBSCRIPTION_PRESETS,
  type SubscriptionPreset,
} from '@/constants/SubscriptionPresets';
import { listAccounts, preferredSpendAccountId, roundMoney } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import {
  createRecurring,
  deleteRecurring,
  listRecurring,
  monthKey,
  setRecurringActive,
  updateRecurring,
} from '@/lib/budgets';
import { useCurrency } from '@/lib/currency';
import { listExpensesInRange } from '@/lib/expenses';
import { parseMoneyInput } from '@/lib/ledgerMath';
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { useFocusedStatusBar } from '@/lib/statusBar';
import {
  statusLabel,
  subscriptionCycleStatus,
  SUBSCRIPTION_MATCH_WINDOW_DAYS,
  type SubscriptionCycleStatus,
} from '@/lib/subscriptionSync';
import { confirmAction } from '@/lib/uiFeedback';
import type { Expense, RecurringRule } from '@/types/expense';

type ActiveTab = 'subscriptions' | 'recurring' | 'presets';

function statusColors(
  status: SubscriptionCycleStatus,
  colors: AppColors
): { bg: string; fg: string } {
  switch (status) {
    case 'paid':
      return { bg: 'rgba(22, 163, 74, 0.16)', fg: colors.success };
    case 'waiting':
      return { bg: colors.primarySoft, fg: colors.primary };
    case 'upcoming':
      return { bg: colors.backgroundAlt, fg: colors.textMuted };
    case 'missed':
      return { bg: 'rgba(220, 38, 38, 0.14)', fg: colors.danger };
    case 'paused':
      return { bg: colors.backgroundAlt, fg: colors.textMuted };
  }
}

function findPresetForRule(title: string): SubscriptionPreset | undefined {
  const lower = title.trim().toLowerCase();
  return SUBSCRIPTION_PRESETS.find(
    (p) => p.name.toLowerCase() === lower || lower.includes(p.name.toLowerCase())
  );
}

export default function SubscriptionsScreen() {
  const colors = Colors[useColorScheme()];
  const { user, isGuest } = useAuth();
  const { formatMoney, symbol } = useCurrency();
  useFocusedStatusBar('light');

  const cachedRules = cacheGet<RecurringRule[]>('recurring');
  const cachedAccounts = cacheGet<Account[]>('accounts:false');

  const [tab, setTab] = useState<ActiveTab>('subscriptions');
  const [allRules, setAllRules] = useState<RecurringRule[]>(cachedRules ?? []);
  const [accounts, setAccounts] = useState<Account[]>(cachedAccounts ?? []);
  const [monthExpenses, setMonthExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(cachedRules === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formIsSubscription, setFormIsSubscription] = useState(true);
  const [formType, setFormType] = useState<'expense' | 'income'>('expense');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Bills');
  const [dayOfMonth, setDayOfMonth] = useState('1');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [presetQuery, setPresetQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const busyRef = useRef(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const now = new Date();
      const rangeStart = format(
        addDays(startOfMonth(now), -(SUBSCRIPTION_MATCH_WINDOW_DAYS + 2)),
        'yyyy-MM-dd'
      );
      const rangeEnd = format(
        addDays(endOfMonth(now), SUBSCRIPTION_MATCH_WINDOW_DAYS + 2),
        'yyyy-MM-dd'
      );
      const [data, accts, expenses] = await Promise.all([
        listRecurring(),
        listAccounts().catch(() => [] as Account[]),
        listExpensesInRange(rangeStart, rangeEnd).catch(() => [] as Expense[]),
      ]);
      setAllRules(data);
      setAccounts(accts);
      setMonthExpenses(expenses);
      if (accts.length > 0) {
        setAccountId((prev) =>
          prev && accts.some((a) => a.id === prev) ? prev : preferredSpendAccountId(accts)
        );
      }
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const subscriptions = useMemo(
    () => allRules.filter((r) => Boolean(r.is_subscription)),
    [allRules]
  );
  const recurringRules = useMemo(
    () => allRules.filter((r) => !r.is_subscription),
    [allRules]
  );

  const accountNames = useMemo(
    () => Object.fromEntries(accounts.map((a) => [a.id, a.name])),
    [accounts]
  );

  const monthlyOutflow = useMemo(
    () =>
      roundMoney(
        allRules
          .filter((r) => r.active && r.type !== 'income')
          .reduce((sum, r) => sum + Number(r.amount), 0)
      ),
    [allRules]
  );

  const monthlyInflow = useMemo(
    () =>
      roundMoney(
        allRules
          .filter((r) => r.active && r.type === 'income')
          .reduce((sum, r) => sum + Number(r.amount), 0)
      ),
    [allRules]
  );

  const activeCount = useMemo(() => allRules.filter((r) => r.active).length, [allRules]);
  const paidSubCount = useMemo(
    () =>
      subscriptions.filter((r) => subscriptionCycleStatus(r, monthExpenses).status === 'paid')
        .length,
    [subscriptions, monthExpenses]
  );

  const filteredPresets = useMemo(() => {
    const q = presetQuery.trim().toLowerCase();
    if (!q) return SUBSCRIPTION_PRESETS;
    return SUBSCRIPTION_PRESETS.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.id.includes(q)
    );
  }, [presetQuery]);

  function openNewForm(asSubscription: boolean) {
    setEditingId(null);
    setFormIsSubscription(asSubscription);
    setFormType('expense');
    setSelectedPresetId('custom');
    setTitle('');
    setAmount('');
    setCategory(asSubscription ? 'Entertainment' : 'Bills');
    setDayOfMonth('1');
    setAccountId(preferredSpendAccountId(accounts));
    setShowForm(true);
    setError(null);
  }

  function selectPreset(preset: SubscriptionPreset) {
    setEditingId(null);
    setFormIsSubscription(true);
    setFormType('expense');
    setSelectedPresetId(preset.id);
    setTitle(preset.name);
    setCategory(preset.category);
    setDayOfMonth(String(preset.suggestedDay ?? 1));
    setAmount('');
    setAccountId(preferredSpendAccountId(accounts));
    setShowForm(true);
    setError(null);
    setTab('subscriptions');
  }

  function startEdit(rule: RecurringRule) {
    setEditingId(rule.id);
    setFormIsSubscription(Boolean(rule.is_subscription));
    setFormType(rule.type === 'income' ? 'income' : 'expense');
    setSelectedPresetId('custom');
    setTitle(rule.title);
    setAmount(String(rule.amount));
    setCategory(rule.category);
    setDayOfMonth(String(rule.day_of_month));
    setAccountId(
      rule.account_id && accounts.some((a) => a.id === rule.account_id)
        ? rule.account_id
        : preferredSpendAccountId(accounts)
    );
    setShowForm(true);
    setError(null);
  }

  function closeForm() {
    setShowForm(false);
    setSelectedPresetId(null);
    setEditingId(null);
    setError(null);
  }

  async function onDelete(rule: RecurringRule) {
    if (busyRef.current) return;
    const ok = await confirmAction(
      rule.is_subscription ? 'Delete subscription' : 'Delete recurring rule',
      `Remove "${rule.title}"?`,
      { confirmLabel: 'Delete', destructive: true }
    );
    if (!ok) return;
    busyRef.current = true;
    setBusyId(rule.id);
    try {
      await deleteRecurring(rule.id);
      if (editingId === rule.id) closeForm();
      await load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }

  async function toggleActive(rule: RecurringRule) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(rule.id);
    try {
      await setRecurringActive(rule.id, !rule.active);
      await load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }

  async function onSaveForm() {
    if (!user || busyRef.current) return;
    setError(null);
    if (!title.trim()) {
      setError(formIsSubscription ? 'Enter a subscription name.' : 'Enter a rule title.');
      return;
    }
    const amt = parseMoneyInput(amount);
    if (amt == null) {
      setError('Enter a valid amount.');
      return;
    }
    const dayTrim = dayOfMonth.trim();
    if (!/^\d+$/.test(dayTrim)) {
      setError('Day of month must be a whole number from 1 to 31.');
      return;
    }
    const day = Number(dayTrim);
    if (!Number.isFinite(day) || day < 1 || day > 31) {
      setError('Day of month must be between 1 and 31.');
      return;
    }
    if (!accountId) {
      setError(
        accounts.length === 0 ? 'Add a wallet account first.' : 'Choose an account for this rule.'
      );
      return;
    }

    busyRef.current = true;
    setSaving(true);
    try {
      const effectiveType = formIsSubscription ? 'expense' : formType;
      if (editingId) {
        await updateRecurring({
          id: editingId,
          title,
          amount: amt,
          category,
          day_of_month: day,
          account_id: accountId,
          type: effectiveType,
          is_subscription: formIsSubscription,
        });
      } else {
        await createRecurring({
          userId: user.id,
          title,
          amount: amt,
          category,
          type: effectiveType,
          day_of_month: day,
          account_id: accountId,
          is_subscription: formIsSubscription,
        });
      }
      setTitle('');
      setAmount('');
      setDayOfMonth('1');
      closeForm();
      setTab(formIsSubscription ? 'subscriptions' : 'recurring');
      await load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }

  if (isGuest) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Stack.Screen options={{ headerShown: false }} />
        <ScreenHero
          title="Subscriptions & Recurring"
          subtitle="Bills, plans, and scheduled transactions"
          compact
          showBack
        />
        <GuestLocked
          title="Subscriptions need an account"
          body="Track recurring bills, subscriptions, and scheduled salary after you create an account."
        />
      </View>
    );
  }

  if (loading) return <LoadingView />;

  const thisMonth = monthKey();

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <KeyboardScreen
        backgroundColor={colors.background}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={colors.primary}
          />
        }>
        <ScreenHero
          title="Subscriptions & Recurring"
          subtitle="Scheduled bills, plans & auto-matched alerts"
          compact
          showBack>
          <View style={styles.heroStatsRow}>
            <View style={{ flex: 1 }}>
              <AppText style={styles.heroLabel}>Monthly outgoing (active)</AppText>
              <View style={{ marginTop: 4 }}>
                <MoneyFigure amount={monthlyOutflow} symbol={symbol} color="#fff" size={32} />
              </View>
            </View>
            {monthlyInflow > 0 ? (
              <View style={styles.heroIncomePill}>
                <AppText style={styles.heroIncomeLabel}>Recurring in</AppText>
                <MoneyFigure
                  amount={monthlyInflow}
                  symbol={symbol}
                  color="#fff"
                  size={15}
                  prefix="+ "
                />
              </View>
            ) : null}
          </View>
          <AppText style={styles.heroMeta}>
            {subscriptions.length} subscription{subscriptions.length === 1 ? '' : 's'} ({paidSubCount}{' '}
            paid) · {recurringRules.length} recurring · {activeCount} active
          </AppText>
        </ScreenHero>

        <View style={styles.body}>
          {/* Segmented Pill Tabs */}
          <View
            style={[
              styles.tabBar,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            {(
              [
                { key: 'subscriptions', label: `Subscriptions (${subscriptions.length})` },
                { key: 'recurring', label: `Recurring (${recurringRules.length})` },
                { key: 'presets', label: 'Presets' },
              ] as const
            ).map((item) => {
              const active = tab === item.key;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => setTab(item.key)}
                  style={[
                    styles.tabBtn,
                    active && { backgroundColor: colors.primary },
                  ]}>
                  <Text
                    style={{
                      color: active ? '#fff' : colors.textMuted,
                      fontWeight: '700',
                      fontSize: 12,
                    }}
                    numberOfLines={1}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Inline Add / Edit Form Card */}
          {showForm ? (
            <View
              style={[
                styles.formCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <View style={styles.formHeaderRow}>
                <Text style={[styles.formTitle, { color: colors.text }]}>
                  {editingId
                    ? formIsSubscription
                      ? 'Edit subscription'
                      : 'Edit recurring rule'
                    : selectedPresetId && selectedPresetId !== 'custom'
                      ? title
                      : formIsSubscription
                        ? 'New subscription'
                        : 'New recurring rule'}
                </Text>
                <Pressable onPress={closeForm} hitSlop={10}>
                  <FontAwesome name="times" size={18} color={colors.textMuted} />
                </Pressable>
              </View>

              {/* Kind switcher */}
              <View style={styles.kindSwitchRow}>
                <Pressable
                  onPress={() => {
                    setFormIsSubscription(true);
                    setFormType('expense');
                    if (isIncomeOnlyCategory(category)) setCategory('Entertainment');
                  }}
                  style={[
                    styles.kindPill,
                    {
                      backgroundColor: formIsSubscription ? colors.primarySoft : colors.backgroundAlt,
                      borderColor: formIsSubscription ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text
                    style={{
                      color: formIsSubscription ? colors.primaryDark : colors.text,
                      fontWeight: '700',
                      fontSize: 13,
                    }}>
                    Subscription
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setFormIsSubscription(false)}
                  style={[
                    styles.kindPill,
                    {
                      backgroundColor: !formIsSubscription
                        ? colors.primarySoft
                        : colors.backgroundAlt,
                      borderColor: !formIsSubscription ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text
                    style={{
                      color: !formIsSubscription ? colors.primaryDark : colors.text,
                      fontWeight: '700',
                      fontSize: 13,
                    }}>
                    Recurring rule
                  </Text>
                </Pressable>
              </View>

              {!formIsSubscription ? (
                <>
                  <Label>Direction</Label>
                  <View style={styles.kindSwitchRow}>
                    {(['expense', 'income'] as const).map((t) => {
                      const active = formType === t;
                      return (
                        <Pressable
                          key={t}
                          onPress={() => {
                            setFormType(t);
                            if (t === 'income') setCategory('Salary');
                            else if (isIncomeOnlyCategory(category)) setCategory('Bills');
                          }}
                          style={[
                            styles.kindPill,
                            {
                              backgroundColor: active ? colors.primary : colors.backgroundAlt,
                              borderColor: active ? colors.primary : colors.border,
                            },
                          ]}>
                          <Text
                            style={{
                              color: active ? '#fff' : colors.text,
                              fontWeight: '700',
                              fontSize: 13,
                            }}>
                            {t === 'income' ? 'Income (e.g. Salary)' : 'Expense (e.g. Rent)'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}

              <Label>Name</Label>
              <Field
                value={title}
                onChangeText={setTitle}
                placeholder={formIsSubscription ? 'e.g. Netflix, Spotify' : 'e.g. House rent, Salary'}
              />

              <Label>Amount</Label>
              <Field
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                placeholder="0"
              />

              <Label>Category</Label>
              <CategoryPicker
                value={category}
                onChange={setCategory}
                type={formIsSubscription ? 'expense' : formType}
              />

              <Label>{formIsSubscription ? 'Expected billing day (1–31)' : 'Day of month (1–31)'}</Label>
              <Field
                value={dayOfMonth}
                onChangeText={setDayOfMonth}
                keyboardType="number-pad"
                placeholder="1"
              />
              <Text style={[styles.dayHint, { color: colors.textMuted }]}>
                {formIsSubscription
                  ? `Matches bank alerts within ±${SUBSCRIPTION_MATCH_WINDOW_DAYS} days so it never posts twice. Posts once after the window if no alert arrives.`
                  : 'Automatically posts once each month on this day (or the last day of shorter months).'}
              </Text>

              {accounts.length > 0 ? (
                <>
                  <Label>Account</Label>
                  <View style={styles.chipRow}>
                    {accounts.map((a) => {
                      const selected = accountId === a.id;
                      return (
                        <Pressable
                          key={a.id}
                          onPress={() => setAccountId(a.id)}
                          style={[
                            styles.accountChip,
                            {
                              backgroundColor: selected ? colors.primarySoft : colors.backgroundAlt,
                              borderColor: selected ? colors.primary : colors.border,
                            },
                          ]}>
                          <AccountIcon name={a.name} kind={a.kind} size={24} iconPath={a.icon_path} />
                          <View>
                            <Text
                              style={{
                                color: selected ? colors.primaryDark : colors.text,
                                fontSize: 13,
                                fontWeight: '700',
                              }}>
                              {a.name}
                            </Text>
                            <Text
                              style={{
                                color: selected ? colors.primaryDark : colors.textMuted,
                                fontSize: 11,
                                fontWeight: '600',
                              }}>
                              {formatMoney(a.balance)}
                            </Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}

              <ErrorText message={error} />
              <ButtonStack>
                <PrimaryButton
                  label={
                    editingId
                      ? 'Save changes'
                      : formIsSubscription
                        ? 'Save subscription'
                        : 'Save recurring rule'
                  }
                  onPress={onSaveForm}
                  loading={saving}
                  gradient
                />
                <PrimaryButton label="Cancel" onPress={closeForm} variant="ghost" />
              </ButtonStack>
            </View>
          ) : null}

          {!showForm ? <ErrorText message={error} /> : null}

          {/* TAB 1: SUBSCRIPTIONS */}
          {tab === 'subscriptions' ? (
            <>
              <View
                style={[
                  styles.syncCard,
                  { backgroundColor: colors.primarySoft, borderColor: colors.primary + '55' },
                ]}>
                <FontAwesome name="bolt" size={14} color={colors.primary} style={{ marginTop: 2 }} />
                <Text style={[styles.syncText, { color: colors.text }]}>
                  Bank alerts within ±{SUBSCRIPTION_MATCH_WINDOW_DAYS} days automatically mark a
                  subscription paid without creating duplicates.
                </Text>
              </View>

              {!showForm ? (
                <View style={styles.actionRow}>
                  <View style={{ flex: 1 }}>
                    <PrimaryButton
                      label="+ Add subscription"
                      onPress={() => openNewForm(true)}
                      gradient
                    />
                  </View>
                  <Pressable
                    onPress={() => setTab('presets')}
                    style={[
                      styles.presetsBtn,
                      { backgroundColor: colors.card, borderColor: colors.border },
                    ]}>
                    <FontAwesome name="th-large" size={14} color={colors.primary} />
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>
                      Presets
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {subscriptions.length === 0 ? (
                <View
                  style={[
                    styles.emptyCard,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}>
                  <EmptyState
                    icon="repeat"
                    title="No subscriptions yet"
                    body="Add Netflix, Spotify, cloud storage, or browse Presets to add one in seconds."
                  />
                </View>
              ) : (
                <View
                  style={[
                    styles.listCard,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}>
                  {subscriptions.map((rule, index) => {
                    const cycle = subscriptionCycleStatus(rule, monthExpenses);
                    const badge = statusColors(cycle.status, colors);
                    const preset = findPresetForRule(rule.title);
                    const accName = rule.account_id ? accountNames[rule.account_id] : null;
                    return (
                      <SlideUpView key={rule.id} index={Math.min(index, 8)} delay={25}>
                        <Pressable
                          onPress={() => startEdit(rule)}
                          style={[
                            styles.ruleRow,
                            index < subscriptions.length - 1 && {
                              borderBottomWidth: StyleSheet.hairlineWidth,
                              borderBottomColor: colors.border,
                            },
                          ]}>
                          <View
                            style={[
                              styles.ruleIcon,
                              { backgroundColor: preset?.brandColor ?? colors.primarySoft },
                            ]}>
                            <Text
                              style={{
                                color: preset ? '#fff' : colors.primary,
                                fontWeight: '800',
                                fontSize: preset ? 12 : 16,
                              }}>
                              {preset ? preset.short : rule.title.charAt(0).toUpperCase()}
                            </Text>
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text
                              style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}
                              numberOfLines={1}>
                              {rule.title}
                            </Text>
                            <Text
                              style={{ color: colors.textMuted, fontSize: 12, marginTop: 3 }}
                              numberOfLines={1}>
                              {formatMoney(rule.amount)}/mo · ~day {rule.day_of_month}
                              {accName ? ` · ${accName}` : ''}
                            </Text>
                            <View style={[styles.statusPill, { backgroundColor: badge.bg }]}>
                              <Text style={{ color: badge.fg, fontSize: 11, fontWeight: '700' }}>
                                {statusLabel(cycle.status)}
                              </Text>
                            </View>
                          </View>
                          <Pressable
                            onPress={() => onDelete(rule)}
                            disabled={busyId === rule.id}
                            hitSlop={8}
                            style={{ padding: 6 }}>
                            <FontAwesome name="trash-o" size={16} color={colors.danger} />
                          </Pressable>
                          <Switch
                            value={rule.active}
                            disabled={busyId === rule.id}
                            onValueChange={() => toggleActive(rule)}
                            trackColor={{ false: colors.border, true: colors.primary }}
                            thumbColor="#fff"
                          />
                        </Pressable>
                      </SlideUpView>
                    );
                  })}
                </View>
              )}
            </>
          ) : null}

          {/* TAB 2: RECURRING RULES */}
          {tab === 'recurring' ? (
            <>
              {!showForm ? (
                <View style={{ marginBottom: 14 }}>
                  <PrimaryButton
                    label="+ Add recurring transaction"
                    onPress={() => openNewForm(false)}
                    gradient
                  />
                </View>
              ) : null}

              {recurringRules.length === 0 ? (
                <View
                  style={[
                    styles.emptyCard,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}>
                  <EmptyState
                    icon="calendar"
                    title="No recurring rules yet"
                    body="Automate monthly salary, house rent, tuition, or pocket money on a fixed day."
                  />
                </View>
              ) : (
                <View
                  style={[
                    styles.listCard,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}>
                  {recurringRules.map((rule, index) => {
                    const catColor = getCategoryColor(rule.category);
                    const accName = rule.account_id ? accountNames[rule.account_id] : null;
                    const postedThisMonth = rule.last_generated_month === thisMonth;
                    const isInc = rule.type === 'income';
                    return (
                      <SlideUpView key={rule.id} index={Math.min(index, 8)} delay={25}>
                        <Pressable
                          onPress={() => startEdit(rule)}
                          style={[
                            styles.ruleRow,
                            index < recurringRules.length - 1 && {
                              borderBottomWidth: StyleSheet.hairlineWidth,
                              borderBottomColor: colors.border,
                            },
                          ]}>
                          <View style={[styles.ruleIcon, { backgroundColor: catColor + '22' }]}>
                            <FontAwesome
                              name={getCategoryIcon(rule.category)}
                              size={16}
                              color={catColor}
                            />
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text
                              style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}
                              numberOfLines={1}>
                              {rule.title}
                            </Text>
                            <Text
                              style={{ color: colors.textMuted, fontSize: 12, marginTop: 3 }}
                              numberOfLines={1}>
                              {isInc ? '+ ' : '- '}
                              {formatMoney(rule.amount)} · day {rule.day_of_month}
                              {accName ? ` · ${accName}` : ''}
                            </Text>
                            <View
                              style={[
                                styles.statusPill,
                                {
                                  backgroundColor: !rule.active
                                    ? colors.backgroundAlt
                                    : postedThisMonth
                                      ? 'rgba(22, 163, 74, 0.16)'
                                      : colors.primarySoft,
                                },
                              ]}>
                              <Text
                                style={{
                                  color: !rule.active
                                    ? colors.textMuted
                                    : postedThisMonth
                                      ? colors.success
                                      : colors.primary,
                                  fontSize: 11,
                                  fontWeight: '700',
                                }}>
                                {!rule.active
                                  ? 'Paused'
                                  : postedThisMonth
                                    ? 'Posted this month'
                                    : isInc
                                      ? 'Scheduled income'
                                      : 'Scheduled expense'}
                              </Text>
                            </View>
                          </View>
                          <Pressable
                            onPress={() => onDelete(rule)}
                            disabled={busyId === rule.id}
                            hitSlop={8}
                            style={{ padding: 6 }}>
                            <FontAwesome name="trash-o" size={16} color={colors.danger} />
                          </Pressable>
                          <Switch
                            value={rule.active}
                            disabled={busyId === rule.id}
                            onValueChange={() => toggleActive(rule)}
                            trackColor={{ false: colors.border, true: colors.primary }}
                            thumbColor="#fff"
                          />
                        </Pressable>
                      </SlideUpView>
                    );
                  })}
                </View>
              )}
            </>
          ) : null}

          {/* TAB 3: PRESETS */}
          {tab === 'presets' ? (
            <View
              style={[
                styles.presetsCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>Popular services</Text>
              <Text style={[styles.sectionHint, { color: colors.textMuted }]}>
                Tap any service to pre-fill its category and suggested billing day
              </Text>
              <View
                style={[
                  styles.searchWrap,
                  { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                ]}>
                <FontAwesome name="search" size={14} color={colors.textMuted} />
                <TextInput
                  value={presetQuery}
                  onChangeText={setPresetQuery}
                  placeholder="Search Netflix, Spotify, PTCL…"
                  placeholderTextColor={colors.textMuted}
                  style={[styles.searchInput, { color: colors.text }]}
                />
                {presetQuery.length > 0 ? (
                  <Pressable onPress={() => setPresetQuery('')} hitSlop={8}>
                    <FontAwesome name="times-circle" size={16} color={colors.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.presetGrid}>
                {filteredPresets.map((preset) => {
                  const added = presetAlreadyAdded(preset, subscriptions);
                  return (
                    <Pressable
                      key={preset.id}
                      onPress={() => selectPreset(preset)}
                      style={({ pressed }) => [
                        styles.presetTile,
                        {
                          backgroundColor: colors.backgroundAlt,
                          borderColor: added ? colors.success + '55' : colors.border,
                          opacity: pressed ? 0.85 : 1,
                        },
                      ]}>
                      <View style={[styles.presetIcon, { backgroundColor: preset.brandColor }]}>
                        <Text style={styles.presetShort}>{preset.short}</Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={[styles.presetName, { color: colors.text }]}
                          numberOfLines={1}>
                          {preset.name}
                        </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 11 }} numberOfLines={1}>
                          {added ? 'Added ✓' : preset.category}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              {filteredPresets.length === 0 ? (
                <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 8 }}>
                  No matching services — add a custom subscription instead.
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </KeyboardScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 48 },
  heroStatsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 14,
    gap: 10,
  },
  heroLabel: {
    color: 'rgba(255,255,255,0.86)',
    fontSize: 13,
    fontWeight: '600',
  },
  heroIncomePill: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'flex-end',
  },
  heroIncomeLabel: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 2,
  },
  heroMeta: {
    color: 'rgba(255,255,255,0.8)',
    marginTop: 8,
    fontSize: 12,
    fontWeight: '500',
  },
  body: { paddingHorizontal: 16, marginTop: -18 },
  tabBar: {
    flexDirection: 'row',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 4,
    gap: 4,
    marginBottom: 14,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncCard: {
    flexDirection: 'row',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    marginBottom: 14,
  },
  syncText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  presetsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 15,
    marginBottom: 10,
  },
  formCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    marginBottom: 16,
  },
  formHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  formTitle: { fontSize: 17, fontWeight: '800' },
  kindSwitchRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  kindPill: {
    flex: 1,
    borderWidth: 1.5,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  dayHint: { fontSize: 12, marginTop: -8, marginBottom: 12, lineHeight: 17 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  accountChip: {
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  emptyCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  listCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
  },
  ruleIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusPill: {
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  presetsCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  sectionTitle: { fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  sectionHint: { fontSize: 13, marginTop: 4, marginBottom: 12, lineHeight: 18 },
  searchWrap: {
    marginBottom: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    padding: 0,
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetTile: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  presetIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetShort: { color: '#fff', fontWeight: '800', fontSize: 11 },
  presetName: { fontSize: 13, fontWeight: '700' },
});
