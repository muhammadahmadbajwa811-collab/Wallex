import { format, parseISO } from 'date-fns';
import { StyleSheet, Text, View } from 'react-native';

import { BouncePressable } from '@/components/Motion';
import { getCategoryColor, isLoanLedgerCategory, isLoanMoneyInCategory } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useCurrency } from '@/lib/currency';
import { formatTransactionDescription, displayedTxAmount } from '@/lib/expenses';
import type { Expense } from '@/types/expense';

export function ExpenseListItem({
  expense,
  onPress,
  accountNames = {},
  savingsIds = {},
}: {
  expense: Expense;
  onPress: () => void;
  accountNames?: Record<string, string>;
  savingsIds?: Record<string, boolean>;
}) {
  const colors = Colors[useColorScheme()];
  const { formatMoney } = useCurrency();
  const txType = expense.type ?? 'expense';
  const loanTx = txType === 'loan' || isLoanLedgerCategory(expense.category);
  const moneyIn = txType === 'income' || (loanTx && isLoanMoneyInCategory(expense.category));
  const accent =
    txType === 'transfer' ? colors.textMuted : getCategoryColor(expense.category);

  const amountColor =
    moneyIn ? colors.success : txType === 'transfer' ? colors.textMuted : colors.danger;

  const prefix = moneyIn ? '+' : txType === 'transfer' ? '↔ ' : loanTx ? '− ' : '';
  const subtitle = formatTransactionDescription(expense, accountNames, savingsIds);

  return (
    <BouncePressable
      onPress={onPress}
      style={[
        styles.row,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          opacity: txType === 'transfer' ? 0.92 : 1,
        },
      ]}>
      <View style={[styles.dot, { backgroundColor: accent }]} />
      <View style={styles.meta}>
        <Text
          style={[
            styles.category,
            { color: txType === 'transfer' ? colors.textMuted : colors.text },
          ]}>
          {expense.category}
          {txType === 'income' ? ' · Income' : txType === 'transfer' ? ' · Transfer' : loanTx ? ' · Loan' : ''}
        </Text>
        <Text style={[styles.note, { color: colors.textMuted }]} numberOfLines={2}>
          {subtitle}
        </Text>
      </View>
      <View style={styles.right}>
        <Text style={[styles.amount, { color: amountColor }]}>
          {prefix}
          {formatMoney(displayedTxAmount(expense))}
        </Text>
        <Text style={[styles.date, { color: colors.textMuted }]}>
          {format(parseISO(expense.spent_at), 'MMM d')}
          {expense.spent_time ? ` · ${expense.spent_time.slice(0, 5)}` : ''}
        </Text>
      </View>
    </BouncePressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 10,
    gap: 12,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  meta: {
    flex: 1,
  },
  category: {
    fontSize: 16,
    fontWeight: '600',
  },
  note: {
    fontSize: 13,
    marginTop: 2,
  },
  right: {
    alignItems: 'flex-end',
  },
  amount: {
    fontSize: 16,
    fontWeight: '700',
  },
  date: {
    fontSize: 12,
    marginTop: 2,
  },
});
