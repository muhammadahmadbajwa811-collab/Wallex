import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { CalendarField } from '@/components/CalendarField';
import { TimeField, nowTimeValue } from '@/components/TimeField';
import { CategoryPicker } from '@/components/CategoryPicker';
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
import {
  createExpense,
  deleteExpense,
  getExpense,
  toDateInputValue,
  updateExpense,
  validateExpenseInput,
} from '@/lib/expenses';
import { saveOfflineDraft } from '@/lib/offline';
import { friendlyDbError } from '@/lib/profiles';
import { paramString, showMessage } from '@/lib/uiFeedback';
import { supabase } from '@/lib/supabase';
import type { TxType } from '@/types/expense';

const QUICK_AMOUNTS = [100, 500, 1000, 5000];

export default function ExpenseFormScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ id?: string | string[]; type?: string | string[] }>();
  const editingId = paramString(params.id);
  const typeParam = paramString(params.type);
  const initialType: TxType =
    typeParam === 'income' ? 'income' : typeParam === 'expense' ? 'expense' : 'expense';

  const [txType, setTxType] = useState<TxType>(initialType);
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState(initialType === 'income' ? 'Salary' : 'Food');
  const [note, setNote] = useState('');
  const [spentAt, setSpentAt] = useState(toDateInputValue(new Date()));
  const [spentTime, setSpentTime] = useState(nowTimeValue());
  const [accountId, setAccountId] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [receiptUri, setReceiptUri] = useState<string | null>(null);
  const [receiptPath, setReceiptPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(editingId));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    listAccounts()
      .then(setAccounts)
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    if (!editingId) return;
    let active = true;
    (async () => {
      try {
        const expense = await getExpense(editingId);
        if (!active) return;
        if (!expense) {
          setError('Transaction not found.');
          setLoading(false);
          return;
        }
        setTxType(expense.type ?? 'expense');
        setAmount(String(expense.amount));
        setCategory(expense.category);
        setNote(expense.note ?? '');
        setSpentAt(expense.spent_at);
        setSpentTime(expense.spent_time?.slice(0, 5) || nowTimeValue());
        setAccountId(expense.account_id ?? null);
        setReceiptPath(expense.receipt_path ?? null);
      } catch (err) {
        if (active) setError(friendlyDbError(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [editingId]);

  async function pickReceipt() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      setReceiptUri(result.assets[0].uri);
    }
  }

  async function uploadReceipt(userId: string, uri: string): Promise<string> {
    const ext = uri.split('.').pop()?.split('?')[0] || 'jpg';
    const path = `${userId}/${Date.now()}.${ext}`;
    const response = await fetch(uri);
    const blob = await response.blob();
    const { error: uploadError } = await supabase.storage.from('receipts').upload(path, blob, {
      contentType: blob.type || 'image/jpeg',
      upsert: false,
    });
    if (uploadError) throw new Error(uploadError.message);
    return path;
  }

  async function onSave() {
    setError(null);
    const validationError = validateExpenseInput({ amount, category, spent_at: spentAt });
    if (validationError) {
      setError(validationError);
      return;
    }
    if (!user) {
      setError('You must be logged in.');
      return;
    }

    setSaving(true);
    try {
      let finalReceiptPath = receiptPath;
      if (receiptUri) {
        finalReceiptPath = await uploadReceipt(user.id, receiptUri);
      }

      const payload = {
        amount: Number(amount),
        category,
        note,
        spent_at: spentAt,
        spent_time: spentTime,
        type: txType,
        account_id: accountId,
        receipt_path: finalReceiptPath,
      };

      if (editingId) {
        await updateExpense(editingId, payload);
      } else {
        await createExpense(user.id, payload);
      }
      router.back();
    } catch (err) {
      const msg = friendlyDbError(err);
      const isNetwork =
        msg.toLowerCase().includes('network') ||
        msg.toLowerCase().includes('fetch') ||
        msg.toLowerCase().includes('failed');
      if (!editingId && isNetwork) {
        try {
          await saveOfflineDraft({
            amount: Number(amount),
            category,
            note,
            spent_at: spentAt,
            spent_time: spentTime,
            type: txType,
            account_id: accountId,
          });
          Alert.alert('Saved offline', 'Transaction saved as draft and will sync when online.');
          router.back();
          return;
        } catch {
          // fall through
        }
      }
      setError(msg);
    } finally {
      setSaving(false);
    }
  }

  async function performDelete() {
    if (!editingId) {
      setError('Missing transaction id.');
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await deleteExpense(editingId);
      setConfirmDeleteOpen(false);
      showMessage('Deleted', 'Transaction removed.');
      router.replace('/(tabs)');
    } catch (err) {
      setError(friendlyDbError(err));
      setDeleting(false);
    }
  }

  function onDelete() {
    if (!editingId) return;
    setConfirmDeleteOpen(true);
  }

  if (loading) return <LoadingView />;

  const title = editingId
    ? 'Edit transaction'
    : txType === 'income'
      ? 'Add income'
      : 'Add expense';

  return (
    <>
      <Stack.Screen options={{ title }} />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {!editingId ? (
            <View style={styles.typeRow}>
              {(['expense', 'income'] as const).map((t) => {
                const active = txType === t;
                return (
                  <Pressable
                    key={t}
                    onPress={() => {
                      setTxType(t);
                      if (t === 'income' && category === 'Food') setCategory('Salary');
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
          ) : null}

          <Label>Amount</Label>
          <Field
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            placeholder="0.00"
          />
          <View style={styles.quickRow}>
            {QUICK_AMOUNTS.map((q) => (
              <Pressable
                key={q}
                onPress={() => setAmount(String(q))}
                style={[styles.quickChip, { borderColor: colors.border, backgroundColor: colors.card }]}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>{q}</Text>
              </Pressable>
            ))}
          </View>

          <Label>Category</Label>
          <CategoryPicker value={category} onChange={setCategory} />

          {accounts.length > 0 ? (
            <>
              <Label>Account (optional)</Label>
              <View style={styles.accountRow}>
                <Pressable
                  onPress={() => setAccountId(null)}
                  style={[
                    styles.accountChip,
                    {
                      backgroundColor: !accountId ? colors.primary : colors.card,
                      borderColor: !accountId ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: !accountId ? '#fff' : colors.text, fontSize: 13 }}>None</Text>
                </Pressable>
                {accounts.map((a) => {
                  const selected = accountId === a.id;
                  return (
                    <Pressable
                      key={a.id}
                      onPress={() => setAccountId(a.id)}
                      style={[
                        styles.accountChip,
                        {
                          backgroundColor: selected ? colors.primary : colors.card,
                          borderColor: selected ? colors.primary : colors.border,
                        },
                      ]}>
                      <Text style={{ color: selected ? '#fff' : colors.text, fontSize: 13 }}>
                        {a.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          <CalendarField value={spentAt} onChange={setSpentAt} />
          <TimeField value={spentTime} onChange={setSpentTime} />

          <Label>Note (optional)</Label>
          <Field
            value={note}
            onChangeText={setNote}
            placeholder="e.g. groceries, salary"
            multiline
            style={{ minHeight: 80, textAlignVertical: 'top' }}
          />

          <Label>Receipt (optional)</Label>
          <PrimaryButton label="Pick image" variant="ghost" onPress={pickReceipt} />
          {receiptUri || receiptPath ? (
            <Image
              source={{ uri: receiptUri ?? undefined }}
              style={styles.receiptPreview}
              resizeMode="cover"
            />
          ) : null}

          <ErrorText message={error} />
          <PrimaryButton
            label={editingId ? 'Save changes' : txType === 'income' ? 'Add income' : 'Add expense'}
            onPress={onSave}
            loading={saving}
            gradient
          />

          {editingId ? (
            <View style={styles.deleteWrap}>
              <PrimaryButton label="Delete" variant="danger" onPress={onDelete} loading={deleting} />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={confirmDeleteOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmDeleteOpen(false)}>
        <View style={styles.deleteBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setConfirmDeleteOpen(false)} />
          <View style={[styles.deleteSheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.deleteTitle, { color: colors.text }]}>Delete transaction?</Text>
            <Text style={[styles.deleteBody, { color: colors.textMuted }]}>
              This cannot be undone. The amount will also be reversed on the linked account if any.
            </Text>
            <PrimaryButton
              label={deleting ? 'Deleting…' : 'Yes, delete'}
              variant="danger"
              onPress={performDelete}
              loading={deleting}
            />
            <View style={{ height: 10 }} />
            <PrimaryButton
              label="Cancel"
              variant="ghost"
              onPress={() => setConfirmDeleteOpen(false)}
              disabled={deleting}
            />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  typeRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  typeChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14, marginTop: -8 },
  quickChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  accountRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  accountChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  receiptPreview: {
    width: '100%',
    height: 160,
    borderRadius: 12,
    marginBottom: 14,
  },
  deleteWrap: { marginTop: 12 },
  deleteBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  deleteSheet: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
  },
  deleteTitle: { fontSize: 20, fontWeight: '800', marginBottom: 8 },
  deleteBody: { fontSize: 14, lineHeight: 20, marginBottom: 18 },
});
