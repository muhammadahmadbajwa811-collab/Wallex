import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { CategoryPicker } from '@/components/CategoryPicker';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import {
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import type { Account } from '@/constants/Banks';
import { isIncomeOnlyCategory } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { GuestLocked } from '@/components/GuestLocked';
import { listAccounts, preferredSpendAccountId } from '@/lib/accounts';
import { createRecurring, listRecurring, setRecurringActive } from '@/lib/budgets';
import { clampDayInput } from '@/lib/calendar';
import { useAuth } from '@/lib/auth';
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import type { RecurringRule } from '@/types/expense';
import { useCurrency } from '@/lib/currency';

export default function RecurringFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user, isGuest } = useAuth();
  const { formatMoney } = useCurrency();
  const cachedRules = cacheGet<RecurringRule[]>('recurring');
  const cachedAccounts = cacheGet<Account[]>('accounts:false');
  const [rules, setRules] = useState<RecurringRule[]>(cachedRules ?? []);
  const [accounts, setAccounts] = useState<Account[]>(cachedAccounts ?? []);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Bills');
  const [dayOfMonth, setDayOfMonth] = useState('1');
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(cachedRules === undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [r, a] = await Promise.all([listRecurring(), listAccounts().catch(() => [])]);
      setRules(r);
      setAccounts(a);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (accounts.length > 0 && !accountId) {
      setAccountId(preferredSpendAccountId(accounts));
    }
  }, [accounts, accountId]);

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
    const day = Number(dayOfMonth);
    if (!title.trim()) {
      setError('Enter a title.');
      return;
    }
    if (!amount.trim() || Number.isNaN(amt) || amt <= 0) {
      setError('Enter a valid amount.');
      return;
    }
    const clamped = clampDayInput(day);
    if (Number.isNaN(day) || clamped < 1 || clamped > 31) {
      setError('Day of month must be 1–31.');
      return;
    }
    if (!accountId) {
      setError(accounts.length === 0 ? 'Add a wallet account first.' : 'Choose an account for this rule.');
      return;
    }

    setSaving(true);
    try {
      await createRecurring({
        userId: user.id,
        title,
        amount: amt,
        category,
        account_id: accountId,
        type,
        day_of_month: clamped,
      });
      setTitle('');
      setAmount('');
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
        title="Recurring rules need an account"
        body="Automatic monthly posts sync after you create an account."
      />
    );
  }

  if (loading) return <LoadingView />;

  return (
    <>
      <Stack.Screen options={{ title: 'Recurring' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
          <Text style={[styles.section, { color: colors.text }]}>Existing rules</Text>
          {rules.length === 0 ? (
            <Text style={{ color: colors.textMuted, marginBottom: 16 }}>No recurring rules yet.</Text>
          ) : (
            rules.map((rule) => (
              <View
                key={rule.id}
                style={[styles.ruleRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>{rule.title}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 2 }}>
                    {formatMoney(rule.amount)} · {rule.category} · day {rule.day_of_month}
                  </Text>
                </View>
                <Switch
                  value={rule.active}
                  onValueChange={() => toggleActive(rule)}
                  trackColor={{ true: colors.primary }}
                />
              </View>
            ))
          )}

          <Text style={[styles.section, { color: colors.text, marginTop: 20 }]}>Create rule</Text>

          <Label>Title</Label>
          <Field value={title} onChangeText={setTitle} placeholder="e.g. Rent, Salary" />

          <View style={styles.typeRow}>
            {(['expense', 'income'] as const).map((t) => {
              const active = type === t;
              return (
                <Pressable
                  key={t}
                  onPress={() => {
                    setType(t);
                    if (t === 'income') setCategory('Salary');
                    else if (isIncomeOnlyCategory(category)) setCategory('Bills');
                  }}
                  style={[
                    styles.typeChip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '700' }}>
                    {t === 'expense' ? 'Expense' : 'Income'}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Label>Amount</Label>
          <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />

          <Label>Category</Label>
          <CategoryPicker value={category} onChange={setCategory} type={type} />

          <Label>Day of month (1–31)</Label>
          <Field value={dayOfMonth} onChangeText={setDayOfMonth} keyboardType="number-pad" />
          <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: -8, marginBottom: 12 }}>
            If the month is shorter, we bill on the last day.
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
                        backgroundColor: accountId === a.id ? colors.primary : colors.card,
                        borderColor: accountId === a.id ? colors.primary : colors.border,
                      },
                    ]}>
                    <AccountIcon name={a.name} kind={a.kind} size={22} iconPath={a.icon_path} />
                    <Text style={{ color: accountId === a.id ? '#fff' : colors.text, fontSize: 13 }}>
                      {a.name}
                      {a.is_savings ? ' · Savings' : ''}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}

          <ErrorText message={error} />
          <PrimaryButton label="Add recurring rule" onPress={onCreate} loading={saving} gradient />
      </KeyboardScreen>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 40 },
  section: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    gap: 12,
  },
  typeRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  typeChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
