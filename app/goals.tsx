import { useFocusEffect, useRouter } from 'expo-router';
import { format, parseISO } from 'date-fns';
import { useCallback, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { SlideUpView } from '@/components/Motion';
import { ProgressRing } from '@/components/ProgressRing';
import { ScreenHero } from '@/components/ScreenHero';
import {
  EmptyState,
  ErrorText,
  Field,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useCurrency } from '@/lib/currency';
import { listAccounts, preferredSpendAccountId } from '@/lib/accounts';
import { addToGoal, deleteGoal, goalProgress, listGoals, type Goal } from '@/lib/goals';
import { GuestLocked } from '@/components/GuestLocked';
import { useAuth } from '@/lib/auth';
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

export default function GoalsScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { formatMoney } = useCurrency();
  const { isGuest } = useAuth();
  const cachedGoals = cacheGet<Goal[]>('goals');
  const [goals, setGoals] = useState<Goal[]>(cachedGoals ?? []);
  const [loading, setLoading] = useState(cachedGoals === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedGoal, setSelectedGoal] = useState<Goal | null>(null);
  const [addAmount, setAddAmount] = useState('');
  const [fromAccountId, setFromAccountId] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [data, accts] = await Promise.all([listGoals(), listAccounts().catch(() => [] as Account[])]);
      setGoals(data);
      setAccounts(accts);
      setFromAccountId((current) => current || preferredSpendAccountId(accts));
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

  async function onAddSavings() {
    if (!selectedGoal) return;
    const amt = Number(addAmount);
    if (!addAmount.trim() || Number.isNaN(amt) || amt <= 0) {
      showMessage('Invalid amount', 'Enter a valid savings amount.');
      return;
    }
    if (accounts.length > 0 && !fromAccountId) {
      showMessage('Choose account', 'Pick which account this savings comes from.');
      return;
    }
    setSaving(true);
    try {
      await addToGoal(selectedGoal.id, amt, fromAccountId);
      setSelectedGoal(null);
      setAddAmount('');
      load();
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  async function onDelete(goal: Goal) {
    const ok = await confirmAction('Delete goal', `Remove "${goal.title}"?`);
    if (!ok) return;
    try {
      await deleteGoal(goal.id);
      load();
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    }
  }

  const openGoals = useMemo(() => goals.filter((g) => g.status === 'open'), [goals]);
  const doneGoals = useMemo(() => goals.filter((g) => g.status === 'done'), [goals]);
  const totalSaved = useMemo(
    () => openGoals.reduce((sum, g) => sum + g.saved_amount, 0),
    [openGoals]
  );

  if (isGuest) {
    return (
      <GuestLocked
        title="Goals need an account"
        body="Savings goals sync to the cloud after you create an account."
      />
    );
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
            tintColor={colors.primary}
          />
        }>
        <ScreenHero title="Goals" subtitle="Track savings toward what matters" compact showBack>
          <Text style={styles.heroLabel}>Total saved</Text>
          <Text style={styles.heroValue}>{formatMoney(totalSaved)}</Text>
          {openGoals.length > 0 ? (
            <Text style={styles.heroMeta}>
              {openGoals.length} active goal{openGoals.length === 1 ? '' : 's'}
            </Text>
          ) : null}
        </ScreenHero>

        <View style={styles.body}>
          <PrimaryButton
            label="Add goal"
            onPress={() => router.push('/goal-form')}
            gradient
          />

          <ErrorText message={error} />

          {goals.length === 0 ? (
            <EmptyState
              title="No goals yet"
              body="Create a savings goal and add money as you go."
            />
          ) : openGoals.length === 0 ? (
            <EmptyState
              title="No active goals"
              body="Add a new goal or check completed goals below."
            />
          ) : (
            <View style={[styles.listCard, { backgroundColor: colors.card }]}>
              {openGoals.map((goal, index) => {
                const pct = goalProgress(goal);
                return (
                  <SlideUpView key={goal.id} index={Math.min(index, 8)} delay={40}>
                    <Pressable
                      onPress={() => {
                        setSelectedGoal(goal);
                        setAddAmount('');
                      }}
                      onLongPress={() => onDelete(goal)}
                      style={[
                        styles.row,
                        index < openGoals.length - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: colors.border,
                        },
                      ]}>
                      <ProgressRing
                        percent={pct}
                        color={colors.primary}
                        trackColor={colors.border}
                        labelColor={colors.text}
                        size={52}
                      />
                      <View style={styles.meta}>
                        <Text style={[styles.goalTitle, { color: colors.text }]}>{goal.title}</Text>
                        {goal.deadline ? (
                          <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                            by {format(parseISO(goal.deadline), 'MMM d, yyyy')}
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
                        <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 6 }}>
                          {formatMoney(goal.saved_amount)} of {formatMoney(goal.target_amount)}
                        </Text>
                        {goal.note ? (
                          <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
                            {goal.note}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  </SlideUpView>
                );
              })}
            </View>
          )}

          {openGoals.length > 0 ? (
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              Tap a goal to add savings · long press to delete
            </Text>
          ) : null}

          {doneGoals.length > 0 ? (
            <>
              <Text style={[styles.doneSection, { color: colors.text }]}>Completed</Text>
              <View style={[styles.listCard, { backgroundColor: colors.card, opacity: 0.9 }]}>
                {doneGoals.map((goal, index) => (
                  <Pressable
                    key={goal.id}
                    onLongPress={() => onDelete(goal)}
                    style={[
                      styles.doneRow,
                      index < doneGoals.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.border,
                      },
                    ]}>
                    <View style={[styles.doneIcon, { backgroundColor: colors.primarySoft }]}>
                      <Text style={{ color: colors.primary, fontWeight: '800' }}>✓</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.text, fontWeight: '700' }}>{goal.title}</Text>
                      <Text style={{ color: colors.success, marginTop: 4, fontWeight: '600' }}>
                        {formatMoney(goal.target_amount)} saved
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
        </View>
      </ScrollView>

      <Modal
        visible={Boolean(selectedGoal)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedGoal(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelectedGoal(null)} />
          <View style={[styles.modalSheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Add savings</Text>
            {selectedGoal ? (
              <Text style={{ color: colors.textMuted, marginBottom: 12, lineHeight: 20 }}>
                {selectedGoal.title}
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
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                {accounts.map((account) => {
                  const active = fromAccountId === account.id;
                  return (
                    <Pressable
                      key={account.id}
                      onPress={() => setFromAccountId(account.id)}
                      style={{
                        borderWidth: 1,
                        borderColor: active ? colors.primary : colors.border,
                        backgroundColor: active ? colors.primarySoft : colors.backgroundAlt,
                        borderRadius: 12,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                      }}>
                      <Text style={{ color: active ? colors.primary : colors.text, fontWeight: '700', fontSize: 12 }}>
                        {account.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600', marginTop: 8, marginBottom: 8 }}>
              Money moves from this account into Savings when you have one. It does not count as monthly spending.
            </Text>
            <PrimaryButton label="Save" onPress={onAddSavings} loading={saving} gradient />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 40 },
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
  body: { paddingHorizontal: 16, marginTop: -14, gap: 14 },
  listCard: {
    borderRadius: 22,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 14,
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
  hint: { fontSize: 12, textAlign: 'center' },
  doneSection: { fontSize: 18, fontWeight: '700', marginTop: 4 },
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
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheet: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 4,
  },
});
