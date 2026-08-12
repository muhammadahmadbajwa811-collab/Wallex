import { Stack } from 'expo-router';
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
  PrimaryButton,
} from '@/components/ui';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts, transferBetweenAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { toDateInputValue } from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { safeGoBack } from '@/lib/uiFeedback';

export default function TransferFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(toDateInputValue(new Date()));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listAccounts()
      .then((data) => {
        setAccounts(data);
        if (data.length >= 2) {
          setFromId(data[0].id);
          setToId(data[1].id);
        } else if (data.length === 1) {
          setFromId(data[0].id);
        }
      })
      .catch(() => setAccounts([]));
  }, []);

  function AccountPicker({
    label,
    value,
    onChange,
    exclude,
  }: {
    label: string;
    value: string | null;
    onChange: (id: string) => void;
    exclude?: string | null;
  }) {
    return (
      <>
        <Label>{label}</Label>
        <View style={styles.chipRow}>
          {accounts
            .filter((a) => a.id !== exclude)
            .map((a) => {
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
                  <Text style={{ color: selected ? '#fff' : colors.text, fontSize: 13 }}>{a.name}</Text>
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
    if (!fromId || !toId) {
      setError('Select from and to accounts.');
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
      await transferBetweenAccounts({
        userId: user.id,
        fromId,
        toId,
        amount: amt,
        note,
        date,
      });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Transfer' }} />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {accounts.length < 2 ? (
            <Text style={{ color: colors.textMuted, marginBottom: 16 }}>
              Add at least two accounts to transfer between them.
            </Text>
          ) : (
            <>
              <AccountPicker label="From" value={fromId} onChange={setFromId} exclude={toId} />
              <AccountPicker label="To" value={toId} onChange={setToId} exclude={fromId} />
            </>
          )}

          <Label>Amount</Label>
          <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />

          <CalendarField value={date} onChange={setDate} />

          <Label>Note (optional)</Label>
          <Field value={note} onChangeText={setNote} placeholder="Transfer note" />

          <ErrorText message={error} />
          <PrimaryButton
            label="Transfer"
            onPress={onSave}
            loading={saving}
            disabled={accounts.length < 2}
            gradient
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
