import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format, parseISO } from 'date-fns';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MoneyFigure } from '@/components/MoneyFigure';
import { ScreenHero } from '@/components/ScreenHero';
import { ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import {
  getCategoryColor,
  isAccountLifecycleCategory,
  isBalanceAdjustmentCategory,
  isLoanMoneyInCategory,
} from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { listAccounts } from '@/lib/accounts';
import { useCurrency } from '@/lib/currency';
import {
  deleteExpense,
  displayedTxAmount,
  formatTransactionDescription,
  getExpense,
  isLoanLedgerTx,
  transactionEditScreen,
} from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { isLocalReceiptPath, receiptDisplayUri } from '@/lib/receipts';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { supabase } from '@/lib/supabase';
import { confirmAction, paramString, safeGoBack, showMessage } from '@/lib/uiFeedback';
import type { Expense } from '@/types/expense';

function safeDateText(spentAt: string, spentTime?: string | null) {
  try {
    const parsed = parseISO(spentAt);
    const datePart = Number.isNaN(parsed.getTime()) ? spentAt : format(parsed, 'EEE, MMM d, yyyy');
    return `${datePart}${spentTime ? ` · ${spentTime.slice(0, 5)}` : ''}`;
  } catch {
    return `${spentAt}${spentTime ? ` · ${spentTime.slice(0, 5)}` : ''}`;
  }
}

function DetailRow({
  label,
  value,
  colors,
}: {
  label: string;
  value: string;
  colors: { text: string; textMuted: string; border: string };
}) {
  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]}>
      <Text
        style={resolveAppTextStyle({ color: colors.textMuted, fontSize: 13, fontWeight: '600' })}>
        {label}
      </Text>
      <Text
        style={resolveAppTextStyle({
          color: colors.text,
          fontSize: 15,
          fontWeight: '700',
          marginTop: 4,
          lineHeight: 21,
        })}>
        {value}
      </Text>
    </View>
  );
}

export default function TransactionDetailScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { symbol, formatMoney } = useCurrency();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = paramString(params.id);

  useFocusedStatusBar('light');

  const [expense, setExpense] = useState<Expense | null>(null);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [archivedIds, setArchivedIds] = useState<Record<string, boolean>>({});
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [receiptUri, setReceiptUri] = useState<string | null>(null);
  const [receiptOffline, setReceiptOffline] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);

  const load = useCallback(async () => {
    if (!id) {
      setError('Transaction not found.');
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const [row, accounts] = await Promise.all([
        getExpense(id),
        listAccounts(true).catch(() => []),
      ]);
      if (!row) {
        setExpense(null);
        setError('Transaction not found.');
        return;
      }
      setExpense(row);
      setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
      setArchivedIds(
        Object.fromEntries(accounts.filter((a) => a.is_archived).map((a) => [a.id, true]))
      );
      setSavingsIds(
        Object.fromEntries(accounts.filter((a) => a.is_savings).map((a) => [a.id, true]))
      );

      setReceiptOffline(false);
      if (row.receipt_path) {
        if (isLocalReceiptPath(row.receipt_path)) {
          setReceiptUri(receiptDisplayUri(row.receipt_path));
        } else {
          try {
            const { data } = await supabase.storage
              .from('receipts')
              .createSignedUrl(row.receipt_path, 60 * 60);
            if (data?.signedUrl) {
              setReceiptUri(data.signedUrl);
            } else {
              setReceiptUri(null);
              setReceiptOffline(true);
            }
          } catch {
            setReceiptUri(null);
            setReceiptOffline(true);
          }
        }
      } else {
        setReceiptUri(null);
      }
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load();
    }, [load])
  );

  async function onDelete() {
    if (!expense || deletingRef.current) return;
    const ok = await confirmAction('Delete transaction', 'Remove this transaction permanently?', {
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      await deleteExpense(expense.id);
      showMessage('Deleted', 'Transaction removed.');
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  if (loading) return <LoadingView />;

  if (!expense) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Stack.Screen options={{ title: 'Transaction', headerShown: false }} />
        <ScreenHero title="Transaction" subtitle="Details" compact showBack />
        <View style={styles.body}>
          <ErrorText message={error ?? 'Transaction not found.'} />
          <PrimaryButton label="Go back" onPress={() => safeGoBack()} variant="ghost" />
        </View>
      </View>
    );
  }

  const txType = expense.type ?? 'expense';
  const loanTx = isLoanLedgerTx(expense);
  const moneyIn = txType === 'income' || (loanTx && isLoanMoneyInCategory(expense.category));
  const isTransfer = txType === 'transfer';
  const isLifecycle = isAccountLifecycleCategory(expense.category);
  const isAdjustment = isBalanceAdjustmentCategory(expense.category);
  const accountArchived = Boolean(
    (expense.account_id && archivedIds[expense.account_id]) ||
      (expense.to_account_id && archivedIds[expense.to_account_id])
  );
  const canEdit =
    !loanTx &&
    !isTransfer &&
    !isLifecycle &&
    !isAdjustment &&
    Boolean(expense.account_id) &&
    !accountArchived;
  const canDelete = !loanTx && !accountArchived;

  const amountColor = moneyIn
    ? colors.success
    : isTransfer
      ? colors.textMuted
      : colors.danger;
  const amountPrefix = isTransfer ? '↔ ' : moneyIn ? '+ ' : '- ';
  const typeLabel =
    txType === 'income'
      ? 'Income'
      : isTransfer
        ? 'Transfer'
        : loanTx
          ? 'Loan'
          : 'Expense';
  const description = formatTransactionDescription(expense, accountNames, savingsIds);
  const accent = getCategoryColor(expense.category);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: 'Transaction', headerShown: false }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 48 }}>
        <ScreenHero title={typeLabel} subtitle={expense.category} compact showBack>
          <View style={styles.heroAmount}>
            <MoneyFigure
              amount={displayedTxAmount(expense)}
              symbol={symbol}
              color="#fff"
              size={36}
              prefix={amountPrefix}
            />
          </View>
        </ScreenHero>

        <View style={styles.body}>
          <View
            style={[
              styles.card,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <View style={[styles.accentBar, { backgroundColor: accent }]} />
            <DetailRow label="Description" value={description} colors={colors} />
            <DetailRow label="Category" value={expense.category} colors={colors} />
            <DetailRow
              label="Date"
              value={safeDateText(expense.spent_at, expense.spent_time)}
              colors={colors}
            />
            {expense.account_id && accountNames[expense.account_id] ? (
              <DetailRow label="Account" value={accountNames[expense.account_id]} colors={colors} />
            ) : null}
            {expense.to_account_id && accountNames[expense.to_account_id] ? (
              <DetailRow
                label="To account"
                value={accountNames[expense.to_account_id]}
                colors={colors}
              />
            ) : null}
            {expense.counterparty_name ? (
              <DetailRow label="Other party" value={expense.counterparty_name} colors={colors} />
            ) : null}
            {expense.counterparty_bank ? (
              <DetailRow label="Their bank" value={expense.counterparty_bank} colors={colors} />
            ) : null}
            {Number(expense.fee_amount ?? 0) > 0 ? (
              <DetailRow
                label="Fee"
                value={formatMoney(Number(expense.fee_amount))}
                colors={colors}
              />
            ) : null}
            <View style={[styles.row, { borderBottomWidth: 0 }]}>
              <Text
                style={resolveAppTextStyle({
                  color: colors.textMuted,
                  fontSize: 13,
                  fontWeight: '600',
                })}>
                Amount
              </Text>
              <View style={{ marginTop: 6 }}>
                <MoneyFigure
                  amount={displayedTxAmount(expense)}
                  symbol={symbol}
                  color={amountColor}
                  size={26}
                  prefix={amountPrefix}
                />
              </View>
            </View>
          </View>

          {receiptUri ? (
            <Pressable
              onPress={() => setZoomOpen(true)}
              style={[
                styles.receiptCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <View style={styles.receiptHead}>
                <Text
                  style={resolveAppTextStyle({
                    color: colors.text,
                    fontWeight: '800',
                    fontSize: 15,
                  })}>
                  Receipt
                </Text>
                <Text
                  style={resolveAppTextStyle({
                    color: colors.primary,
                    fontWeight: '700',
                    fontSize: 12,
                  })}>
                  Tap to zoom
                </Text>
              </View>
              <Image source={{ uri: receiptUri }} style={styles.receipt} resizeMode="cover" />
            </Pressable>
          ) : receiptOffline ? (
            <View
              style={[
                styles.receiptCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                Receipt attached
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 4 }}>
                Connect to the internet to load the cloud receipt image.
              </Text>
            </View>
          ) : null}

          {accountArchived ? (
            <Text style={{ color: colors.textMuted, fontSize: 13, marginBottom: 12, lineHeight: 19 }}>
              This account is archived. Restore it from the Wallet tab to edit or delete this
              transaction.
            </Text>
          ) : null}

          <ErrorText message={error} />

          {loanTx && expense.loan_id ? (
            <>
              <PrimaryButton
                label="Manage loan"
                onPress={() =>
                  router.push({
                    pathname: '/loan-form',
                    params: { id: expense.loan_id!, mode: 'edit' },
                  })
                }
                gradient
              />
              <View style={{ height: 8 }} />
              <PrimaryButton label="Go back" onPress={() => safeGoBack()} variant="ghost" />
            </>
          ) : (
            <>
              {canEdit ? (
                <>
                  <PrimaryButton
                    label="Edit"
                    onPress={() => router.push(transactionEditScreen(expense))}
                    gradient
                  />
                  <View style={{ height: 8 }} />
                </>
              ) : null}
              {canDelete ? (
                <PrimaryButton
                  label="Delete"
                  onPress={onDelete}
                  loading={deleting}
                  variant="danger"
                />
              ) : (
                <PrimaryButton label="Go back" onPress={() => safeGoBack()} variant="ghost" />
              )}
            </>
          )}
        </View>
      </ScrollView>

      <Modal
        visible={zoomOpen && Boolean(receiptUri)}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setZoomOpen(false)}>
        <View style={styles.zoomBackdrop}>
          <Pressable style={styles.zoomClose} onPress={() => setZoomOpen(false)} hitSlop={12}>
            <FontAwesome name="times" size={20} color="#fff" />
          </Pressable>
          {receiptUri ? (
            <Image source={{ uri: receiptUri }} style={styles.zoomImage} resizeMode="contain" />
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  body: { paddingHorizontal: 16, marginTop: -14 },
  heroAmount: { marginTop: 16 },
  card: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    marginBottom: 14,
    overflow: 'hidden',
  },
  accentBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
  },
  row: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingLeft: 8,
  },
  receiptCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    marginBottom: 14,
  },
  receiptHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  receipt: {
    width: '100%',
    height: 220,
    borderRadius: 14,
  },
  zoomBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  zoomClose: {
    position: 'absolute',
    top: 48,
    right: 20,
    zIndex: 10,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomImage: {
    width: '100%',
    height: '82%',
  },
});
