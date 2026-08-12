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
import { AccountIcon } from '@/components/AccountIcon';
import { BankPickerModal } from '@/components/BankPickerModal';
import {
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { isIncomeOnlyCategory } from '@/constants/Categories';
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
import { paramString, safeGoBack, showMessage } from '@/lib/uiFeedback';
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
  const [counterpartyName, setCounterpartyName] = useState('');
  const [counterpartyBank, setCounterpartyBank] = useState<string | null>(null);
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [receiptUri, setReceiptUri] = useState<string | null>(null);
  const [receiptPath, setReceiptPath] = useState<string | null>(null);
  const [receiptDirty, setReceiptDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(editingId));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    listAccounts()
      .then((data) => {
        setAccounts(data);
      })
      .catch(() => setAccounts([]));
  }, []);

  // Always keep a real account selected when possible (create + legacy edits).
  useEffect(() => {
    if (loading) return;
    if (accountId && accounts.some((a) => a.id === accountId)) return;
    if (accounts.length > 0) setAccountId(accounts[0].id);
  }, [loading, accountId, accounts]);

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
        setCounterpartyName(expense.counterparty_name ?? '');
        setCounterpartyBank(expense.counterparty_bank ?? null);
        setReceiptPath(expense.receipt_path ?? null);
        if (expense.receipt_path) {
          const { data, error: signedError } = await supabase.storage
            .from('receipts')
            .createSignedUrl(expense.receipt_path, 60 * 60);
          if (!signedError && data?.signedUrl) {
            setReceiptUri(data.signedUrl);
          } else {
            setReceiptUri(null);
          }
          setReceiptDirty(false);
        } else {
          setReceiptUri(null);
          setReceiptDirty(false);
        }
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
      quality: 0.55,
    });
    if (!result.canceled && result.assets[0]) {
      setReceiptUri(result.assets[0].uri);
      setReceiptDirty(true);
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
    if (!accountId) {
      setError('Select an account. Every transaction must belong to an account.');
      return;
    }
    if (accounts.length === 0) {
      setError('Add a wallet/account first from the Wallet tab.');
      return;
    }

    setSaving(true);
    try {
      let finalReceiptPath = receiptPath;
      if (receiptDirty && receiptUri) {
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
        counterparty_name: counterpartyName.trim() || null,
        counterparty_bank: counterpartyBank,
        receipt_path: finalReceiptPath,
      };

      if (editingId) {
        await updateExpense(editingId, payload);
      } else {
        await createExpense(user.id, payload);
      }
      safeGoBack();
    } catch (err) {
      const msg = friendlyDbError(err);
      const lower = msg.toLowerCase();
      const isNetwork =
        /network request failed|failed to fetch|networkerror|offline|econnrefused|etimedout|enotfound/.test(
          lower
        );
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
            counterparty_name: counterpartyName.trim() || null,
            counterparty_bank: counterpartyBank,
          });
          Alert.alert('Saved offline', 'Transaction saved as draft and will sync when online.');
          safeGoBack();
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
                      if (t === 'income') setCategory('Salary');
                      else if (isIncomeOnlyCategory(category)) setCategory('Food');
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
          <CategoryPicker value={category} onChange={setCategory} type={txType === 'income' ? 'income' : 'expense'} />

          {accounts.length > 0 ? (
            <>
              <Label>Account</Label>
              <View style={styles.accountRow}>
                {accounts.map((a) => {
                  const selected = accountId === a.id;
                  return (
                    <Pressable
                      key={a.id}
                      onPress={() => setAccountId(a.id)}
                      style={[
                        styles.accountChip,
                        {
                          backgroundColor: selected ? colors.primarySoft : colors.card,
                          borderColor: selected ? colors.primary : colors.border,
                        },
                      ]}>
                      <AccountIcon name={a.name} kind={a.kind} size={28} />
                      <Text
                        style={{
                          color: selected ? colors.primaryDark : colors.text,
                          fontSize: 13,
                          fontWeight: '700',
                        }}>
                        {a.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : (
            <View style={[styles.noAccountBox, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 6 }}>
                Account required
              </Text>
              <Text style={{ color: colors.textMuted, marginBottom: 12, lineHeight: 20 }}>
                Add a Cash, bank, or wallet account so you can track where money comes from and goes.
              </Text>
              <PrimaryButton
                label="Add account"
                variant="ghost"
                onPress={() => router.push('/account-form')}
              />
            </View>
          )}

          <Label>
            {txType === 'income' ? 'Sender name (optional)' : 'Receiver name (optional)'}
          </Label>
          <Field
            value={counterpartyName}
            onChangeText={setCounterpartyName}
            placeholder="e.g. Ahmad"
            autoCapitalize="words"
          />

          <Label>
            {txType === 'income' ? 'Sender bank / wallet (optional)' : 'Receiver bank / wallet (optional)'}
          </Label>
          <Pressable
            onPress={() => setBankPickerOpen(true)}
            style={[
              styles.bankField,
              { borderColor: colors.border, backgroundColor: colors.card },
            ]}>
            <View style={styles.bankFieldLeft}>
              {counterpartyBank ? (
                <AccountIcon name={counterpartyBank} kind="bank" size={28} />
              ) : null}
              <Text
                style={{
                  color: counterpartyBank ? colors.text : colors.textMuted,
                  fontSize: 16,
                  fontWeight: '600',
                  flex: 1,
                }}
                numberOfLines={1}>
                {counterpartyBank || 'Select bank or wallet'}
              </Text>
            </View>
            <Text style={{ color: colors.primary, fontWeight: '700' }}>
              {counterpartyBank ? 'Change' : 'Choose'}
            </Text>
          </Pressable>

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
          {receiptUri ? (
            <Image
              source={{ uri: receiptUri }}
              style={styles.receiptPreview}
              resizeMode="cover"
            />
          ) : receiptPath ? (
            <Text style={{ color: colors.textMuted, marginBottom: 8 }}>Receipt attached</Text>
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

      <BankPickerModal
        visible={bankPickerOpen}
        title={txType === 'income' ? 'Sender bank / wallet' : 'Receiver bank / wallet'}
        selected={counterpartyBank}
        onClose={() => setBankPickerOpen(false)}
        onSelect={setCounterpartyBank}
      />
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
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bankField: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  bankFieldLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  noAccountBox: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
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
