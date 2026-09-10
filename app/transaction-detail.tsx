import { format, parseISO } from 'date-fns';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MoneyFigure } from '@/components/MoneyFigure';
import { ScreenHero } from '@/components/ScreenHero';
import { ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import { getCategoryColor, isLoanLedgerCategory, isLoanMoneyInCategory } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts } from '@/lib/accounts';
import { useCurrency } from '@/lib/currency';
import {
  deleteExpense,
  displayedTxAmount,
  formatTransactionDescription,
  getExpense,
  transactionEditScreen,
} from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { isLocalReceiptPath, receiptDisplayUri } from '@/lib/receipts';
import { confirmAction, paramString, safeGoBack, showMessage } from '@/lib/uiFeedback';
import { supabase } from '@/lib/supabase';
import type { Expense } from '@/types/expense';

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
      <Text style={resolveAppTextStyle({ color: colors.textMuted, fontSize: 13, fontWeight: '600' })}>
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
  const { symbol } = useCurrency();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = paramString(params.id);

  const [expense, setExpense] = useState<Expense | null>(null);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [receiptUri, setReceiptUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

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
      setSavingsIds(
        Object.fromEntries(accounts.filter((a) => a.is_savings).map((a) => [a.id, true]))
      );

      if (row.receipt_path) {
        if (isLocalReceiptPath(row.receipt_path)) {
          setReceiptUri(receiptDisplayUri(row.receipt_path));
        } else {
          const { data } = await supabase.storage
            .from('receipts')
            .createSignedUrl(row.receipt_path, 60 * 60);
          setReceiptUri(data?.signedUrl ?? null);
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
    if (!expense) return;
    const ok = await confirmAction('Delete transaction', 'Remove this transaction permanently?');
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteExpense(expense.id);
      showMessage('Deleted', 'Transaction removed.');
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingView />;

  if (!expense) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Stack.Screen options={{ title: 'Transaction' }} />
        <ScreenHero title="Transaction" subtitle="Details" compact showBack />
        <View style={styles.body}>
          <ErrorText message={error ?? 'Transaction not found.'} />
          <PrimaryButton label="Go back" onPress={() => safeGoBack()} variant="ghost" />
        </View>
      </View>
    );
  }

  const txType = expense.type ?? 'expense';
  const loanTx = txType === 'loan' || isLoanLedgerCategory(expense.category);
  const moneyIn = txType === 'income' || (loanTx && isLoanMoneyInCategory(expense.category));
  const amountColor =
    moneyIn ? colors.success : txType === 'transfer' ? colors.textMuted : colors.danger;
  const typeLabel =
    txType === 'income'
      ? 'Income'
      : txType === 'transfer'
        ? 'Transfer'
        : loanTx
          ? 'Loan'
          : 'Expense';
  const description = formatTransactionDescription(expense, accountNames, savingsIds);
  const accent = getCategoryColor(expense.category);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: 'Transaction' }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 48 }}>
        <ScreenHero title={typeLabel} subtitle={expense.category} compact showBack>
          <View style={styles.heroAmount}>
            <MoneyFigure
              amount={displayedTxAmount(expense)}
              symbol={symbol}
              color="#fff"
              size={36}
              prefix={moneyIn ? '+' : txType === 'transfer' ? '' : ''}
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
              value={`${format(parseISO(expense.spent_at), 'EEE, MMM d, yyyy')}${
                expense.spent_time ? ` · ${expense.spent_time.slice(0, 5)}` : ''
              }`}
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
                value={`${symbol} ${Number(expense.fee_amount).toLocaleString()}`}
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
                  prefix={moneyIn ? '+' : ''}
                />
              </View>
            </View>
          </View>

          {receiptUri ? (
            <View
              style={[
                styles.receiptCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <Text
                style={resolveAppTextStyle({
                  color: colors.text,
                  fontWeight: '800',
                  fontSize: 15,
                  marginBottom: 10,
                })}>
                Receipt
              </Text>
              <Image source={{ uri: receiptUri }} style={styles.receipt} resizeMode="cover" />
            </View>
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
              <PrimaryButton
                label="Edit"
                onPress={() => router.push(transactionEditScreen(expense))}
                gradient
              />
              <View style={{ height: 8 }} />
              <PrimaryButton
                label="Delete"
                onPress={onDelete}
                loading={deleting}
                variant="danger"
              />
            </>
          )}
        </View>
      </ScrollView>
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
  receipt: {
    width: '100%',
    height: 220,
    borderRadius: 14,
  },
});
