import FontAwesome from '@expo/vector-icons/FontAwesome';
import { addDays, endOfMonth, format, startOfMonth } from 'date-fns';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { CategoryPicker } from '@/components/CategoryPicker';
import { SlideUpView } from '@/components/Motion';
import { ScreenHero } from '@/components/ScreenHero';
import {
  EmptyState,
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import type { Account } from '@/constants/Banks';
import Colors, { type AppColors } from '@/constants/Colors';
import {
  presetAlreadyAdded,
  SUBSCRIPTION_PRESETS,
  type SubscriptionPreset,
} from '@/constants/SubscriptionPresets';
import { useColorScheme } from '@/components/useColorScheme';
import { GuestLocked } from '@/components/GuestLocked';
import { listAccounts, preferredSpendAccountId } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { createRecurring, deleteRecurring, listRecurring, setRecurringActive, updateRecurring } from '@/lib/budgets';
import { clampDayInput } from '@/lib/calendar';
import { useCurrency } from '@/lib/currency';
import { listExpensesInRange } from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import {
  statusLabel,
  subscriptionCycleStatus,
  SUBSCRIPTION_MATCH_WINDOW_DAYS,
  type SubscriptionCycleStatus,
} from '@/lib/subscriptionSync';
import { confirmAction } from '@/lib/uiFeedback';
import type { Expense, RecurringRule } from '@/types/expense';
import { MoneyFigure } from '@/components/MoneyFigure';
import { AppText } from '@/components/AppText';

function isSubscription(rule: RecurringRule) {
  return Boolean(rule.is_subscription);
}

function statusColors(
  status: SubscriptionCycleStatus,
  colors: AppColors
): { bg: string; fg: string } {
  switch (status) {
    case 'paid':
      return { bg: 'rgba(34, 197, 94, 0.15)', fg: '#16A34A' };
    case 'waiting':
      return { bg: colors.primarySoft, fg: colors.primary };
    case 'upcoming':
      return { bg: colors.backgroundAlt, fg: colors.textMuted };
    case 'missed':
      return { bg: 'rgba(239, 68, 68, 0.12)', fg: colors.danger };
    case 'paused':
      return { bg: colors.backgroundAlt, fg: colors.textMuted };
  }
}

export default function SubscriptionsScreen() {
  const colors = Colors[useColorScheme()];
  const { user, isGuest } = useAuth();
  const { formatMoney, symbol } = useCurrency();
  const cachedRules = cacheGet<RecurringRule[]>('recurring');
  const cachedAccounts = cacheGet<Account[]>('accounts:false');
  const [rules, setRules] = useState<RecurringRule[]>(() =>
    (cachedRules ?? []).filter(isSubscription)
  );
  const [accounts, setAccounts] = useState<Account[]>(cachedAccounts ?? []);
  const [monthExpenses, setMonthExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(cachedRules === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Bills');
  const [dayOfMonth, setDayOfMonth] = useState('1');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [presetQuery, setPresetQuery] = useState('');
  const [saving, setSaving] = useState(false);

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
      setRules(data.filter(isSubscription));
      setAccounts(accts);
      setMonthExpenses(expenses);
      if (accts.length > 0) {
        setAccountId((prev) => prev ?? preferredSpendAccountId(accts));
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
      load();
    }, [load])
  );

  const monthlyTotal = useMemo(
    () => rules.filter((r) => r.active).reduce((sum, r) => sum + r.amount, 0),
    [rules]
  );
  const activeCount = useMemo(() => rules.filter((r) => r.active).length, [rules]);
  const paidCount = useMemo(
    () =>
      rules.filter((r) => subscriptionCycleStatus(r, monthExpenses).status === 'paid').length,
    [rules, monthExpenses]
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

  function openCustomForm() {
    setEditingId(null);
    setSelectedPresetId('custom');
    setTitle('');
    setCategory('Bills');
    setDayOfMonth('1');
    setAmount('');
    setShowForm(true);
    setError(null);
  }

  function selectPreset(preset: SubscriptionPreset) {
    setEditingId(null);
    setSelectedPresetId(preset.id);
    setTitle(preset.name);
    setCategory(preset.category);
    setDayOfMonth(String(preset.suggestedDay ?? 1));
    setAmount('');
    setShowForm(true);
    setError(null);
  }

  function startEdit(rule: RecurringRule) {
    setEditingId(rule.id);
    setSelectedPresetId('custom');
    setTitle(rule.title);
    setAmount(String(rule.amount));
    setCategory(rule.category);
    setDayOfMonth(String(rule.day_of_month));
    setAccountId(rule.account_id);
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
    const ok = await confirmAction('Delete subscription', `Remove "${rule.title}"?`);
    if (!ok) return;
    try {
      await deleteRecurring(rule.id);
      if (editingId === rule.id) closeForm();
      load();
    } catch (err) {
      setError(friendlyDbError(err));
    }
  }

  async function toggleActive(rule: RecurringRule) {
    try {
      await setRecurringActive(rule.id, !rule.active);
      load();
    } catch (err) {
      setError(friendlyDbError(err));
    }
  }

  async function onCreate() {
    if (!user) return;
    setError(null);
    const amt = Number(amount);
    const day = clampDayInput(Number(dayOfMonth));
    if (!title.trim()) {
      setError('Enter a subscription name.');
      return;
    }
    if (!amount.trim() || Number.isNaN(amt) || amt <= 0) {
      setError('Enter a valid amount.');
      return;
    }
    if (Number.isNaN(Number(dayOfMonth)) || day < 1 || day > 31) {
      setError('Day of month must be 1–31.');
      return;
    }
    if (!accountId) {
      setError(
        accounts.length === 0 ? 'Add a wallet account first.' : 'Choose an account for this subscription.'
      );
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateRecurring({
          id: editingId,
          title,
          amount: amt,
          category,
          day_of_month: day,
          account_id: accountId,
        });
      } else {
        await createRecurring({
          userId: user.id,
          title,
          amount: amt,
          category,
          type: 'expense',
          day_of_month: day,
          account_id: accountId,
          is_subscription: true,
        });
      }
      setTitle('');
      setAmount('');
      setDayOfMonth('1');
      closeForm();
      load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  if (isGuest) {
    return (
      <GuestLocked
        title="Subscriptions need an account"
        body="Recurring bills stay in the cloud after you create an account."
      />
    );
  }

  if (loading) return <LoadingView />;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="none"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={colors.primary}
          />
        }>
        <ScreenHero
          title="Subscriptions"
          subtitle="Track expected bills · bank alerts mark them paid"
          compact
          showBack>
          <AppText style={styles.heroLabel}>Monthly total (active)</AppText>
          <View style={{ marginTop: 4 }}>
            <MoneyFigure amount={monthlyTotal} symbol={symbol} color="#fff" size={36} />
          </View>
          {rules.length > 0 ? (
            <AppText style={styles.heroMeta}>
              {paidCount} paid · {activeCount} active · {rules.length - activeCount} paused
            </AppText>
          ) : null}
        </ScreenHero>

        <View style={styles.body}>
          <View
            style={[
              styles.syncCard,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
              },
            ]}>
            <FontAwesome name="exchange" size={14} color={colors.primary} style={{ marginTop: 2 }} />
            <Text style={[styles.syncText, { color: colors.text }]}>
              Bank notifications mark a bill paid within ±{SUBSCRIPTION_MATCH_WINDOW_DAYS} days of
              the billing day, so an early or late Netflix charge won’t post twice. If nothing
              arrives after the window, we’ll add it once as a fallback.
            </Text>
          </View>

          <View
            style={[
              styles.quickCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                shadowColor: '#1A1D26',
              },
            ]}>
            <View style={styles.quickHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, { color: colors.text }]}>Quick add</Text>
                <Text style={[styles.sectionHint, { color: colors.textMuted }]}>
                  Choose a service, then enter amount and expected billing day
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.searchWrap,
                { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
              ]}>
              <FontAwesome name="search" size={14} color={colors.textMuted} />
              <TextInput
                value={presetQuery}
                onChangeText={setPresetQuery}
                placeholder="Search services…"
                placeholderTextColor={colors.textMuted}
                style={[styles.searchInput, { color: colors.text }]}
              />
              {presetQuery.length > 0 ? (
                <Pressable onPress={() => setPresetQuery('')} hitSlop={8}>
                  <FontAwesome name="times-circle" size={16} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.presetRow}
              keyboardShouldPersistTaps="always"
              keyboardDismissMode="none">
              <Pressable
                onPress={openCustomForm}
                style={({ pressed }) => [
                  styles.presetPill,
                  {
                    backgroundColor:
                      selectedPresetId === 'custom' ? colors.primarySoft : colors.backgroundAlt,
                    borderColor: selectedPresetId === 'custom' ? colors.primary : colors.border,
                    opacity: pressed ? 0.88 : 1,
                  },
                ]}>
                <View style={[styles.presetIcon, { backgroundColor: colors.primary }]}>
                  <FontAwesome name="plus" size={14} color="#fff" />
                </View>
                <Text style={[styles.presetName, { color: colors.text }]} numberOfLines={1}>
                  Custom
                </Text>
              </Pressable>

              {filteredPresets.map((preset) => {
                const added = presetAlreadyAdded(preset, rules);
                const selected = selectedPresetId === preset.id;
                return (
                  <Pressable
                    key={preset.id}
                    onPress={() => selectPreset(preset)}
                    style={({ pressed }) => [
                      styles.presetPill,
                      {
                        backgroundColor: selected ? colors.primarySoft : colors.backgroundAlt,
                        borderColor: selected ? colors.primary : colors.border,
                        opacity: pressed ? 0.88 : added && !selected ? 0.7 : 1,
                      },
                    ]}>
                    <View style={[styles.presetIcon, { backgroundColor: preset.brandColor }]}>
                      <Text style={styles.presetShort}>{preset.short}</Text>
                    </View>
                    <View style={styles.presetTextCol}>
                      <Text style={[styles.presetName, { color: colors.text }]} numberOfLines={1}>
                        {preset.name}
                      </Text>
                      {added ? (
                        <Text style={[styles.addedTag, { color: colors.textMuted }]}>Added</Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>

            {filteredPresets.length === 0 ? (
              <Text style={[styles.noResults, { color: colors.textMuted }]}>
                No matching services — try Custom.
              </Text>
            ) : null}

            {showForm ? (
              <View style={[styles.formBlock, { borderTopColor: colors.border }]}>
                <Text style={[styles.formTitle, { color: colors.text }]}>
                  {editingId
                    ? 'Edit subscription'
                    : selectedPresetId === 'custom'
                      ? 'Custom subscription'
                      : title || 'Details'}
                </Text>

                {editingId || selectedPresetId === 'custom' ? (
                  <>
                    <Label>Name</Label>
                    <Field value={title} onChangeText={setTitle} placeholder="e.g. Netflix" />
                  </>
                ) : null}

                <Label>Amount</Label>
                <Field
                  value={amount}
                  onChangeText={setAmount}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  autoFocus={!editingId && selectedPresetId !== 'custom'}
                />

                {editingId || selectedPresetId === 'custom' ? (
                  <>
                    <Label>Category</Label>
                    <CategoryPicker value={category} onChange={setCategory} />
                  </>
                ) : null}

                <Label>Expected billing day (1–31)</Label>
                <Field value={dayOfMonth} onChangeText={setDayOfMonth} keyboardType="number-pad" />
                <Text style={[styles.dayHint, { color: colors.textMuted }]}>
                  Soft date (±{SUBSCRIPTION_MATCH_WINDOW_DAYS} days). Shorter months use the last
                  day. Bank capture in that window marks it paid.
                </Text>

                {accounts.length > 0 ? (
                  <>
                    <Label>Account</Label>
                    <View style={styles.chipRow}>
                      {accounts.map((a) => (
                        <Pressable
                          key={a.id}
                          onPress={() => setAccountId(a.id)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor:
                                accountId === a.id ? colors.primary : colors.backgroundAlt,
                              borderColor: accountId === a.id ? colors.primary : colors.border,
                            },
                          ]}>
                          <AccountIcon name={a.name} kind={a.kind} size={22} iconPath={a.icon_path} />
                          <Text
                            style={{
                              color: accountId === a.id ? '#fff' : colors.text,
                              fontSize: 13,
                              fontWeight: '600',
                            }}>
                            {a.name}
                            {a.is_savings ? ' · Savings' : ''}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                ) : null}

                <ErrorText message={error} />
                <PrimaryButton
                  label={editingId ? 'Save changes' : 'Save subscription'}
                  onPress={onCreate}
                  loading={saving}
                  gradient
                />
                <View style={{ height: 6 }} />
                <PrimaryButton label="Cancel" onPress={closeForm} variant="ghost" />
              </View>
            ) : null}
          </View>

          {!showForm ? <ErrorText message={error} /> : null}

          <Text style={[styles.listHeading, { color: colors.text }]}>Your subscriptions</Text>

          {rules.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <EmptyState
                title="None yet"
                body="Swipe the Quick add row and tap a service to get started."
              />
            </View>
          ) : (
            <View style={[styles.listCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {rules.map((rule, index) => {
                const cycle = subscriptionCycleStatus(rule, monthExpenses);
                const badge = statusColors(cycle.status, colors);
                return (
                  <SlideUpView key={rule.id} index={Math.min(index, 8)} delay={30}>
                    <Pressable
                      onPress={() => startEdit(rule)}
                      style={[
                        styles.ruleRow,
                        index < rules.length - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: colors.border,
                        },
                      ]}>
                      <View style={[styles.ruleIcon, { backgroundColor: colors.primarySoft }]}>
                        <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 16 }}>
                          {rule.title.charAt(0).toUpperCase()}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>
                          {rule.title}
                        </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 4 }}>
                          {formatMoney(rule.amount)}/mo · {rule.category} · ~day {rule.day_of_month}
                        </Text>
                        <View style={[styles.statusPill, { backgroundColor: badge.bg }]}>
                          <Text style={{ color: badge.fg, fontSize: 11, fontWeight: '700' }}>
                            {statusLabel(cycle.status)}
                          </Text>
                        </View>
                      </View>
                      <Pressable
                        onPress={() => onDelete(rule)}
                        hitSlop={8}
                        style={{ padding: 6, marginRight: 4 }}>
                        <FontAwesome name="trash-o" size={16} color={colors.danger} />
                      </Pressable>
                      <Switch
                        value={rule.active}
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
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 48 },
  heroLabel: {
    color: 'rgba(255,255,255,0.85)',
    marginTop: 18,
    fontSize: 13,
    fontWeight: '600',
  },
  heroValue: {
    color: '#fff',
    fontSize: 36,
    fontWeight: '800',
    marginTop: 4,
    letterSpacing: -0.5,
  },
  heroMeta: {
    color: 'rgba(255,255,255,0.75)',
    marginTop: 6,
    fontSize: 13,
    fontWeight: '500',
  },
  body: { paddingHorizontal: 16, marginTop: -18 },
  syncCard: {
    flexDirection: 'row',
    gap: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    marginBottom: 14,
  },
  syncText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  quickCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: 16,
    paddingBottom: 14,
    marginBottom: 20,
    elevation: 4,
    shadowOpacity: 0.1,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    overflow: 'hidden',
  },
  quickHeader: {
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  sectionTitle: { fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },
  sectionHint: { fontSize: 13, marginTop: 4, lineHeight: 18, fontWeight: '500' },
  searchWrap: {
    marginHorizontal: 16,
    marginBottom: 12,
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
  presetRow: {
    paddingHorizontal: 16,
    gap: 8,
    paddingBottom: 4,
  },
  presetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 12,
    maxWidth: 180,
  },
  presetIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetShort: { color: '#fff', fontWeight: '800', fontSize: 11 },
  presetTextCol: { flexShrink: 1, minWidth: 0 },
  presetName: { fontSize: 13, fontWeight: '700' },
  addedTag: { fontSize: 10, fontWeight: '600', marginTop: 1 },
  noResults: {
    paddingHorizontal: 16,
    paddingTop: 4,
    fontSize: 13,
    fontWeight: '500',
  },
  formBlock: {
    marginTop: 12,
    paddingTop: 14,
    paddingHorizontal: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  formTitle: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 12,
  },
  dayHint: { fontSize: 12, marginTop: -8, marginBottom: 10, lineHeight: 17 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  listHeading: {
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 10,
    letterSpacing: -0.2,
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
});
