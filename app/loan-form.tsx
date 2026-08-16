import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { CalendarField } from '@/components/CalendarField';
import { KeyboardScreen } from '@/components/KeyboardScreen';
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
import { listAccounts, preferredSpendAccountId } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import {
  addLoanPayment,
  createLoan,
  getLoan,
  isLoanOverdue,
  listLoanPayments,
  updateLoan,
  writeOffLoan,
} from '@/lib/loans';
import { friendlyDbError } from '@/lib/profiles';
import { toDateInputValue } from '@/lib/expenses';
import { useCurrency } from '@/lib/currency';
import { confirmAction, paramString, safeGoBack, showMessage } from '@/lib/uiFeedback';
import type { Loan, LoanPayment } from '@/types/expense';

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
          <AccountIcon name={a.name} kind={a.kind} size={22} iconPath={a.icon_path} />
          <Text style={{ color: accountId === a.id ? '#fff' : colors.text, fontSize: 13 }}>
            {a.name}
            {a.is_savings ? ' · Savings' : ''}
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
  const [payments, setPayments] = useState<LoanPayment[]>([]);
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
  const [archivedHint, setArchivedHint] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(paymentMode || editMode);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listAccounts()
      .then((list) => {
        setAccounts(list);
        if (list.length > 0) {
          setAccountId((prev) => prev ?? preferredSpendAccountId(list));
        }
      })
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    if ((!paymentMode && !editMode) || !loanId) return;
    let active = true;
    Promise.all([getLoan(loanId), listLoanPayments(loanId).catch(() => [])])
      .then(([found, rows]) => {
        if (!active) return;
        setLoan(found);
        setPayments(rows);
        if (!found) {
          setError('Loan not found.');
          return;
        }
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

  useEffect(() => {
    if (!loan || accounts.length === 0) return;
    const live = accounts.some((a) => a.id === loan.account_id);
    if (loan.account_id && live) {
      setAccountId(loan.account_id);
      setArchivedHint(false);
      return;
    }
    setArchivedHint(Boolean(loan.account_id) && !live);
    setAccountId((prev) => {
      if (prev && accounts.some((a) => a.id === prev)) return prev;
      return preferredSpendAccountId(accounts);
    });
  }, [loan, accounts]);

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

  async function onWriteOff() {
    if (!loan) return;
    const ok = await confirmAction(
      'Write off remaining?',
      'This marks the leftover as forgiven. Your wallet will not change.',
      { confirmLabel: 'Write off' }
    );
    if (!ok) return;
    setSaving(true);
    setError(null);
    try {
      await writeOffLoan(loan.id);
      showMessage('Written off', 'Remaining was cleared. Wallet was not changed.');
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
    if (paidAt > toDateInputValue(new Date())) {
      setError('Payment date cannot be in the future.');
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

    const receive = loan.direction === 'lent';
    return (
      <>
        <Stack.Screen options={{ title: receive ? `Received — ${loan.person_name}` : `Repay — ${loan.person_name}` }} />
        <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
            <Text style={[styles.remaining, { color: colors.textMuted }]}>
              Remaining: {formatMoney(loan.remaining)}
            </Text>

            <Label>{receive ? 'Amount received' : 'Amount you are paying'}</Label>
            <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />

            <Label>{receive ? 'Into my account' : 'From my account'}</Label>
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              {receive
                ? 'They can pay you back to any of your accounts.'
                : 'You can repay from any of your accounts.'}
            </Text>
            {archivedHint ? (
              <Text style={[styles.hint, { color: colors.danger }]}>
                The original account is archived. Pick a live account.
              </Text>
            ) : null}
            <AccountChips
              accounts={accounts}
              accountId={accountId}
              onSelect={setAccountId}
              colors={colors}
            />

            <CalendarField
              value={paidAt}
              onChange={setPaidAt}
              label="Payment date"
              maxDate={toDateInputValue(new Date())}
            />

            <Label>Note (optional)</Label>
            <Field value={note} onChangeText={setNote} placeholder="Payment note" />

            <ErrorText message={error} />
            <PrimaryButton
              label={receive ? 'Record received' : 'Record repayment'}
              onPress={onSavePayment}
              loading={saving}
              gradient
            />
        </KeyboardScreen>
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
        <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
            <Text style={[styles.remaining, { color: colors.textMuted }]}>
              {direction === 'lent' ? 'Lent' : 'Borrowed'} · {formatMoney(loan.amount)} original ·{' '}
              {formatMoney(loan.remaining)} left
            </Text>
            {isLoanOverdue(loan) ? (
              <Text style={[styles.hint, { color: colors.danger, fontWeight: '800' }]}>
                Overdue — due {loan.due_date}
              </Text>
            ) : loan.due_date ? (
              <Text style={[styles.hint, { color: colors.textMuted }]}>Due {loan.due_date}</Text>
            ) : null}

            <Label>Person</Label>
            <Field value={personName} onChangeText={setPersonName} placeholder="Who lent/borrowed?" />

            <Label>Default linked account</Label>
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              Changing this does not move money. Payments can use any of your accounts.
            </Text>
            {archivedHint ? (
              <Text style={[styles.hint, { color: colors.danger }]}>
                The original account is archived. Pick a live account.
              </Text>
            ) : null}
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

            {payments.length > 0 ? (
              <>
                <Label>Payment history</Label>
                {payments.map((p) => {
                  const accountName = accounts.find((a) => a.id === p.account_id)?.name;
                  return (
                    <View
                      key={p.id}
                      style={[styles.payRow, { borderColor: colors.border, backgroundColor: colors.card }]}>
                      <Text style={{ color: colors.text, fontWeight: '700' }}>{formatMoney(p.amount)}</Text>
                      <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                        {p.paid_at}
                        {accountName ? ` · ${accountName}` : ''}
                        {p.note ? ` · ${p.note}` : ''}
                      </Text>
                    </View>
                  );
                })}
              </>
            ) : null}

            <ErrorText message={error} />
            <PrimaryButton label="Save changes" onPress={onSaveEdit} loading={saving} gradient />
            {loan.remaining > 0 ? (
              <PrimaryButton
                label="Write off remaining"
                onPress={onWriteOff}
                loading={saving}
                variant="ghost"
              />
            ) : null}
        </KeyboardScreen>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Add loan' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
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
      </KeyboardScreen>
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
  hint: { fontSize: 13, marginBottom: 10, lineHeight: 18 },
  payRow: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    gap: 4,
  },
});
