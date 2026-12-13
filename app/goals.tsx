import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format, parseISO } from 'date-fns';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { GuestLocked } from '@/components/GuestLocked';
import { MoneyFigure } from '@/components/MoneyFigure';
import { SlideUpView } from '@/components/Motion';
import { ProgressRing } from '@/components/ProgressRing';
import { ScreenHero } from '@/components/ScreenHero';
import {
  ButtonStack,
  EmptyState,
  ErrorText,
  Field,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { listAccounts, preferredSpendAccountId, roundMoney } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { addToGoal, deleteGoal, goalProgress, listGoals, type Goal } from '@/lib/goals';
import { parseMoneyInput } from '@/lib/ledgerMath';
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function safeDeadlineLabel(iso: string | null): string | null {
  if (!iso) return null;
  try {
    const parsed = parseISO(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return format(parsed, 'MMM d, yyyy');
  } catch {
    return iso;
  }
}

export default function GoalsScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { formatMoney, symbol } = useCurrency();
  const { isGuest } = useAuth();
  useFocusedStatusBar('light');

  const cachedGoals = cacheGet<Goal[]>('goals');
  const [goals, setGoals] = useState<Goal[]>(cachedGoals ?? []);
  const [loading, setLoading] = useState(cachedGoals === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedGoal, setSelectedGoal] = useState<Goal | null>(null);
  const [addAmount, setAddAmount] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [fromAccountId, setFromAccountId] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [data, accts] = await Promise.all([
        listGoals(),
        listAccounts().catch(() => [] as Account[]),
      ]);
      setGoals(data);
      setAccounts(accts);
      setFromAccountId((current) =>
        current && accts.some((a) => a.id === current) ? current : preferredSpendAccountId(accts)
      );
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

  async function onAddSavings() {
    if (!selectedGoal || savingRef.current) return;
    setModalError(null);
    const amt = parseMoneyInput(addAmount);
    if (amt == null) {
      setModalError('Enter a valid savings amount.');
      return;
    }
    if (accounts.length > 0 && (!fromAccountId || !accounts.some((a) => a.id === fromAccountId))) {
      setModalError('Pick which account this savings comes from.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await addToGoal(selectedGoal.id, amt, fromAccountId);
      setSelectedGoal(null);
      setAddAmount('');
      setModalError(null);
      await load();
    } catch (err) {
      setModalError(friendlyDbError(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function onDelete(goal: Goal) {
    if (savingRef.current) return;
    const ok = await confirmAction('Delete goal', `Remove "${goal.title}"?`, {
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    savingRef.current = true;
    try {
      await deleteGoal(goal.id);
      await load();
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      savingRef.current = false;
    }
  }

  const openGoals = useMemo(() => goals.filter((g) => g.status === 'open'), [goals]);
  const doneGoals = useMemo(() => goals.filter((g) => g.status === 'done'), [goals]);
  const totalSaved = useMemo(
    () => roundMoney(openGoals.reduce((sum, g) => sum + g.saved_amount, 0)),
    [openGoals]
  );
  const totalTarget = useMemo(
    () => roundMoney(openGoals.reduce((sum, g) => sum + g.target_amount, 0)),
    [openGoals]
  );
  const overallPct =
    totalTarget > 0 ? Math.max(0, Math.min((totalSaved / totalTarget) * 100, 100)) : 0;

  if (isGuest) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Stack.Screen options={{ headerShown: false }} />
        <ScreenHero title="Goals & Savings" subtitle="Save toward what matters" compact showBack />
        <GuestLocked
          title="Goals need an account"
          body="Savings goals sync across your devices after you create an account."
        />
      </View>
    );
  }

  if (loading) return <LoadingView />;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView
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
          title="Goals & Savings"
          subtitle="Track savings toward what matters"
          compact
          showBack>
          <Text style={styles.heroLabel}>Saved toward active goals</Text>
          <View style={{ marginTop: 4 }}>
            <MoneyFigure amount={totalSaved} symbol={symbol} color="#fff" size={34} />
          </View>
          {openGoals.length > 0 ? (
            <>
              <View style={styles.heroProgressTrack}>
                <View style={[styles.heroProgressFill, { width: `${overallPct}%` }]} />
              </View>
              <Text style={styles.heroMeta}>
                {Math.round(overallPct)}% of {formatMoney(totalTarget)} · {openGoals.length} active
                {doneGoals.length > 0 ? ` · ${doneGoals.length} completed` : ''}
              </Text>
            </>
          ) : doneGoals.length > 0 ? (
            <Text style={styles.heroMeta}>{doneGoals.length} completed goal(s)</Text>
          ) : null}
        </ScreenHero>

        <View style={styles.body}>
          <PrimaryButton
            label="+ Add goal"
            onPress={() => router.push('/goal-form')}
            gradient
          />

          <ErrorText message={error} />

          {goals.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <EmptyState
                icon="flag"
                title="No goals yet"
                body="Create a savings goal for an emergency fund, trip, or big purchase and watch your progress grow."
              />
            </View>
          ) : openGoals.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <EmptyState
                icon="trophy"
                title="All goals completed!"
                body="Start a new savings goal or review your completed milestones below."
              />
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              {openGoals.map((goal, index) => {
                const pct = goalProgress(goal);
                const left = roundMoney(Math.max(0, goal.target_amount - goal.saved_amount));
                const deadlineTxt = safeDeadlineLabel(goal.deadline);
                return (
                  <SlideUpView key={goal.id} index={Math.min(index, 8)} delay={35}>
                    <View
                      style={[
                        styles.goalCard,
                        { backgroundColor: colors.card, borderColor: colors.border },
                      ]}>
                      <View style={styles.row}>
                        <ProgressRing
                          percent={pct}
                          color={colors.primary}
                          trackColor={colors.border}
                          labelColor={colors.text}
                          size={56}
                        />
                        <View style={styles.meta}>
                          <Text style={[styles.goalTitle, { color: colors.text }]}>
                            {goal.title}
                          </Text>
                          {deadlineTxt ? (
                            <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                              Target date: {deadlineTxt}
                            </Text>
                          ) : null}
                          <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                            <View
                              style={[
                                styles.progressFill,
                                { width: `${pct}%`, backgroundColor: colors.primary },
                              ]}
                            />
                          </View>
                          <View style={styles.amountsRow}>
                            <Text style={{ color: colors.text, fontSize: 13, fontWeight: '700' }}>
                              {formatMoney(goal.saved_amount)}{' '}
                              <Text style={{ color: colors.textMuted, fontWeight: '500' }}>
                                of {formatMoney(goal.target_amount)}
                              </Text>
                            </Text>
                            <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600' }}>
                              {formatMoney(left)} left
                            </Text>
                          </View>
                          {goal.note ? (
                            <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
                              {goal.note}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      <View
                        style={[styles.cardActions, { borderTopColor: colors.border }]}>
                        <Pressable
                          onPress={() => {
                            setSelectedGoal(goal);
                            setAddAmount('');
                            setModalError(null);
                          }}
                          style={[styles.addSavingsBtn, { backgroundColor: colors.primarySoft }]}>
                          <FontAwesome name="plus" size={12} color={colors.primaryDark} />
                          <Text
                            style={{
                              color: colors.primaryDark,
                              fontWeight: '800',
                              fontSize: 13,
                            }}>
                            Add savings
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() =>
                            router.push({ pathname: '/goal-form', params: { id: goal.id } })
                          }
                          style={[styles.iconActionBtn, { backgroundColor: colors.backgroundAlt }]}>
                          <FontAwesome name="pencil" size={14} color={colors.text} />
                        </Pressable>
                        <Pressable
                          onPress={() => onDelete(goal)}
                          style={[styles.iconActionBtn, { backgroundColor: colors.backgroundAlt }]}>
                          <FontAwesome name="trash-o" size={14} color={colors.danger} />
                        </Pressable>
                      </View>
                    </View>
                  </SlideUpView>
                );
              })}
            </View>
          )}

          {doneGoals.length > 0 ? (
            <>
              <Text style={[styles.doneSection, { color: colors.text }]}>
                Completed ({doneGoals.length})
              </Text>
              <View
                style={[
                  styles.listCard,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}>
                {doneGoals.map((goal, index) => (
                  <View
                    key={goal.id}
                    style={[
                      styles.doneRow,
                      index < doneGoals.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.border,
                      },
                    ]}>
                    <View
                      style={[styles.doneIcon, { backgroundColor: 'rgba(22, 163, 74, 0.16)' }]}>
                      <FontAwesome name="check" size={16} color={colors.success} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>
                        {goal.title}
                      </Text>
                      <Text style={{ color: colors.success, marginTop: 3, fontWeight: '600', fontSize: 13 }}>
                        {formatMoney(goal.saved_amount)} saved
                        {goal.saved_amount > goal.target_amount
                          ? ` (goal ${formatMoney(goal.target_amount)})`
                          : ''}
                      </Text>
                    </View>
                    <Pressable onPress={() => onDelete(goal)} hitSlop={8} style={{ padding: 8 }}>
                      <FontAwesome name="trash-o" size={15} color={colors.danger} />
                    </Pressable>
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </View>
      </ScrollView>

      <Modal
        visible={Boolean(selectedGoal)}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => {
          if (!saving) setSelectedGoal(null);
        }}>
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (!saving) setSelectedGoal(null);
            }}
          />
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Add savings</Text>
            {selectedGoal ? (
              <Text style={{ color: colors.textMuted, marginBottom: 12, lineHeight: 20 }}>
                {selectedGoal.title} · {formatMoney(selectedGoal.saved_amount)} of{' '}
                {formatMoney(selectedGoal.target_amount)}
              </Text>
            ) : null}
            <Field
              value={addAmount}
              onChangeText={setAddAmount}
              keyboardType="decimal-pad"
              placeholder="Amount to add"
              autoFocus
            />
            {accounts.length > 0 ? (
              <View style={styles.modalAccountsRow}>
                {accounts.map((account) => {
                  const active = fromAccountId === account.id;
                  return (
                    <Pressable
                      key={account.id}
                      onPress={() => setFromAccountId(account.id)}
                      style={[
                        styles.modalAccountChip,
                        {
                          borderColor: active ? colors.primary : colors.border,
                          backgroundColor: active ? colors.primarySoft : colors.backgroundAlt,
                        },
                      ]}>
                      <AccountIcon
                        name={account.name}
                        kind={account.kind}
                        size={22}
                        iconPath={account.icon_path}
                      />
                      <View>
                        <Text
                          style={{
                            color: active ? colors.primaryDark : colors.text,
                            fontWeight: '700',
                            fontSize: 12,
                          }}>
                          {account.name}
                        </Text>
                        <Text
                          style={{
                            color: active ? colors.primaryDark : colors.textMuted,
                            fontWeight: '600',
                            fontSize: 10,
                          }}>
                          {formatMoney(account.balance)}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <Text
              style={{
                color: colors.textMuted,
                fontSize: 12,
                fontWeight: '500',
                marginTop: 8,
                marginBottom: 10,
                lineHeight: 17,
              }}>
              Moves money from this wallet into your Savings account if you have one (or tracks it
              without inflating spending).
            </Text>
            <ErrorText message={modalError} />
            <ButtonStack>
              <PrimaryButton label="Save" onPress={onAddSavings} loading={saving} gradient />
              <PrimaryButton
                label="Cancel"
                onPress={() => setSelectedGoal(null)}
                variant="ghost"
                disabled={saving}
              />
            </ButtonStack>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 48 },
  heroLabel: {
    color: 'rgba(255,255,255,0.86)',
    marginTop: 14,
    fontSize: 13,
    fontWeight: '600',
  },
  heroProgressTrack: {
    height: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.24)',
    marginTop: 12,
    overflow: 'hidden',
  },
  heroProgressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
  },
  heroMeta: {
    color: 'rgba(255,255,255,0.82)',
    marginTop: 7,
    fontSize: 12,
    fontWeight: '600',
  },
  body: { paddingHorizontal: 16, marginTop: -14, gap: 14 },
  emptyCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  goalCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 16,
    gap: 14,
  },
  meta: { flex: 1 },
  goalTitle: { fontSize: 16, fontWeight: '800' },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    overflow: 'hidden',
    marginTop: 10,
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  amountsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 7,
    gap: 8,
    flexWrap: 'wrap',
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  addSavingsBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    borderRadius: 12,
  },
  iconActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneSection: { fontSize: 17, fontWeight: '800', marginTop: 4 },
  listCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  doneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
  },
  doneIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.48)',
    justifyContent: 'center',
    padding: 20,
  },
  modalSheet: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 4,
  },
  modalAccountsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  modalAccountChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
});
