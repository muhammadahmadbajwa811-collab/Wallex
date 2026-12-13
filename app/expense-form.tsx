import FontAwesome from '@expo/vector-icons/FontAwesome';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { BankPickerModal } from '@/components/BankPickerModal';
import { CalendarField } from '@/components/CalendarField';
import { CategoryPicker } from '@/components/CategoryPicker';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { TimeField, nowTimeValue } from '@/components/TimeField';
import {
  ButtonStack,
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import type { Account } from '@/constants/Banks';
import {
  isAccountLifecycleCategory,
  isBalanceAdjustmentCategory,
  isIncomeOnlyCategory,
  isLoanLedgerCategory,
} from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { getAccount, listAccounts, preferredSpendAccountId, roundMoney } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import {
  createExpense,
  deleteExpense,
  getExpense,
  toDateInputValue,
  updateExpense,
} from '@/lib/expenses';
import { parseMoneyInput } from '@/lib/ledgerMath';
import { enqueueReceipt, requestSync } from '@/lib/offline';
import { friendlyDbError } from '@/lib/profiles';
import { isLocalReceiptPath, persistReceiptLocally, receiptDisplayUri } from '@/lib/receipts';
import { supabase } from '@/lib/supabase';
import { paramString, safeGoBack, showMessage } from '@/lib/uiFeedback';
import type { TxType } from '@/types/expense';

const QUICK_AMOUNTS = [100, 500, 1000, 5000];

export default function ExpenseFormScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { formatMoney } = useCurrency();
  const params = useLocalSearchParams<{
    id?: string | string[];
    type?: string | string[];
    account?: string | string[];
    amount?: string | string[];
  }>();
  const editingId = paramString(params.id);
  const typeParam = paramString(params.type);
  const accountParam = paramString(params.account);
  const amountParam = paramString(params.amount);
  const initialType: TxType =
    typeParam === 'income' ? 'income' : typeParam === 'expense' ? 'expense' : 'expense';

  const [txType, setTxType] = useState<TxType>(initialType);
  const [amount, setAmount] = useState(amountParam ?? '');
  const [feeAmount, setFeeAmount] = useState('');
  const [taxAmount, setTaxAmount] = useState('');
  const [category, setCategory] = useState(initialType === 'income' ? 'Salary' : 'Food');
  const [note, setNote] = useState('');
  const [spentAt, setSpentAt] = useState(toDateInputValue(new Date()));
  const [spentTime, setSpentTime] = useState(nowTimeValue());
  const [accountId, setAccountId] = useState<string | null>(accountParam || null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [counterpartyName, setCounterpartyName] = useState('');
  const [counterpartyBank, setCounterpartyBank] = useState<string | null>(null);
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [receiptUri, setReceiptUri] = useState<string | null>(null);
  const [receiptPath, setReceiptPath] = useState<string | null>(null);
  const [receiptDirty, setReceiptDirty] = useState(false);
  const [receiptRemoved, setReceiptRemoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(Boolean(editingId));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [linkedLoanId, setLinkedLoanId] = useState<string | null>(null);
  const [moreDetails, setMoreDetails] = useState(Boolean(editingId));
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);

  const savingRef = useRef(false);
  const deletingRef = useRef(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      listAccounts()
        .then((data) => {
          if (!active) return;
          setAccounts((prev) => {
            const keep = prev.find((a) => a.id === accountId && !data.some((x) => x.id === a.id));
            return keep ? [...data, keep] : data;
          });
        })
        .catch((err) => {
          if (active) setError(friendlyDbError(err));
        });
      return () => {
        active = false;
      };
    }, [accountId])
  );

  // Keep a real account selected on create. Never reassign while editing.
  useEffect(() => {
    if (loading || editingId) return;
    if (accountId && accounts.some((a) => a.id === accountId)) return;
    if (accountParam && accounts.some((a) => a.id === accountParam)) {
      setAccountId(accountParam);
      return;
    }
    const preferred = preferredSpendAccountId(accounts);
    if (preferred) setAccountId(preferred);
  }, [loading, editingId, accountId, accounts, accountParam]);

  useEffect(() => {
    if (!editingId || !accountId) return;
    let active = true;
    getAccount(accountId)
      .then((acc) => {
        if (!active || !acc) return;
        setAccounts((prev) => (prev.some((a) => a.id === acc.id) ? prev : [...prev, acc]));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [editingId, accountId]);

  useEffect(() => {
    if (!editingId) return;
    let active = true;
    (async () => {
      try {
        const expense = await getExpense(editingId);
        if (!active) return;
        if (!expense) {
          setNotFound(true);
          setError('Transaction not found.');
          setLoading(false);
          return;
        }
        setTxType(expense.type ?? 'expense');
        setAmount(String(expense.amount));
        const storedFee = roundMoney(Number(expense.fee_amount ?? 0));
        const taxMatch = (expense.note ?? '').match(/(?:^|\s*·\s*)Tax\s+([\d.]+)\s*$/i);
        const parsedTax = taxMatch ? roundMoney(Number(taxMatch[1])) : 0;
        if (parsedTax > 0 && storedFee >= parsedTax) {
          setFeeAmount(
            roundMoney(storedFee - parsedTax) ? String(roundMoney(storedFee - parsedTax)) : ''
          );
          setTaxAmount(String(parsedTax));
          setNote((expense.note ?? '').replace(/(?:^|\s*·\s*)Tax\s+[\d.]+\s*$/i, '').trim());
        } else {
          setFeeAmount(storedFee ? String(storedFee) : '');
          setTaxAmount('');
          setNote(expense.note ?? '');
        }
        setCategory(expense.category);
        setSpentAt(expense.spent_at);
        setSpentTime(expense.spent_time?.slice(0, 5) || nowTimeValue());
        setAccountId(expense.account_id ?? null);
        setCounterpartyName(expense.counterparty_name ?? '');
        setCounterpartyBank(expense.counterparty_bank ?? null);
        setReceiptPath(expense.receipt_path ?? null);
        setReceiptRemoved(false);
        setLinkedLoanId(expense.loan_id ?? null);
        if (expense.receipt_path) {
          if (isLocalReceiptPath(expense.receipt_path)) {
            setReceiptUri(receiptDisplayUri(expense.receipt_path));
          } else {
            try {
              const { data, error: signedError } = await supabase.storage
                .from('receipts')
                .createSignedUrl(expense.receipt_path, 60 * 60);
              if (active) {
                setReceiptUri(!signedError && data?.signedUrl ? data.signedUrl : null);
              }
            } catch {
              if (active) setReceiptUri(null);
            }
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

  const isTransferRecord = txType === 'transfer';
  const isLifecycle = isAccountLifecycleCategory(category);
  const isAdjustment = isBalanceAdjustmentCategory(category);
  const isLoanRecord = txType === 'loan' || isLoanLedgerCategory(category) || Boolean(linkedLoanId);
  const linkedAccount = accounts.find((a) => a.id === accountId);
  const accountArchived = Boolean(linkedAccount?.is_archived);
  const accountMissing = Boolean(editingId && !loading && !accountId);
  const isLockedRecord = Boolean(
    editingId &&
      (isTransferRecord ||
        isLifecycle ||
        isAdjustment ||
        isLoanRecord ||
        accountArchived ||
        accountMissing)
  );

  async function pickReceipt() {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setError('Allow photo library access to attach a receipt.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.55,
      });
      if (!result.canceled && result.assets[0]) {
        setReceiptUri(result.assets[0].uri);
        setReceiptDirty(true);
        setReceiptRemoved(false);
      }
    } catch {
      setError('Could not open photo library.');
    }
  }

  async function onSave() {
    if (savingRef.current) return;
    setError(null);
    if (isLockedRecord) {
      setError(
        isLoanRecord
          ? 'Loan records are managed in the Loans tab.'
          : 'This record cannot be edited. Delete it instead if you need to undo it.'
      );
      return;
    }
    const parsedAmount = parseMoneyInput(amount);
    if (parsedAmount == null) {
      setError('Enter a valid amount greater than 0.');
      return;
    }
    if (!category.trim()) {
      setError('Choose a category.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spentAt)) {
      setError('Pick a valid date.');
      return;
    }
    if (spentAt > toDateInputValue(new Date())) {
      setError('Date cannot be in the future.');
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
    const feeVal = feeAmount.trim() ? parseMoneyInput(feeAmount, { allowZero: true }) : 0;
    const taxVal = taxAmount.trim() ? parseMoneyInput(taxAmount, { allowZero: true }) : 0;
    if (feeVal == null || taxVal == null) {
      setError('Enter a valid bank fee or tax, or leave them empty.');
      return;
    }
    const extra = roundMoney(feeVal + taxVal);
    if (txType === 'income' && extra >= parsedAmount) {
      setError('Fee and tax must be less than the amount received.');
      return;
    }
    if (!editingId && txType === 'expense' && linkedAccount) {
      const spend = roundMoney(parsedAmount + extra);
      if (spend > roundMoney(linkedAccount.balance) + 0.001) {
        setError(`Insufficient balance. Available ${formatMoney(linkedAccount.balance)}.`);
        return;
      }
    }

    savingRef.current = true;
    setSaving(true);
    try {
      let finalReceiptPath: string | null = receiptRemoved ? null : receiptPath;
      if (!isGuest && receiptDirty && receiptUri && !receiptRemoved) {
        finalReceiptPath = await persistReceiptLocally(user.id, receiptUri);
      }

      const payload = {
        amount: parsedAmount,
        fee_amount: extra,
        category,
        note: taxVal > 0 ? `${note.trim() ? `${note.trim()} · ` : ''}Tax ${taxVal}` : note,
        spent_at: spentAt,
        spent_time: spentTime,
        type: txType,
        account_id: accountId,
        counterparty_name: counterpartyName.trim() || null,
        counterparty_bank: counterpartyBank,
        receipt_path: isGuest ? null : finalReceiptPath,
      };

      if (editingId) {
        await updateExpense(editingId, payload);
        if (!isGuest && finalReceiptPath && isLocalReceiptPath(finalReceiptPath)) {
          await enqueueReceipt(editingId, finalReceiptPath, user.id);
          void requestSync(user.id);
        }
      } else {
        const created = await createExpense(user.id, payload);
        if (!isGuest && finalReceiptPath && isLocalReceiptPath(finalReceiptPath)) {
          await enqueueReceipt(created.id, finalReceiptPath, user.id);
          void requestSync(user.id);
        }
      }
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function performDelete() {
    if (!editingId || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setError(null);
    try {
      await deleteExpense(editingId);
      setConfirmDeleteOpen(false);
      showMessage('Deleted', 'Transaction removed.');
      router.replace('/(tabs)');
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(friendlyDbError(err));
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  function onDelete() {
    if (!editingId || deletingRef.current) return;
    setConfirmDeleteOpen(true);
  }

  if (loading) return <LoadingView />;

  if (notFound) {
    return (
      <>
        <Stack.Screen options={{ title: 'Transaction' }} />
        <View style={[styles.flex, styles.content, { backgroundColor: colors.background }]}>
          <ErrorText message={error ?? 'Transaction not found.'} />
          <PrimaryButton label="Go back" onPress={() => safeGoBack()} variant="ghost" />
        </View>
      </>
    );
  }

  const title = editingId
    ? isLifecycle || isAdjustment
      ? category
      : isTransferRecord
        ? 'Transfer'
        : 'Edit transaction'
    : txType === 'income'
      ? 'Add income'
      : 'Add expense';

  const previewAmt = parseMoneyInput(amount) ?? 0;
  const previewFee =
    (parseMoneyInput(feeAmount, { allowZero: true }) ?? 0) +
    (parseMoneyInput(taxAmount, { allowZero: true }) ?? 0);

  return (
    <>
      <Stack.Screen options={{ title }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
        {!editingId ? (
          <View style={styles.typeBlock}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Switch expense or income"
              onPress={() => setTypeMenuOpen((v) => !v)}
              style={[
                styles.typeChip,
                {
                  backgroundColor: colors.primary,
                  borderColor: colors.primary,
                },
              ]}>
              <Text style={{ color: '#fff', fontWeight: '700', textAlign: 'center' }}>
                {txType === 'income' ? 'Income' : 'Expense'}
              </Text>
              <FontAwesome
                name={typeMenuOpen ? 'chevron-up' : 'chevron-down'}
                size={13}
                color="#fff"
                style={styles.typeChipChevron}
              />
            </Pressable>
            {typeMenuOpen ? (
              <Pressable
                onPress={() => {
                  const next = txType === 'income' ? 'expense' : 'income';
                  setTxType(next);
                  if (next === 'income') setCategory('Salary');
                  else if (isIncomeOnlyCategory(category)) setCategory('Food');
                  setTypeMenuOpen(false);
                }}
                style={[
                  styles.typeAltChip,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                  },
                ]}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>
                  {txType === 'income' ? 'Expense' : 'Income'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {isLifecycle ||
        isAdjustment ||
        isTransferRecord ||
        isLoanRecord ||
        accountArchived ||
        accountMissing ? (
          <Text style={{ color: colors.textMuted, marginBottom: 14, lineHeight: 20 }}>
            {isLoanRecord
              ? 'This is a loan movement. Open it in the Loans tab — it cannot be edited or deleted here.'
              : isLifecycle
                ? 'This is an account record. Deleting it does not change your wallet balance.'
                : isAdjustment
                  ? 'This is a balance correction. Deleting it reverses the correction on this account.'
                  : isTransferRecord
                    ? 'This is a transfer between your accounts. Delete it to move the money back. It cannot be edited.'
                    : accountMissing
                      ? 'This old transaction has no account. Deleting it does not change wallet balances.'
                      : 'This account is archived. Restore it from Wallet before editing or deleting this transaction.'}
          </Text>
        ) : null}

        <Label>Amount</Label>
        <Field
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          placeholder="0.00"
          editable={!isLockedRecord}
        />
        {isLockedRecord ? null : (
          <View style={styles.quickRow}>
            {QUICK_AMOUNTS.map((q) => (
              <Pressable
                key={q}
                onPress={() => setAmount(String(q))}
                style={[
                  styles.quickChip,
                  { borderColor: colors.border, backgroundColor: colors.card },
                ]}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>{q}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {isLockedRecord ? null : (
          <>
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
                marginTop: 4,
                marginBottom: 12,
                lineHeight: 17,
              }}>
              {txType === 'income'
                ? 'What they sent, minus fee and tax, is what lands in your wallet.'
                : 'Extra charged by the bank. It does not go to the other person.'}
            </Text>
            {previewAmt > 0 ? (
              <Text
                style={{
                  color: colors.text,
                  fontWeight: '700',
                  marginTop: 8,
                  marginBottom: 12,
                }}>
                {txType === 'income'
                  ? `Arrives in wallet: ${formatMoney(Math.max(0, previewAmt - previewFee))}`
                  : `Leaves wallet: ${formatMoney(previewAmt + previewFee)}`}
              </Text>
            ) : null}
          </>
        )}

        <Label>Category</Label>
        {isLockedRecord ? (
          <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 14 }}>{category}</Text>
        ) : (
          <CategoryPicker
            value={category}
            onChange={setCategory}
            type={txType === 'income' ? 'income' : 'expense'}
          />
        )}

        {accounts.length > 0 ? (
          <>
            <Label>Account</Label>
            <View style={styles.accountRow}>
              {accounts.map((a) => {
                const selected = accountId === a.id;
                return (
                  <Pressable
                    key={a.id}
                    onPress={() => {
                      if (!isLockedRecord) setAccountId(a.id);
                    }}
                    style={[
                      styles.accountChip,
                      {
                        backgroundColor: selected ? colors.primarySoft : colors.card,
                        borderColor: selected ? colors.primary : colors.border,
                        opacity: isLockedRecord && !selected ? 0.55 : 1,
                      },
                    ]}>
                    <AccountIcon name={a.name} kind={a.kind} size={28} iconPath={a.icon_path} />
                    <View>
                      <Text
                        style={{
                          color: selected ? colors.primaryDark : colors.text,
                          fontSize: 13,
                          fontWeight: '700',
                        }}>
                        {a.name}
                      </Text>
                      <Text
                        style={{
                          color: selected ? colors.primaryDark : colors.textMuted,
                          fontSize: 11,
                          fontWeight: '600',
                          marginTop: 1,
                        }}>
                        {formatMoney(a.balance)}
                        {a.is_archived ? ' · Archived' : a.is_savings ? ' · Savings' : ''}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            {accounts.find((a) => a.id === accountId)?.is_savings ? (
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: 12,
                  marginTop: 4,
                  marginBottom: 12,
                  lineHeight: 17,
                }}>
                {txType === 'income'
                  ? 'This income will land in savings.'
                  : 'This spends from savings. Prefer a transfer out if you are moving money to spend.'}
              </Text>
            ) : null}
          </>
        ) : (
          <View
            style={[
              styles.noAccountBox,
              { borderColor: colors.border, backgroundColor: colors.card },
            ]}>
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

        <ErrorText message={error} />

        <Pressable
          onPress={() => setMoreDetails((v) => !v)}
          accessibilityRole="button"
          style={{ paddingVertical: 10, marginBottom: 8 }}>
          <Text style={{ color: colors.text, fontWeight: '800' }}>
            {moreDetails ? 'Hide extra details' : 'More details'}
          </Text>
          <Text style={{ color: colors.textMuted, marginTop: 4, fontSize: 13 }}>
            Date, time, note, who you paid, receipt
          </Text>
        </Pressable>

        {moreDetails ? (
          <>
            <Label>
              {txType === 'income' ? 'Sender name (optional)' : 'Receiver name (optional)'}
            </Label>
            <Field
              value={counterpartyName}
              onChangeText={setCounterpartyName}
              placeholder="e.g. Ahmad"
              autoCapitalize="words"
              editable={!isLockedRecord}
            />

            <Label>
              {txType === 'income'
                ? 'Sender bank / wallet (optional)'
                : 'Receiver bank / wallet (optional)'}
            </Label>
            <Pressable
              onPress={() => {
                if (!isLockedRecord) setBankPickerOpen(true);
              }}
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

            <CalendarField
              value={spentAt}
              onChange={isLockedRecord ? () => undefined : setSpentAt}
              maxDate={toDateInputValue(new Date())}
            />
            <TimeField
              value={spentTime}
              onChange={isLockedRecord ? () => undefined : setSpentTime}
            />

            <Label>Note (optional)</Label>
            <Field
              value={note}
              onChangeText={setNote}
              placeholder="e.g. groceries, salary"
              multiline
              editable={!isLockedRecord}
              style={{ minHeight: 80, textAlignVertical: 'top' }}
            />

            {isLockedRecord || isGuest ? null : (
              <>
                <Label>Receipt (optional)</Label>
                <View style={styles.receiptActions}>
                  <View style={{ flex: 1 }}>
                    <PrimaryButton
                      label={receiptUri || (receiptPath && !receiptRemoved) ? 'Change image' : 'Pick image'}
                      variant="ghost"
                      onPress={pickReceipt}
                    />
                  </View>
                  {receiptUri || (receiptPath && !receiptRemoved) ? (
                    <Pressable
                      onPress={() => {
                        setReceiptUri(null);
                        setReceiptRemoved(true);
                        setReceiptDirty(false);
                      }}
                      hitSlop={8}
                      style={[styles.removeReceiptBtn, { borderColor: colors.border }]}>
                      <Text style={{ color: colors.danger, fontWeight: '700' }}>Remove</Text>
                    </Pressable>
                  ) : null}
                </View>
              </>
            )}
            {receiptUri && !receiptRemoved ? (
              <Image
                source={{ uri: receiptUri }}
                style={styles.receiptPreview}
                resizeMode="cover"
              />
            ) : receiptPath && !receiptRemoved ? (
              <Text style={{ color: colors.textMuted, marginBottom: 8 }}>Receipt attached</Text>
            ) : null}
          </>
        ) : null}

        {isLockedRecord ? null : (
          <PrimaryButton
            label={
              editingId ? 'Save changes' : txType === 'income' ? 'Add income' : 'Add expense'
            }
            onPress={onSave}
            loading={saving}
            gradient
          />
        )}

        {isLoanRecord && linkedLoanId ? (
          <PrimaryButton
            label="Open in Loans"
            onPress={() =>
              router.push({ pathname: '/loan-form', params: { id: linkedLoanId, mode: 'edit' } })
            }
            gradient
          />
        ) : null}

        {editingId && !isLoanRecord && !accountArchived ? (
          <View style={styles.deleteWrap}>
            <ButtonStack>
              <PrimaryButton
                label="Delete"
                variant="danger"
                onPress={onDelete}
                loading={deleting}
              />
            </ButtonStack>
          </View>
        ) : null}
      </KeyboardScreen>

      <Modal
        visible={confirmDeleteOpen}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setConfirmDeleteOpen(false)}>
        <View style={styles.deleteBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (!deleting) setConfirmDeleteOpen(false);
            }}
          />
          <View
            style={[
              styles.deleteSheet,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <Text style={[styles.deleteTitle, { color: colors.text }]}>Delete transaction?</Text>
            <Text style={[styles.deleteBody, { color: colors.textMuted }]}>
              {isLifecycle
                ? 'This cannot be undone. Wallet balances stay the same.'
                : isAdjustment
                  ? 'This cannot be undone. The correction will be reversed on this account.'
                  : isTransferRecord
                    ? 'This cannot be undone. The money will move back. The destination account needs enough left to cover it.'
                    : accountMissing
                      ? 'This cannot be undone. Wallet balances stay the same because this transaction has no account.'
                      : 'This cannot be undone. The amount will be reversed on the linked account.'}
            </Text>
            <ButtonStack>
              <PrimaryButton
                label={deleting ? 'Deleting…' : 'Yes, delete'}
                variant="danger"
                onPress={performDelete}
                loading={deleting}
              />
              <PrimaryButton
                label="Cancel"
                variant="ghost"
                onPress={() => setConfirmDeleteOpen(false)}
                disabled={deleting}
              />
            </ButtonStack>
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
  typeBlock: { marginBottom: 16 },
  typeChip: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeChipChevron: {
    position: 'absolute',
    right: 16,
  },
  typeAltChip: {
    marginTop: 8,
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16, marginTop: 0 },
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
  receiptActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  removeReceiptBtn: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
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
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    gap: 12,
  },
  deleteTitle: { fontSize: 18, fontWeight: '800' },
  deleteBody: { fontSize: 14, lineHeight: 20 },
});
