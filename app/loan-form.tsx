import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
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
import { addLoanPayment, createLoan, getLoan, updateLoan } from '@/lib/loans';
import { friendlyDbError } from '@/lib/profiles';
import { toDateInputValue } from '@/lib/expenses';
import { useCurrency } from '@/lib/currency';
import { paramString, safeGoBack } from '@/lib/uiFeedback';
import type { Loan } from '@/types/expense';

function AccountChips({
  accounts,
  accountId,
  onSelect,
  colors,
}: {
  accounts: Account[];
  accountId: string | null;
  onSelect: (id: string) => void;
  colors: {
    text: string;
    textMuted: string;
    primary: string;
    card: string;
    border: string;
  };
}) {
  if (accounts.length === 0) {
    return (
      <Text style={[styles.hint, { color: colors.textMuted }]}>
        Add a wallet or bank account first so this loan can update balances.
      </Text>
    );
  }
  return (
    <View style={styles.chipRow}>
      {accounts.map((a) => (
        <Pressable
          key={a.id}
          onPress={() => onSelect(a.id)}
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
  );
}

export default function LoanFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const { formatMoney } = useCurrency();
  const params = useLocalSearchParams<{ id?: string | string[]; mode?: string | string[] }>();
  const loanId = paramString(params.id);
  const mode = paramString(params.mode);
  const paymentMode = mode === 'payment' && Boolean(loanId);
  const editMode = mode === 'edit' && Boolean(loanId);

  const [loan, setLoan] = useState<Loan | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [personName, setPersonName] = useState('');
  const [direction, setDirection] = useState<'lent' | 'borrowed'>('lent');
  const [amount, setAmount] = useState('');
  const [remaining, setRemaining] = useState('');
  const [pastLoan, setPastLoan] = useState(false);
  const [note, setNote] = useState('');
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [paidAt, setPaidAt] = useState(toDateInputValue(new Date()));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(paymentMode || editMode);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listAccounts()
      .then((list) => {
        setAccounts(list);
        if (list.length > 0) {
          setAccountId((prev) => prev ?? list[0].id);
        }
      })
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    if ((!paymentMode && !editMode) || !loanId) return;
    let active = true;
    getLoan(loanId)
      .then((found) => {
        if (!active) return;
        setLoan(found);
        if (!found) {
          setError('Loan not found.');
          return;
        }
        if (found.account_id) setAccountId(found.account_id);
        if (editMode) {
          setPersonName(found.person_name);
          setNote(found.note ?? '');
          setDueDate(found.due_date);
          setDirection(found.direction);
          setAmount(String(found.amount));
          setRemaining(String(found.remaining));
        }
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
  }, [paymentMode, editMode, loanId]);

  async function onSaveEdit() {
    if (!loan || !user) return;
    setError(null);
    if (!personName.trim()) {
      setError('Enter a person name.');
      return;
    }
    if (accounts.length === 0 || !accountId) {
      setError('Choose an account linked to this loan.');
      return;
    }
    setSaving(true);
    try {
      await updateLoan({
        id: loan.id,
        person_name: personName,
        note,
        due_date: dueDate,
        account_id: accountId,
      });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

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
    if (accounts.length === 0 || !accountId) {
      setError('Choose an account linked to this loan.');
      return;
    }
    let remainingAmt = amt;
    if (pastLoan) {
      const rem = remaining.trim() ? Number(remaining) : amt;
      if (Number.isNaN(rem) || rem < 0 || rem > amt) {
        setError('Remaining must be between 0 and the original amount.');
        return;
      }
      remainingAmt = rem;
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
        remaining: remainingAmt,
        note,
        due_date: dueDate,
        account_id: accountId,
        adjustBalance: !pastLoan,
      });
      safeGoBack();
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
    if (accounts.length === 0 || !accountId) {
      setError('Choose an account for this payment.');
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
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingView />;

  if (paymentMode) {
    if (!loan) {
      return (
        <>
          <Stack.Screen options={{ title: 'Loan payment' }} />
          <View style={[styles.flex, styles.content, { backgroundColor: colors.background }]}>
            <ErrorText message={error ?? 'Loan not found.'} />
            <PrimaryButton label="Go back" onPress={() => safeGoBack()} variant="ghost" />
          </View>
        </>
      );
    }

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

            <Label>Account</Label>
            <AccountChips
              accounts={accounts}
              accountId={accountId}
              onSelect={setAccountId}
              colors={colors}
            />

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

  if (editMode) {
    if (!loan) {
      return (
        <>
          <Stack.Screen options={{ title: 'Edit loan' }} />
          <View style={[styles.flex, styles.content, { backgroundColor: colors.background }]}>
            <ErrorText message={error ?? 'Loan not found.'} />
            <PrimaryButton label="Go back" onPress={() => safeGoBack()} variant="ghost" />
          </View>
        </>
      );
    }

    return (
      <>
        <Stack.Screen options={{ title: 'Edit loan' }} />
        <KeyboardAvoidingView
          style={[styles.flex, { backgroundColor: colors.background }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={[styles.remaining, { color: colors.textMuted }]}>
              {direction === 'lent' ? 'Lent' : 'Borrowed'} · {formatMoney(loan.amount)} original ·{' '}
              {formatMoney(loan.remaining)} left
            </Text>

            <Label>Person</Label>
            <Field value={personName} onChangeText={setPersonName} placeholder="Who lent/borrowed?" />

            <Label>Linked account</Label>
            <AccountChips
              accounts={accounts}
              accountId={accountId}
              onSelect={setAccountId}
              colors={colors}
            />

            <CalendarField
              value={dueDate}
              onChange={setDueDate}
              onClear={() => setDueDate(null)}
              label="Due date (optional)"
              clearable
              emptyLabel="No due date"
            />

            <Label>Note (optional)</Label>
            <Field value={note} onChangeText={setNote} placeholder="Details" />

            <ErrorText message={error} />
            <PrimaryButton label="Save changes" onPress={onSaveEdit} loading={saving} gradient />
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

          <Label>Original amount</Label>
          <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />

          <View style={[styles.toggleRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Past loan</Text>
              <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
                Already settled from my wallet — track remaining only, do not change balance.
              </Text>
            </View>
            <Switch
              value={pastLoan}
              onValueChange={(v) => {
                setPastLoan(v);
                if (v && amount && !remaining) setRemaining(amount);
              }}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#fff"
            />
          </View>

          {pastLoan ? (
            <>
              <Label>Still remaining</Label>
              <Field
                value={remaining}
                onChangeText={setRemaining}
                keyboardType="decimal-pad"
                placeholder={amount || '0'}
              />
            </>
          ) : null}

          <Label>Linked account</Label>
          <AccountChips
            accounts={accounts}
            accountId={accountId}
            onSelect={setAccountId}
            colors={colors}
          />

          <CalendarField
            value={dueDate}
            onChange={setDueDate}
            onClear={() => setDueDate(null)}
            label="Due date (optional)"
            clearable
            emptyLabel="No due date"
          />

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
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    marginTop: 4,
  },
  hint: { fontSize: 13, marginBottom: 14, lineHeight: 18 },
});
