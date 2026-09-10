import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { CalendarField } from '@/components/CalendarField';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import {
  ButtonStack,
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { GuestLocked } from '@/components/GuestLocked';
import { listAccounts, preferredSpendAccountId } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import {
  addLoanPayment,
  canonicalPersonName,
  createLoan,
  getLoan,
  isLoanOverdue,
  listLoanPayments,
  listLoanPeople,
  loanInterestSummary,
  loanTotalDue,
  undoLatestLoanPayment,
  undoWriteOffLoan,
  updateLoan,
  voidLoan,
  writeOffLoan,
  type LoanPerson,
} from '@/lib/loans';
import { friendlyDbError } from '@/lib/profiles';
import { toDateInputValue } from '@/lib/expenses';
import { useCurrency } from '@/lib/currency';
import { confirmAction, paramString, safeGoBack, showMessage } from '@/lib/uiFeedback';
import type { Loan, LoanInterestPeriod, LoanPayment } from '@/types/expense';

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

function PersonNameField({
  value,
  onChange,
  people,
  colors,
}: {
  value: string;
  onChange: (name: string) => void;
  people: LoanPerson[];
  colors: {
    text: string;
    textMuted: string;
    primary: string;
    card: string;
    border: string;
  };
}) {
  const [focused, setFocused] = useState(false);
  const needle = value.trim().toLowerCase();
  const suggestions = people
    .filter((p) => {
      if (!needle) return true;
      if (p.name.toLowerCase() === needle) return false;
      return p.name.toLowerCase().includes(needle);
    })
    .slice(0, 8);
  const exact = people.find((p) => p.name.toLowerCase() === needle);
  const similar =
    needle.length >= 2
      ? people.filter(
          (p) =>
            p.name.toLowerCase() !== needle &&
            (p.name.toLowerCase().startsWith(needle) || needle.startsWith(p.name.toLowerCase()))
        ).slice(0, 3)
      : [];
  const showList = focused && (suggestions.length > 0 || similar.length > 0);

  return (
    <>
      <Label>Person</Label>
      <Field
        value={value}
        onChangeText={onChange}
        placeholder="Who lent/borrowed?"
        autoCapitalize="words"
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 180)}
      />
      {exact && exact.openCount > 0 ? (
        <Text style={[styles.hint, { color: colors.textMuted }]}>
          {exact.openCount} other open loan{exact.openCount === 1 ? '' : 's'} with {exact.name}.
        </Text>
      ) : null}
      {showList ? (
        <View style={styles.chipRow}>
          {(needle ? suggestions : people.slice(0, 8)).map((p) => (
            <Pressable
              key={p.name}
              onPressIn={() => {
                onChange(p.name);
                setFocused(false);
              }}
              style={[styles.personChip, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>{p.name}</Text>
              {p.openCount > 0 ? (
                <Text style={{ color: colors.textMuted, fontSize: 11 }}>{p.openCount} open</Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      {focused && similar.length > 0 && !exact ? (
        <Text style={[styles.hint, { color: colors.textMuted }]}>
          Similar: {similar.map((p) => p.name).join(', ')}
        </Text>
      ) : null}
    </>
  );
}

function PaymentHistoryRow({
  payment,
  accountName,
  formatMoney,
  colors,
}: {
  payment: LoanPayment;
  accountName?: string;
  formatMoney: (n: number) => string;
  colors: { text: string; textMuted: string; success: string; danger: string };
}) {
  const interestPart = payment.interest_amount ?? 0;
  const principalPart = payment.principal_amount ?? payment.amount - interestPart;
  return (
    <View style={[styles.payRow, { borderColor: colors.textMuted + '44', backgroundColor: colors.text + '06' }]}>
      <View style={styles.payRowTop}>
        <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>{formatMoney(payment.amount)}</Text>
        <Text style={{ color: colors.textMuted, fontSize: 12 }}>{payment.paid_at}</Text>
      </View>
      <View style={styles.paySplitRow}>
        {interestPart > 0 ? (
          <Text style={[styles.paySplitChip, { color: colors.success }]}>
            Interest {formatMoney(interestPart)}
          </Text>
        ) : null}
        {principalPart > 0 ? (
          <Text style={[styles.paySplitChip, { color: colors.text }]}>
            Principal {formatMoney(principalPart)}
          </Text>
        ) : null}
      </View>
      <Text style={{ color: colors.textMuted, fontSize: 12 }}>
        {accountName ? accountName : 'Account'}
        {payment.note ? ` · ${payment.note}` : ''}
      </Text>
    </View>
  );
}

function InterestFields({
  enabled,
  onToggle,
  rate,
  onRateChange,
  period,
  onPeriodChange,
  grace,
  onGraceChange,
  cap,
  onCapChange,
  frozen,
  onFrozenChange,
  showFreeze,
  dueDate,
  colors,
}: {
  enabled: boolean;
  onToggle: (v: boolean) => void;
  rate: string;
  onRateChange: (v: string) => void;
  period: LoanInterestPeriod;
  onPeriodChange: (v: LoanInterestPeriod) => void;
  grace: string;
  onGraceChange: (v: string) => void;
  cap: string;
  onCapChange: (v: string) => void;
  frozen?: boolean;
  onFrozenChange?: (v: boolean) => void;
  showFreeze?: boolean;
  dueDate: string | null;
  colors: {
    text: string;
    textMuted: string;
    primary: string;
    card: string;
    border: string;
    danger: string;
  };
}) {
  return (
    <>
      <View style={[styles.toggleRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>Interest after due date</Text>
          <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
            Optional. Increases what is owed — wallet changes only when payment is recorded.
          </Text>
        </View>
        <Switch
          value={enabled}
          onValueChange={onToggle}
          trackColor={{ false: colors.border, true: colors.primary }}
          thumbColor="#fff"
        />
      </View>
      {enabled ? (
        <>
          {!dueDate ? (
            <Text style={[styles.hint, { color: colors.danger }]}>
              Set a due date above to use interest.
            </Text>
          ) : null}
          <Label>Interest rate (%)</Label>
          <Field value={rate} onChangeText={onRateChange} keyboardType="decimal-pad" placeholder="2" />
          <Label>Rate period</Label>
          <View style={styles.dirRow}>
            {(['monthly', 'yearly'] as const).map((p) => {
              const active = period === p;
              return (
                <Pressable
                  key={p}
                  onPress={() => onPeriodChange(p)}
                  style={[
                    styles.dirChip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '700' }}>
                    {p === 'monthly' ? 'Per month' : 'Per year'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Label>Grace days after due date</Label>
          <Field value={grace} onChangeText={onGraceChange} keyboardType="number-pad" placeholder="0" />
          <Label>Interest cap (% of original, optional)</Label>
          <Field
            value={cap}
            onChangeText={onCapChange}
            keyboardType="decimal-pad"
            placeholder="e.g. 20 for max 20% interest"
          />
          <Text style={[styles.hint, { color: colors.textMuted }]}>
            Lifetime interest (paid + unpaid) will not exceed this percent of the original amount.
          </Text>
          {showFreeze ? (
            <View style={[styles.toggleRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>Freeze interest</Text>
                <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
                  Stop charging new interest from today. Unpaid interest stays until paid or written off.
                </Text>
              </View>
              <Switch
                value={Boolean(frozen)}
                onValueChange={(v) => onFrozenChange?.(v)}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor="#fff"
              />
            </View>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function BudgetToggle({
  value,
  onChange,
  moneyOut,
  colors,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  moneyOut: boolean;
  colors: {
    text: string;
    textMuted: string;
    primary: string;
    card: string;
    border: string;
  };
}) {
  return (
    <View style={[styles.toggleRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontWeight: '700' }}>
          {moneyOut ? 'Count in monthly budget' : "Count as this month's income"}
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
          {moneyOut
            ? 'Include this in Home and Stats spending. Off by default — loans are not everyday spend.'
            : 'Include this in this month’s income on Home and Stats. Off by default.'}
        </Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.primary }}
        thumbColor="#fff"
      />
    </View>
  );
}

export default function LoanFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user, isGuest } = useAuth();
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
  const [feeAmount, setFeeAmount] = useState('');
  const [taxAmount, setTaxAmount] = useState('');
  const [remaining, setRemaining] = useState('');
  const [pastLoan, setPastLoan] = useState(false);
  const [countInBudget, setCountInBudget] = useState(false);
  const [note, setNote] = useState('');
  const [loanDate, setLoanDate] = useState(toDateInputValue(new Date()));
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [interestEnabled, setInterestEnabled] = useState(false);
  const [interestRate, setInterestRate] = useState('');
  const [interestPeriod, setInterestPeriod] = useState<LoanInterestPeriod>('monthly');
  const [graceDays, setGraceDays] = useState('0');
  const [interestCapPct, setInterestCapPct] = useState('');
  const [interestFrozen, setInterestFrozen] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [paidAt, setPaidAt] = useState(toDateInputValue(new Date()));
  const [archivedHint, setArchivedHint] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(paymentMode || editMode);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [people, setPeople] = useState<LoanPerson[]>([]);
  const formHydrated = useRef(false);
  const lastAutoTotal = useRef<number | null>(null);
  const busyRef = useRef(false);
  const peopleForField = useMemo(() => {
    if (!loan || loan.status === 'paid') return people;
    const key = loan.person_name.trim().toLowerCase();
    return people.map((p) =>
      p.name.toLowerCase() === key ? { ...p, openCount: Math.max(0, p.openCount - 1) } : p
    );
  }, [people, loan]);

  useEffect(() => {
    listAccounts()
      .then((list) => {
        setAccounts(list);
        if (list.length > 0) {
          setAccountId((prev) => prev ?? preferredSpendAccountId(list));
        }
      })
      .catch(() => setAccounts([]));
    listLoanPeople()
      .then(setPeople)
      .catch(() => setPeople([]));
  }, []);

  useFocusEffect(
    useCallback(() => {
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
          if (paymentMode) {
            const total = loanTotalDue(found);
            setAmount((prev) => {
              const prevTotal = lastAutoTotal.current;
              if (!prev || (prevTotal != null && prev === String(prevTotal))) {
                return String(total);
              }
              return prev;
            });
            lastAutoTotal.current = total;
          }
          if (editMode && !formHydrated.current) {
            formHydrated.current = true;
            setPersonName(found.person_name);
            setNote(found.note ?? '');
            setDueDate(found.due_date);
            setDirection(found.direction);
            setAmount(String(found.amount));
            setRemaining(String(found.remaining));
            const hasRate = Boolean(found.interest_rate && found.interest_rate > 0);
            setInterestEnabled(hasRate);
            setInterestRate(hasRate ? String(found.interest_rate) : '');
            setInterestPeriod(found.interest_period ?? 'monthly');
            setGraceDays(String(found.interest_grace_days ?? 0));
            setInterestCapPct(found.interest_cap_pct ? String(found.interest_cap_pct) : '');
            setInterestFrozen(Boolean(found.interest_frozen));
          }
        })
        .catch((err) => {
          if (active) setError(friendlyDbError(err));
        })
        .finally(() => {
          // Always clear — cancelled focus can otherwise leave a blank LoadingView.
          setLoading(false);
        });
      return () => {
        active = false;
      };
    }, [paymentMode, editMode, loanId])
  );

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

  function interestPayload() {
    if (!interestEnabled) {
      return {
        interest_rate: null,
        interest_period: null,
        interest_grace_days: 0,
        interest_cap_pct: null,
        interest_frozen: false,
      };
    }
    const rate = Number(interestRate);
    if (!interestRate.trim() || Number.isNaN(rate) || rate <= 0) {
      throw new Error('Enter a valid interest rate.');
    }
    if (!dueDate) {
      throw new Error('Set a due date to charge interest after it passes.');
    }
    const capRaw = interestCapPct.trim();
    const cap = capRaw ? Number(capRaw) : null;
    if (capRaw && (Number.isNaN(cap) || cap! <= 0)) {
      throw new Error('Enter a valid interest cap percent.');
    }
    return {
      interest_rate: rate,
      interest_period: interestPeriod,
      interest_grace_days: Number(graceDays.trim() || '0'),
      interest_cap_pct: cap,
      interest_frozen: editMode ? interestFrozen : false,
    };
  }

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
    let interest;
    try {
      interest = interestPayload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid interest settings.');
      return;
    }
    setBusyKey('save');
    try {
      const accountChanged = Boolean(loan.account_id && accountId && loan.account_id !== accountId);
      let moveWallet = false;
      if (accountChanged) {
        const fromName = accounts.find((a) => a.id === loan.account_id)?.name ?? 'the previous account';
        const toName = accounts.find((a) => a.id === accountId)?.name ?? 'the new account';
        moveWallet = await confirmAction(
          'Move this loan’s money?',
          `Move the original loan amount from ${fromName} to ${toName}? Wallet balances will update. Payments already made stay on the accounts they used.`,
          { confirmLabel: 'Move money', cancelLabel: 'Only change the link' }
        );
      }
      await updateLoan({
        id: loan.id,
        person_name: canonicalPersonName(personName, people),
        note,
        due_date: dueDate,
        account_id: accountId,
        moveWallet,
        ...interest,
      });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function onWriteOff() {
    if (!loan) return;
    const ok = await confirmAction(
      'Write off remaining?',
      'This marks the leftover principal and any unpaid interest as forgiven. Your wallet will not change.',
      { confirmLabel: 'Write off' }
    );
    if (!ok) return;
    setBusyKey('writeoff');
    setError(null);
    try {
      await writeOffLoan(loan.id);
      showMessage('Written off', 'Remaining was cleared. Wallet was not changed.');
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function onUndoWriteOff() {
    if (!loan) return;
    const ok = await confirmAction(
      'Undo write-off?',
      'This restores the forgiven principal and unpaid interest. Your wallet will not change.',
      { confirmLabel: 'Undo write-off' }
    );
    if (!ok) return;
    setBusyKey('undoWrite');
    setError(null);
    try {
      await undoWriteOffLoan(loan.id);
      showMessage('Restored', 'This loan is open again.');
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusyKey(null);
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
    if (loanDate > toDateInputValue(new Date())) {
      setError('Loan date cannot be in the future.');
      return;
    }
    let interest;
    try {
      interest = interestPayload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid interest settings.');
      return;
    }

    setBusyKey('create');
    try {
      await createLoan({
        userId: user.id,
        person_name: canonicalPersonName(personName, people),
        direction,
        amount: amt,
        remaining: remainingAmt,
        note,
        originated_at: loanDate,
        due_date: dueDate,
        account_id: accountId,
        adjustBalance: !pastLoan,
        fee_amount: pastLoan ? 0 : Number(feeAmount || '0') + Number(taxAmount || '0'),
        count_in_budget: !pastLoan && countInBudget,
        ...interest,
      });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function onSavePayment() {
    if (!loan || !user || busyRef.current) return;
    setError(null);
    const amt = Number(amount);
    const fee = Number(feeAmount || '0') + Number(taxAmount || '0');
    if (!amount.trim() || Number.isNaN(amt) || amt <= 0) {
      setError('Enter a valid payment amount.');
      return;
    }
    if (feeAmount.trim() && (Number.isNaN(fee) || fee < 0)) {
      setError('Enter a valid bank fee, or leave it empty.');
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

    busyRef.current = true;
    setBusyKey('pay');
    try {
      await addLoanPayment({
        userId: user.id,
        loan,
        amount: amt,
        fee_amount: fee,
        account_id: accountId,
        note,
        paid_at: paidAt,
        count_in_budget: countInBudget,
      });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  }

  async function onUndoLatestPayment() {
    if (!loan || !user || busyRef.current) return;
    const ok = await confirmAction(
      'Undo latest payment?',
      'This reverses the most recent payment and updates wallet balance back.',
      { confirmLabel: 'Undo payment' }
    );
    if (!ok) return;
    busyRef.current = true;
    setBusyKey('undoPay');
    setError(null);
    try {
      await undoLatestLoanPayment({ userId: user.id, loanId: loan.id });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  }

  async function onVoidLoan() {
    if (!loan || !user) return;
    const ok = await confirmAction(
      'Void this loan?',
      'This removes the loan and reverses its original wallet movement. Only allowed when no payments exist.',
      { confirmLabel: 'Void loan' }
    );
    if (!ok) return;
    setBusyKey('void');
    setError(null);
    try {
      await voidLoan({ userId: user.id, loanId: loan.id });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusyKey(null);
    }
  }

  if (isGuest) {
    return (
      <GuestLocked
        title="Loans need an account"
        body="Track money you lent or borrowed after you create an account."
      />
    );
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
    const interestDue = loan.accrued_interest ?? 0;
    const totalDue = loanTotalDue(loan);
    return (
      <>
        <Stack.Screen options={{ title: receive ? `Received — ${loan.person_name}` : `Repay — ${loan.person_name}` }} />
        <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
            <Text style={[styles.remaining, { color: colors.textMuted }]}>
              Principal: {formatMoney(loan.remaining)}
              {interestDue > 0 ? ` · Interest: ${formatMoney(interestDue)}` : ''}
            </Text>
            <Text style={[styles.remaining, { color: colors.text, fontWeight: '800', marginTop: -8 }]}>
              Total due: {formatMoney(totalDue)}
            </Text>

            <Label>{receive ? 'Amount received' : 'Amount you are paying'}</Label>
            <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />
            <PrimaryButton
              label={receive ? 'Use full total due' : 'Pay full total due'}
              onPress={() => setAmount(String(totalDue))}
              variant="ghost"
            />
            <Label>Bank fee (optional)</Label>
            <Field value={feeAmount} onChangeText={setFeeAmount} keyboardType="decimal-pad" placeholder="0" />
            <Label>Tax / WHT (optional)</Label>
            <Field value={taxAmount} onChangeText={setTaxAmount} keyboardType="decimal-pad" placeholder="0" />
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              {receive
                ? 'If the bank kept a cut or tax before the money reached you, enter it here. The loan still counts the full amount above.'
                : 'Extra charged by your bank or wallet. The other person still gets the amount above.'}
            </Text>
            {Number(amount) > 0 ? (
              <Text style={[styles.hint, { color: colors.text, fontWeight: '700' }]}>
                {receive
                  ? `Arrives in wallet: ${formatMoney(
                      Math.max(0, Number(amount) - Number(feeAmount || '0') - Number(taxAmount || '0'))
                    )}`
                  : `Leaves wallet: ${formatMoney(
                      Number(amount) + Number(feeAmount || '0') + Number(taxAmount || '0')
                    )}`}
              </Text>
            ) : null}

            <BudgetToggle
              value={countInBudget}
              onChange={setCountInBudget}
              moneyOut={!receive}
              colors={colors}
            />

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

            {payments.length > 0 ? (
              <>
                <Label>Previous payments</Label>
                {payments.map((p) => {
                  const accountName = accounts.find((a) => a.id === p.account_id)?.name;
                  return (
                    <PaymentHistoryRow
                      key={p.id}
                      payment={p}
                      accountName={accountName}
                      formatMoney={formatMoney}
                      colors={colors}
                    />
                  );
                })}
              </>
            ) : null}

            <ErrorText message={error} />
            <ButtonStack>
            <PrimaryButton
              label={receive ? 'Record received' : 'Record repayment'}
              onPress={onSavePayment}
              loading={busyKey === 'pay'}
              disabled={Boolean(busyKey) && busyKey !== 'pay'}
              gradient
            />
            </ButtonStack>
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

    if (loan.status === 'paid') {
      const summary = loanInterestSummary(loan);
      const interestPaidTotal = loan.interest_paid_total ?? 0;
      return (
        <>
          <Stack.Screen options={{ title: loan.written_off ? 'Written off' : 'Settled loan' }} />
          <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
            <Text style={[styles.remaining, { color: colors.text }]}>
              {loan.written_off ? 'Written off' : 'Settled'} · {loan.direction === 'lent' ? 'Lent to' : 'Borrowed from'}{' '}
              {loan.person_name}
            </Text>
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              Original {formatMoney(loan.amount)}
              {interestPaidTotal > 0
                ? ` · ${formatMoney(interestPaidTotal)} interest ${
                    loan.direction === 'lent' ? 'received' : 'paid'
                  }`
                : ''}
            </Text>
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              Started {loan.originated_at}
              {loan.due_date ? ` · due ${loan.due_date}` : ''}
            </Text>
            {loan.note ? (
              <Text style={[styles.hint, { color: colors.text }]}>{loan.note}</Text>
            ) : null}
            {summary.cap != null ? (
              <Text style={[styles.hint, { color: colors.textMuted }]}>
                Interest cap was {formatMoney(summary.cap)}
                {summary.atCap ? ' (reached)' : ''}.
              </Text>
            ) : null}

            {payments.length > 0 ? (
              <>
                <Label>Payment history</Label>
                {payments.map((p) => {
                  const accountName = accounts.find((a) => a.id === p.account_id)?.name;
                  return (
                    <PaymentHistoryRow
                      key={p.id}
                      payment={p}
                      accountName={accountName}
                      formatMoney={formatMoney}
                      colors={colors}
                    />
                  );
                })}
              </>
            ) : (
              <Text style={[styles.hint, { color: colors.textMuted }]}>No payments were recorded.</Text>
            )}

            <ErrorText message={error} />
            <ButtonStack>
            {loan.written_off ? (
              <PrimaryButton
                label="Undo write-off"
                onPress={onUndoWriteOff}
                loading={busyKey === 'undoWrite'}
                disabled={Boolean(busyKey) && busyKey !== 'undoWrite'}
                variant="ghost"
              />
            ) : payments.length > 0 ? (
              <PrimaryButton
                label="Undo latest payment"
                onPress={onUndoLatestPayment}
                loading={busyKey === 'undoPay'}
                disabled={Boolean(busyKey) && busyKey !== 'undoPay'}
                variant="ghost"
              />
            ) : null}
            <PrimaryButton label="Done" onPress={() => safeGoBack()} gradient />
            </ButtonStack>
          </KeyboardScreen>
        </>
      );
    }

    return (
      <>
        <Stack.Screen options={{ title: 'Edit loan' }} />
        <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
            <Text style={[styles.remaining, { color: colors.textMuted }]}>
              {direction === 'lent' ? 'Lent' : 'Borrowed'} · {formatMoney(loan.amount)} original ·{' '}
              {formatMoney(loan.remaining)} principal
              {(loan.accrued_interest ?? 0) > 0
                ? ` · ${formatMoney(loan.accrued_interest ?? 0)} interest`
                : ''}
            </Text>
            {(loan.accrued_interest ?? 0) > 0 ? (
              <Text style={[styles.hint, { color: colors.text, fontWeight: '700' }]}>
                Total due: {formatMoney(loanTotalDue(loan))}
              </Text>
            ) : null}
            {(() => {
              const summary = loanInterestSummary(loan);
              if (!(loan.interest_rate && loan.interest_rate > 0) && summary.paid <= 0) return null;
              return (
                <>
                  {summary.frozen ? (
                    <Text style={[styles.hint, { color: colors.textMuted, fontWeight: '700' }]}>
                      Interest frozen — no new charges accrue.
                    </Text>
                  ) : null}
                  {summary.atCap ? (
                    <Text style={[styles.hint, { color: colors.textMuted, fontWeight: '700' }]}>
                      Interest cap reached
                      {summary.cap != null ? ` (${formatMoney(summary.cap)} max)` : ''}.
                    </Text>
                  ) : summary.cap != null ? (
                    <Text style={[styles.hint, { color: colors.textMuted }]}>
                      Interest cap: {formatMoney(summary.paid + summary.accrued)} of {formatMoney(summary.cap)} used.
                    </Text>
                  ) : null}
                  {summary.paid > 0 ? (
                    <Text style={[styles.hint, { color: colors.textMuted }]}>
                      Interest paid so far: {formatMoney(summary.paid)}
                    </Text>
                  ) : null}
                </>
              );
            })()}
            {isLoanOverdue(loan) ? (
              <Text style={[styles.hint, { color: colors.danger, fontWeight: '800' }]}>
                Overdue — due {loan.due_date}
              </Text>
            ) : loan.due_date ? (
              <Text style={[styles.hint, { color: colors.textMuted }]}>Due {loan.due_date}</Text>
            ) : null}

            <PersonNameField value={personName} onChange={setPersonName} people={peopleForField} colors={colors} />

            <Label>Linked account</Label>
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              This is the wallet the original loan money used. If you change it, we’ll ask whether to move that money. Payments can still use any account.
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

            <InterestFields
              enabled={interestEnabled}
              onToggle={setInterestEnabled}
              rate={interestRate}
              onRateChange={setInterestRate}
              period={interestPeriod}
              onPeriodChange={setInterestPeriod}
              grace={graceDays}
              onGraceChange={setGraceDays}
              cap={interestCapPct}
              onCapChange={setInterestCapPct}
              frozen={interestFrozen}
              onFrozenChange={setInterestFrozen}
              showFreeze={loan.status === 'open' || loan.status === 'partial'}
              dueDate={dueDate}
              colors={colors}
            />

            <Label>Note (optional)</Label>
            <Field value={note} onChangeText={setNote} placeholder="Details" />

            {payments.length > 0 ? (
              <>
                <Label>Payment history</Label>
                {payments.map((p) => {
                  const accountName = accounts.find((a) => a.id === p.account_id)?.name;
                  return (
                    <PaymentHistoryRow
                      key={p.id}
                      payment={p}
                      accountName={accountName}
                      formatMoney={formatMoney}
                      colors={colors}
                    />
                  );
                })}
              </>
            ) : null}

            <ErrorText message={error} />
            <ButtonStack>
            <PrimaryButton
              label="Save changes"
              onPress={onSaveEdit}
              loading={busyKey === 'save'}
              disabled={Boolean(busyKey) && busyKey !== 'save'}
              gradient
            />
            {loanTotalDue(loan) > 0 ? (
              <PrimaryButton
                label="Write off remaining"
                onPress={onWriteOff}
                loading={busyKey === 'writeoff'}
                disabled={Boolean(busyKey) && busyKey !== 'writeoff'}
                variant="ghost"
              />
            ) : null}
            {payments.length > 0 ? (
              <PrimaryButton
                label="Undo latest payment"
                onPress={onUndoLatestPayment}
                loading={busyKey === 'undoPay'}
                disabled={Boolean(busyKey) && busyKey !== 'undoPay'}
                variant="ghost"
              />
            ) : null}
            {payments.length === 0 ? (
              <PrimaryButton
                label="Void this loan"
                onPress={onVoidLoan}
                loading={busyKey === 'void'}
                disabled={Boolean(busyKey) && busyKey !== 'void'}
                variant="danger"
              />
            ) : null}
            </ButtonStack>
        </KeyboardScreen>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Add loan' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
          <PersonNameField value={personName} onChange={setPersonName} people={peopleForField} colors={colors} />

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

          {pastLoan ? null : (
            <>
              <Label>Bank fee (optional)</Label>
              <Field value={feeAmount} onChangeText={setFeeAmount} keyboardType="decimal-pad" placeholder="0" />
              <Label>Tax / WHT (optional)</Label>
              <Field value={taxAmount} onChangeText={setTaxAmount} keyboardType="decimal-pad" placeholder="0" />
              <Text style={[styles.hint, { color: colors.textMuted }]}>
                {direction === 'lent'
                  ? 'Extra taken when you sent the money. The loan amount above is still what they owe you.'
                  : 'If the bank kept a cut when the borrowed money arrived, enter it here.'}
              </Text>
              {Number(amount) > 0 && (Number(feeAmount || '0') > 0 || Number(taxAmount || '0') > 0) ? (
                <Text style={[styles.hint, { color: colors.text, fontWeight: '700' }]}>
                  {direction === 'lent'
                    ? `Leaves wallet: ${formatMoney(
                        Number(amount) + Number(feeAmount || '0') + Number(taxAmount || '0')
                      )}`
                    : `Arrives in wallet: ${formatMoney(
                        Math.max(0, Number(amount) - Number(feeAmount || '0') - Number(taxAmount || '0'))
                      )}`}
                </Text>
              ) : null}
            </>
          )}

          {!pastLoan ? (
            <BudgetToggle
              value={countInBudget}
              onChange={setCountInBudget}
              moneyOut={direction === 'lent'}
              colors={colors}
            />
          ) : null}

          <Label>Linked account</Label>
          <AccountChips
            accounts={accounts}
            accountId={accountId}
            onSelect={setAccountId}
            colors={colors}
          />

          <CalendarField
            value={loanDate}
            onChange={setLoanDate}
            label="Loan date"
            maxDate={toDateInputValue(new Date())}
          />

          <CalendarField
            value={dueDate}
            onChange={setDueDate}
            onClear={() => setDueDate(null)}
            label="Due date (optional)"
            clearable
            emptyLabel="No due date"
          />

          <InterestFields
            enabled={interestEnabled}
            onToggle={setInterestEnabled}
            rate={interestRate}
            onRateChange={setInterestRate}
            period={interestPeriod}
            onPeriodChange={setInterestPeriod}
            grace={graceDays}
            onGraceChange={setGraceDays}
            cap={interestCapPct}
            onCapChange={setInterestCapPct}
            dueDate={dueDate}
            colors={colors}
          />

          <Label>Note (optional)</Label>
          <Field value={note} onChangeText={setNote} placeholder="Details" />

          <ErrorText message={error} />
          <PrimaryButton
            label="Create loan"
            onPress={onSaveCreate}
            loading={busyKey === 'create'}
            disabled={Boolean(busyKey) && busyKey !== 'create'}
            gradient
          />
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
  personChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
  payRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  paySplitRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  paySplitChip: {
    fontSize: 12,
    fontWeight: '700',
  },
});
