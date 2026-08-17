import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { CalendarField } from '@/components/CalendarField';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import {
  ErrorText,
  Field,
  Label,
  PrimaryButton,
} from '@/components/ui';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts, roundMoney, transferBetweenAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { recordBankCharge, toDateInputValue } from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { paramString, safeGoBack } from '@/lib/uiFeedback';

type TransferKind = 'transfer' | 'atm' | 'fee';

export default function TransferFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const { formatMoney } = useCurrency();
  const params = useLocalSearchParams<{
    from?: string | string[];
    move?: string | string[];
    mode?: string | string[];
  }>();
  const fromParam = paramString(params.from);
  const moveAll = paramString(params.move) === 'all';
  const modeParam = paramString(params.mode);
  const [kind, setKind] = useState<TransferKind>(
    modeParam === 'atm' || modeParam === 'fee' ? modeParam : 'transfer'
  );
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [fromId, setFromId] = useState<string | null>(fromParam ?? null);
  const [toId, setToId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [feeAmount, setFeeAmount] = useState('');
  const [taxAmount, setTaxAmount] = useState('');
  const [note, setNote] = useState(modeParam === 'atm' ? 'ATM withdrawal' : '');
  const [date, setDate] = useState(toDateInputValue(new Date()));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const feeOnly = kind === 'fee';
  const atmMode = kind === 'atm';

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
      if (atmMode) {
        return (
          accounts.find((a) => a.kind === 'bank' || a.kind === 'wallet')?.id ??
          accounts[0]?.id ??
          null
        );
      }
      return accounts.find((a) => a.kind === 'cash')?.id ?? accounts[0]?.id ?? null;
    });
  }, [accounts, fromParam, atmMode]);

  useEffect(() => {
    if (feeOnly) return;
    if (accounts.length < 2) {
      setToId(null);
      return;
    }
    setToId((currentTo) => {
      if (atmMode) {
        const cash = accounts.find((a) => a.kind === 'cash' && a.id !== fromId);
        if (cash) return cash.id;
      }
      if (currentTo && currentTo !== fromId && accounts.some((a) => a.id === currentTo)) {
        return currentTo;
      }
      return accounts.find((a) => a.id !== fromId)?.id ?? null;
    });
  }, [accounts, fromId, atmMode, feeOnly]);

  useEffect(() => {
    if (!moveAll || !fromId || feeOnly) return;
    const source = accounts.find((a) => a.id === fromId);
    if (source && source.balance > 0) {
      setAmount((amt) => (amt.trim() ? amt : String(source.balance)));
    }
  }, [moveAll, fromId, accounts, feeOnly]);

  function switchKind(next: TransferKind) {
    setKind(next);
    setError(null);
    if (next === 'atm' && !note.trim()) setNote('ATM withdrawal');
    if (next === 'fee' && !note.trim()) setNote('Failed transfer fee');
  }

  function extras() {
    return roundMoney(Number(feeAmount || '0') + Number(taxAmount || '0'));
  }

  function extrasNote(base: string) {
    const fee = Number(feeAmount || '0');
    const tax = Number(taxAmount || '0');
    const bits = [base.trim() || null];
    if (fee > 0) bits.push(`Fee ${fee}`);
    if (tax > 0) bits.push(`Tax ${tax}`);
    return bits.filter(Boolean).join(' · ');
  }

  function pickAccount(which: 'from' | 'to', id: string) {
    const currentFrom = fromId;
    const currentTo = toId;
    if (which === 'from') {
      if (id === currentTo) setToId(currentFrom);
      const prev = accounts.find((a) => a.id === currentFrom);
      setFromId(id);
      if (
        moveAll &&
        prev &&
        amount.trim() &&
        Math.abs(Number(amount) - Number(prev.balance)) < 0.001
      ) {
        const next = accounts.find((a) => a.id === id);
        setAmount(next && next.balance > 0 ? String(next.balance) : '');
      }
      return;
    }
    if (id === currentFrom) setFromId(currentTo);
    setToId(id);
  }

  function AccountPicker({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string | null;
    onChange: (id: string) => void;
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

  async function onSave() {
    setError(null);
    const amt = Number(amount);
    const extra = extras();
    if (!fromId) {
      setError('Select the account the bank charged.');
      return;
    }
    if (Number.isNaN(extra) || extra < 0) {
      setError('Enter a valid fee or tax, or leave them empty.');
      return;
    }
    if (!user) {
      setError('You must be logged in.');
      return;
    }
    if (date > toDateInputValue(new Date())) {
      setError('Date cannot be in the future.');
      return;
    }

    const fromAcc = accounts.find((a) => a.id === fromId);

    if (feeOnly) {
      if (extra <= 0) {
        setError('Enter the fee or tax the bank kept.');
        return;
      }
      if (fromAcc && extra > roundMoney(fromAcc.balance) + 0.001) {
        setError(`Insufficient balance. Available ${formatMoney(fromAcc.balance)}.`);
        return;
      }
      setSaving(true);
      try {
        await recordBankCharge({
          userId: user.id,
          accountId: fromId,
          amount: extra,
          note: extrasNote(note.trim() || 'Failed transfer fee'),
          spent_at: date,
        });
        safeGoBack();
      } catch (err) {
        setError(friendlyDbError(err));
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!toId) {
      setError(
        atmMode
          ? 'Add a cash account so ATM withdrawals have somewhere to go.'
          : 'Select from and to accounts.'
      );
      return;
    }
    if (fromId === toId) {
      setError('You cannot transfer from an account to the same account.');
      return;
    }
    if (!amount.trim() || Number.isNaN(amt) || amt <= 0) {
      setError(atmMode ? 'Enter the cash you received.' : 'Enter a valid amount.');
      return;
    }
    const toAcc = accounts.find((a) => a.id === toId);
    if (fromAcc && roundMoney(amt + extra) > roundMoney(fromAcc.balance) + 0.001) {
      setError(`Insufficient balance. Available ${formatMoney(fromAcc.balance)}.`);
      return;
    }

    let transferNote = extrasNote(note.trim());
    if (!note.trim()) {
      if (atmMode) transferNote = extrasNote('ATM withdrawal');
      else if (!fromAcc?.is_savings && toAcc?.is_savings) transferNote = extrasNote('Saved');
      else if (fromAcc?.is_savings && !toAcc?.is_savings) transferNote = extrasNote('Used savings');
    }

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
      setSaving(false);
    }
  }

  const fromAccount = accounts.find((a) => a.id === fromId);
  const title = feeOnly ? 'Fee only' : atmMode ? 'ATM cash' : 'Transfer';
  const extra = extras();

  return (
    <>
      <Stack.Screen options={{ title }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
          <View style={styles.kindRow}>
            {(
              [
                { key: 'transfer' as const, label: 'Transfer' },
                { key: 'atm' as const, label: 'ATM cash' },
                { key: 'fee' as const, label: 'Fee only' },
              ]
            ).map((opt) => {
              const active = kind === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => switchKind(opt.key)}
                  style={[
                    styles.kindChip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '700', fontSize: 13 }}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {feeOnly ? (
            <Text style={{ color: colors.textMuted, marginBottom: 14, lineHeight: 20 }}>
              Use this when the send failed or never arrived, but the bank still kept a fee or tax.
              Nothing is moved to another account.
            </Text>
          ) : atmMode ? (
            <Text style={{ color: colors.textMuted, marginBottom: 14, lineHeight: 20 }}>
              Cash you received goes into your cash account. ATM fee stays with the bank — it does
              not become cash.
            </Text>
          ) : null}

          {feeOnly ? (
            accounts.length === 0 ? (
              <Text style={{ color: colors.textMuted, marginBottom: 16 }}>
                Add an account first from the Wallet tab.
              </Text>
            ) : (
              <AccountPicker label="Charged account" value={fromId} onChange={(id) => setFromId(id)} />
            )
          ) : accounts.length < 2 ? (
            <Text style={{ color: colors.textMuted, marginBottom: 16 }}>
              {atmMode
                ? 'Add a bank or wallet and a cash account to record ATM withdrawals.'
                : 'Add at least two accounts to transfer between them.'}
            </Text>
          ) : (
            <>
              <AccountPicker
                label={atmMode ? 'From bank / wallet' : 'From'}
                value={fromId}
                onChange={(id) => pickAccount('from', id)}
              />
              <AccountPicker
                label={atmMode ? 'Cash received into' : 'To'}
                value={toId}
                onChange={(id) => pickAccount('to', id)}
              />
            </>
          )}

          {feeOnly ? null : (
            <>
              <Label>{atmMode ? 'Cash you received' : 'Amount'}</Label>
              <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />
              <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: -6, marginBottom: 12, lineHeight: 17 }}>
                {atmMode
                  ? 'The notes in your hand — not including the ATM fee.'
                  : 'What the destination account should receive.'}
              </Text>
            </>
          )}

          <Label>{atmMode ? 'ATM fee (optional)' : 'Bank fee (optional)'}</Label>
          <Field value={feeAmount} onChangeText={setFeeAmount} keyboardType="decimal-pad" placeholder="0" />
          <Label>Tax / WHT (optional)</Label>
          <Field value={taxAmount} onChangeText={setTaxAmount} keyboardType="decimal-pad" placeholder="0" />
          <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: -6, marginBottom: 12, lineHeight: 17 }}>
            {feeOnly
              ? 'Money the bank kept. It did not go to anyone else.'
              : atmMode
                ? 'Charged on the bank/wallet. Cash still receives the amount above.'
                : 'Extra taken from the source. The other account still receives the amount above.'}
          </Text>

          {feeOnly && extra > 0 ? (
            <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 12 }}>
              Leaves wallet: {formatMoney(extra)}
            </Text>
          ) : null}
          {!feeOnly && Number(amount) > 0 ? (
            <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 12 }}>
              Source -{formatMoney(Number(amount) + extra)} · Destination +{formatMoney(Number(amount))}
            </Text>
          ) : null}
          {fromAccount ? (
            <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: -8, marginBottom: 12 }}>
              Available {formatMoney(fromAccount.balance)}
            </Text>
          ) : null}

          <CalendarField value={date} onChange={setDate} maxDate={toDateInputValue(new Date())} />

          <Label>Note (optional)</Label>
          <Field
            value={note}
            onChangeText={setNote}
            placeholder={feeOnly ? 'Failed send, ATM, etc.' : atmMode ? 'ATM withdrawal' : 'Transfer note'}
          />

          <ErrorText message={error} />
          <PrimaryButton
            label={feeOnly ? 'Record fee' : atmMode ? 'Record ATM cash' : 'Transfer'}
            onPress={onSave}
            loading={saving}
            disabled={feeOnly ? !fromId : accounts.length < 2 || fromId === toId}
            gradient
          />
      </KeyboardScreen>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 40 },
  kindRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  kindChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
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
