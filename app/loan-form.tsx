import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { CalendarField } from '@/components/CalendarField';
import {
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { addLoanPayment, createLoan, listLoans } from '@/lib/loans';
import { friendlyDbError } from '@/lib/profiles';
import { toDateInputValue } from '@/lib/expenses';
import { useCurrency } from '@/lib/currency';
import { paramString } from '@/lib/uiFeedback';
import type { Loan } from '@/types/expense';

export default function LoanFormScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user } = useAuth();
  const { formatMoney } = useCurrency();
  const params = useLocalSearchParams<{ id?: string | string[]; mode?: string | string[] }>();
  const loanId = paramString(params.id);
  const paymentMode = paramString(params.mode) === 'payment' && Boolean(loanId);

  const [loan, setLoan] = useState<Loan | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [personName, setPersonName] = useState('');
  const [direction, setDirection] = useState<'lent' | 'borrowed'>('lent');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [dueDate, setDueDate] = useState(toDateInputValue(new Date()));
  const [accountId, setAccountId] = useState<string | null>(null);
  const [paidAt, setPaidAt] = useState(toDateInputValue(new Date()));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(paymentMode);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listAccounts()
      .then(setAccounts)
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    if (!paymentMode || !loanId) return;
    let active = true;
    listLoans()
      .then((loans) => {
        if (!active) return;
        const found = loans.find((l) => l.id === loanId) ?? null;
        setLoan(found);
        if (!found) setError('Loan not found.');
      })
      .catch((err) => {
        if (active) setError(friendlyDbError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [paymentMode, loanId]);

  async function onSaveCreate() {
    setError(null);
    const amt = Number(amount);
    if (!personName.trim()) {
      setError('Enter a person name.');
      return;
    }
    if (!amount.trim() || Number.isNaN(amt) || amt <= 0) {
      setError('Enter a valid amount.');
      return;
    }
    if (!user) {
      setError('You must be logged in.');
      return;
    }

    setSaving(true);
    try {
      await createLoan({
        userId: user.id,
        person_name: personName,
        direction,
        amount: amt,
        note,
        due_date: dueDate,
        account_id: accountId,
      });
      router.back();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  async function onSavePayment() {
    if (!loan || !user) return;
    setError(null);
    const amt = Number(amount);
    if (!amount.trim() || Number.isNaN(amt) || amt <= 0) {
      setError('Enter a valid payment amount.');
      return;
    }

    setSaving(true);
    try {
      await addLoanPayment({
        userId: user.id,
        loan,
        amount: amt,
        account_id: accountId,
        note,
        paid_at: paidAt,
      });
      router.back();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingView />;

  if (paymentMode && loan) {
    return (
      <>
        <Stack.Screen options={{ title: `Payment — ${loan.person_name}` }} />
        <KeyboardAvoidingView
          style={[styles.flex, { backgroundColor: colors.background }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.content}>
            <Text style={[styles.remaining, { color: colors.textMuted }]}>
              Remaining: {formatMoney(loan.remaining)}
            </Text>

            <Label>Payment amount</Label>
            <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />

            {accounts.length > 0 ? (
              <>
                <Label>Account (optional)</Label>
                <View style={styles.chipRow}>
                  <Pressable
                    onPress={() => setAccountId(null)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: !accountId ? colors.primary : colors.card,
                        borderColor: !accountId ? colors.primary : colors.border,
                      },
                    ]}>
                    <Text style={{ color: !accountId ? '#fff' : colors.text, fontSize: 13 }}>None</Text>
                  </Pressable>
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
                      <Text
                        style={{
                          color: accountId === a.id ? '#fff' : colors.text,
                          fontSize: 13,
                        }}>
                        {a.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            <CalendarField value={paidAt} onChange={setPaidAt} label="Payment date" />

            <Label>Note (optional)</Label>
            <Field value={note} onChangeText={setNote} placeholder="Payment note" />

            <ErrorText message={error} />
            <PrimaryButton label="Record payment" onPress={onSavePayment} loading={saving} gradient />
          </ScrollView>
        </KeyboardAvoidingView>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Add loan' }} />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Label>Person</Label>
          <Field value={personName} onChangeText={setPersonName} placeholder="Who lent/borrowed?" />

          <Label>Direction</Label>
          <View style={styles.dirRow}>
            {(['lent', 'borrowed'] as const).map((d) => {
              const active = direction === d;
              return (
                <Pressable
                  key={d}
                  onPress={() => setDirection(d)}
                  style={[
                    styles.dirChip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '700' }}>
                    {d === 'lent' ? 'I lent (owed to me)' : 'I borrowed (I owe)'}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Label>Amount</Label>
          <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />

          {accounts.length > 0 ? (
            <>
              <Label>Linked account (optional)</Label>
              <View style={styles.chipRow}>
                <Pressable
                  onPress={() => setAccountId(null)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: !accountId ? colors.primary : colors.card,
                      borderColor: !accountId ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: !accountId ? '#fff' : colors.text, fontSize: 13 }}>None</Text>
                </Pressable>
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
                    <Text style={{ color: accountId === a.id ? '#fff' : colors.text, fontSize: 13 }}>
                      {a.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}

          <CalendarField value={dueDate} onChange={setDueDate} label="Due date (optional)" />

          <Label>Note (optional)</Label>
          <Field value={note} onChangeText={setNote} placeholder="Details" />

          <ErrorText message={error} />
          <PrimaryButton label="Create loan" onPress={onSaveCreate} loading={saving} gradient />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  remaining: { fontSize: 15, fontWeight: '600', marginBottom: 16 },
  dirRow: { gap: 8, marginBottom: 14 },
  dirChip: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
