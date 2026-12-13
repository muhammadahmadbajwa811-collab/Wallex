import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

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
import { useColorScheme } from '@/components/useColorScheme';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { listAccounts, roundMoney, transferBetweenAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { toDateInputValue } from '@/lib/expenses';
import { parseMoneyInput } from '@/lib/ledgerMath';
import { friendlyDbError } from '@/lib/profiles';
import { paramString, safeGoBack } from '@/lib/uiFeedback';

function TransferAccountPicker({
  label,
  accounts,
  value,
  onChange,
  formatMoney,
  colors,
}: {
  label: string;
  accounts: Account[];
  value: string | null;
  onChange: (id: string) => void;
  formatMoney: (n: number) => string;
  colors: {
    text: string;
    textMuted: string;
    primary: string;
    card: string;
    border: string;
  };
}) {
  return (
    <>
      <Label>{label}</Label>
      <View style={styles.chipRow}>
        {accounts.map((a) => {
          const selected = value === a.id;
          return (
            <Pressable
              key={a.id}
              onPress={() => onChange(a.id)}
              style={[
                styles.chip,
                {
                  backgroundColor: selected ? colors.primary : colors.card,
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}>
              <AccountIcon name={a.name} kind={a.kind} size={22} iconPath={a.icon_path} />
              <View>
                <Text
                  style={{
                    color: selected ? '#fff' : colors.text,
                    fontSize: 13,
                    fontWeight: '700',
                  }}>
                  {a.name}
                </Text>
                <Text
                  style={{
                    color: selected ? 'rgba(255,255,255,0.9)' : colors.textMuted,
                    fontSize: 11,
                    fontWeight: '600',
                    marginTop: 1,
                  }}>
                  {formatMoney(a.balance)}
                  {a.is_savings ? ' · Savings' : ''}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

export default function TransferFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const { formatMoney } = useCurrency();
  const params = useLocalSearchParams<{
    from?: string | string[];
    move?: string | string[];
  }>();
  const fromParam = paramString(params.from);
  const moveAll = paramString(params.move) === 'all';
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [fromId, setFromId] = useState<string | null>(fromParam ?? null);
  const [toId, setToId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [feeAmount, setFeeAmount] = useState('');
  const [taxAmount, setTaxAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(toDateInputValue(new Date()));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      listAccounts()
        .then((data) => {
          if (!active) return;
          setError(null);
          setAccounts(data);
        })
        .catch((err) => {
          if (active) {
            setAccounts([]);
            setError(friendlyDbError(err));
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }, [])
  );

  useEffect(() => {
    if (accounts.length === 0) return;
    setFromId((currentFrom) => {
      if (currentFrom && accounts.some((a) => a.id === currentFrom)) return currentFrom;
      if (fromParam && accounts.some((a) => a.id === fromParam)) return fromParam;
      return accounts.find((a) => a.kind === 'cash')?.id ?? accounts[0]?.id ?? null;
    });
  }, [accounts, fromParam]);

  useEffect(() => {
    if (accounts.length < 2) {
      setToId(null);
      return;
    }
    setToId((currentTo) => {
      if (currentTo && currentTo !== fromId && accounts.some((a) => a.id === currentTo)) {
        return currentTo;
      }
      return accounts.find((a) => a.id !== fromId)?.id ?? null;
    });
  }, [accounts, fromId]);

  useEffect(() => {
    if (!moveAll || !fromId) return;
    const source = accounts.find((a) => a.id === fromId);
    if (source && source.balance > 0) {
      setAmount((amt) => (amt.trim() ? amt : String(source.balance)));
    }
  }, [moveAll, fromId, accounts]);

  function pickAccount(which: 'from' | 'to', id: string) {
    const currentFrom = fromId;
    const currentTo = toId;
    if (which === 'from') {
      if (id === currentTo) setToId(currentFrom);
      const prev = accounts.find((a) => a.id === currentFrom);
      setFromId(id);
      const parsedAmt = parseMoneyInput(amount);
      if (moveAll && prev && parsedAmt != null && Math.abs(parsedAmt - Number(prev.balance)) < 0.001) {
        const next = accounts.find((a) => a.id === id);
        setAmount(next && next.balance > 0 ? String(next.balance) : '');
      }
      return;
    }
    if (id === currentFrom) setFromId(currentTo);
    setToId(id);
  }

  async function onSave() {
    if (savingRef.current) return;
    setError(null);
    const amt = parseMoneyInput(amount);
    const feeVal = feeAmount.trim() ? parseMoneyInput(feeAmount, { allowZero: true }) : 0;
    const taxVal = taxAmount.trim() ? parseMoneyInput(taxAmount, { allowZero: true }) : 0;
    if (!fromId) {
      setError('Select the source account.');
      return;
    }
    if (feeVal == null || taxVal == null) {
      setError('Enter a valid fee or tax, or leave them empty.');
      return;
    }
    const extra = roundMoney(feeVal + taxVal);
    if (!user) {
      setError('You must be logged in.');
      return;
    }
    if (date > toDateInputValue(new Date())) {
      setError('Date cannot be in the future.');
      return;
    }
    if (!toId) {
      setError('Select from and to accounts.');
      return;
    }
    if (fromId === toId) {
      setError('You cannot transfer from an account to the same account.');
      return;
    }
    if (amt == null) {
      setError('Enter a valid amount.');
      return;
    }

    const fromAcc = accounts.find((a) => a.id === fromId);
    const toAcc = accounts.find((a) => a.id === toId);
    if (fromAcc && roundMoney(amt + extra) > roundMoney(fromAcc.balance) + 0.001) {
      setError(`Insufficient balance. Available ${formatMoney(fromAcc.balance)}.`);
      return;
    }

    let transferNote = note.trim();
    if (!transferNote) {
      if (!fromAcc?.is_savings && toAcc?.is_savings) transferNote = 'Saved';
      else if (fromAcc?.is_savings && !toAcc?.is_savings) transferNote = 'Used savings';
    }

    savingRef.current = true;
    setSaving(true);
    try {
      await transferBetweenAccounts({
        userId: user.id,
        fromId,
        toId,
        amount: amt,
        fee_amount: extra,
        note: transferNote,
        date,
      });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (loading) return <LoadingView />;

  const fromAccount = accounts.find((a) => a.id === fromId);
  const previewAmt = parseMoneyInput(amount) ?? 0;
  const previewExtra = roundMoney(
    (parseMoneyInput(feeAmount, { allowZero: true }) ?? 0) +
      (parseMoneyInput(taxAmount, { allowZero: true }) ?? 0)
  );

  return (
    <>
      <Stack.Screen options={{ title: 'Transfer' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
        {accounts.length < 2 ? (
          <Text style={{ color: colors.textMuted, marginBottom: 16 }}>
            Add at least two accounts to transfer between them.
          </Text>
        ) : (
          <>
            <TransferAccountPicker
              label="From"
              accounts={accounts}
              value={fromId}
              onChange={(id) => pickAccount('from', id)}
              formatMoney={formatMoney}
              colors={colors}
            />
            <TransferAccountPicker
              label="To"
              accounts={accounts}
              value={toId}
              onChange={(id) => pickAccount('to', id)}
              formatMoney={formatMoney}
              colors={colors}
            />
          </>
        )}

        <Label>Amount</Label>
        <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />
        <Text
          style={{
            color: colors.textMuted,
            fontSize: 12,
            marginTop: -6,
            marginBottom: 12,
            lineHeight: 17,
          }}>
          What the destination account should receive.
        </Text>

        <Label>Bank fee (optional)</Label>
        <Field
          value={feeAmount}
          onChangeText={setFeeAmount}
          keyboardType="decimal-pad"
          placeholder="0"
        />
        <Label>Tax / WHT (optional)</Label>
        <Field
          value={taxAmount}
          onChangeText={setTaxAmount}
          keyboardType="decimal-pad"
          placeholder="0"
        />
        <Text
          style={{
            color: colors.textMuted,
            fontSize: 12,
            marginTop: -6,
            marginBottom: 12,
            lineHeight: 17,
          }}>
          Extra taken from the source. The other account still receives the amount above.
        </Text>

        {previewAmt > 0 ? (
          <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 12 }}>
            Source -{formatMoney(previewAmt + previewExtra)} · Destination +
            {formatMoney(previewAmt)}
          </Text>
        ) : null}
        {fromAccount ? (
          <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: -8, marginBottom: 12 }}>
            Available {formatMoney(fromAccount.balance)}
          </Text>
        ) : null}

        <CalendarField value={date} onChange={setDate} maxDate={toDateInputValue(new Date())} />

        <Label>Note (optional)</Label>
        <Field value={note} onChangeText={setNote} placeholder="Transfer note" />

        <ErrorText message={error} />
        <PrimaryButton
          label="Transfer"
          onPress={onSave}
          loading={saving}
          disabled={accounts.length < 2 || fromId === toId}
          gradient
        />
      </KeyboardScreen>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 40 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
