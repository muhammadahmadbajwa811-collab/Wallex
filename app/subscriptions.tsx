import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { CategoryPicker } from '@/components/CategoryPicker';
import { SlideUpView } from '@/components/Motion';
import { ScreenHero } from '@/components/ScreenHero';
import {
  Card,
  EmptyState,
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { createRecurring, listRecurring } from '@/lib/budgets';
import { useCurrency } from '@/lib/currency';
import { friendlyDbError } from '@/lib/profiles';
import { supabase } from '@/lib/supabase';
import type { RecurringRule } from '@/types/expense';

function isSubscription(rule: RecurringRule) {
  return rule.type === 'expense' || Boolean(rule.is_subscription);
}

export default function SubscriptionsScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user } = useAuth();
  const { formatMoney } = useCurrency();
  const [rules, setRules] = useState<RecurringRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Bills');
  const [dayOfMonth, setDayOfMonth] = useState('1');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const data = await listRecurring();
      setRules(data.filter(isSubscription));
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load])
  );

  const monthlyTotal = useMemo(
    () => rules.filter((r) => r.active).reduce((sum, r) => sum + r.amount, 0),
    [rules]
  );
  const activeCount = useMemo(() => rules.filter((r) => r.active).length, [rules]);

  async function toggleActive(rule: RecurringRule) {
    try {
      await supabase.from('recurring_rules').update({ active: !rule.active }).eq('id', rule.id);
      load();
    } catch (err) {
      setError(friendlyDbError(err));
    }
  }

  async function onCreate() {
    if (!user) return;
    setError(null);
    const amt = Number(amount);
    const day = Number(dayOfMonth);
    if (!title.trim()) {
      setError('Enter a subscription name.');
      return;
    }
    if (!amount.trim() || Number.isNaN(amt) || amt <= 0) {
      setError('Enter a valid amount.');
      return;
    }
    if (Number.isNaN(day) || day < 1 || day > 28) {
      setError('Day of month must be 1–28.');
      return;
    }

    setSaving(true);
    try {
      await createRecurring({
        userId: user.id,
        title,
        amount: amt,
        category,
        type: 'expense',
        day_of_month: day,
        is_subscription: true,
      });
      setTitle('');
      setAmount('');
      setShowForm(false);
      load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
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
              load();
            }}
            tintColor="#fff"
          />
        }>
        <ScreenHero title="Subscriptions" subtitle="Recurring expenses and services" compact>
          <Text style={styles.heroLabel}>Monthly total (active)</Text>
          <Text style={styles.heroValue}>{formatMoney(monthlyTotal)}</Text>
          {rules.length > 0 ? (
            <Text style={styles.heroMeta}>
              {activeCount} active · {rules.length - activeCount} paused
            </Text>
          ) : null}
        </ScreenHero>

        <View style={styles.body}>
          <PrimaryButton
            label={showForm ? 'Cancel' : 'Add subscription'}
            onPress={() => setShowForm((v) => !v)}
            gradient={!showForm}
            variant={showForm ? 'ghost' : 'primary'}
          />

          {showForm ? (
            <Card style={styles.formCard}>
              <Label>Name</Label>
              <Field value={title} onChangeText={setTitle} placeholder="e.g. Netflix" />
              <Label>Amount</Label>
              <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
              <Label>Category</Label>
              <CategoryPicker value={category} onChange={setCategory} />
              <Label>Day of month (1–28)</Label>
              <Field value={dayOfMonth} onChangeText={setDayOfMonth} keyboardType="number-pad" />
              <ErrorText message={error} />
              <PrimaryButton label="Save subscription" onPress={onCreate} loading={saving} gradient />
            </Card>
          ) : null}

          {!showForm ? <ErrorText message={error} /> : null}

          <Pressable onPress={() => router.push('/recurring-form')} style={styles.manageLink}>
            <Text style={{ color: colors.primary, fontWeight: '700' }}>
              Manage all recurring rules ›
            </Text>
          </Pressable>

          {rules.length === 0 ? (
            <EmptyState
              title="No subscriptions"
              body="Add streaming, memberships, or other monthly charges."
            />
          ) : (
            <View style={[styles.listCard, { backgroundColor: colors.card }]}>
              {rules.map((rule, index) => (
                <SlideUpView key={rule.id} index={Math.min(index, 8)} delay={30}>
                  <View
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
                        {formatMoney(rule.amount)}/mo · {rule.category} · day {rule.day_of_month}
                      </Text>
                      {!rule.active ? (
                        <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4, fontStyle: 'italic' }}>
                          Paused
                        </Text>
                      ) : null}
                    </View>
                    <Switch
                      value={rule.active}
                      onValueChange={() => toggleActive(rule)}
                      trackColor={{ false: colors.border, true: colors.primary }}
                      thumbColor="#fff"
                    />
                  </View>
                </SlideUpView>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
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
  formCard: { borderRadius: 22 },
  manageLink: { paddingVertical: 4 },
  listCard: {
    borderRadius: 22,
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
});
