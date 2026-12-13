import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format, parseISO } from 'date-fns';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MoneyFigure } from '@/components/MoneyFigure';
import { ScreenHero } from '@/components/ScreenHero';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import {
  getCategoryColor,
  getCategoryIcon,
  isLoanMoneyInCategory,
} from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { listAccounts, roundMoney, savingsFlagMap } from '@/lib/accounts';
import { useCurrency } from '@/lib/currency';
import {
  displayedTxAmount,
  feeAmountOf,
  formatTransactionDescription,
  isLoanLedgerTx,
  listExpensesForAccount,
  transactionScreen,
} from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { paramString } from '@/lib/uiFeedback';
import type { Expense } from '@/types/expense';

function formatClock12(hhmm?: string | null) {
  if (!hhmm) return '';
  const [hRaw, mRaw] = hhmm.slice(0, 5).split(':');
  const h = Number(hRaw);
  if (!Number.isFinite(h)) return hhmm.slice(0, 5);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mRaw ?? '00'} ${ampm}`;
}

function whenLabel(tx: Expense) {
  try {
    const parsed = parseISO(tx.spent_at);
    const datePart = Number.isNaN(parsed.getTime()) ? tx.spent_at : format(parsed, 'MMM d, yyyy');
    const timePart = formatClock12(tx.spent_time);
    return timePart ? `${datePart} · ${timePart}` : datePart;
  } catch {
    return tx.spent_at;
  }
}

/** Full activity list for the card currently shown on Wallet. */
export default function AccountActivityScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { symbol } = useCurrency();
  const params = useLocalSearchParams<{
    accountId?: string | string[];
    name?: string | string[];
  }>();
  const accountId = paramString(params.accountId);
  const titleName = paramString(params.name);

  useFocusedStatusBar('light');

  const [rows, setRows] = useState<Expense[]>([]);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountId) {
      setError('Missing account.');
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const [tx, accounts] = await Promise.all([
        listExpensesForAccount(accountId, 200),
        listAccounts(true),
      ]);
      setRows(tx);
      setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
      setSavingsIds(savingsFlagMap(accounts));
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accountId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (loading) return <LoadingView />;

  return (
    <>
      <Stack.Screen options={{ title: 'Activity', headerShown: false }} />
      <ScrollView
        style={[styles.container, { backgroundColor: colors.background }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={colors.primary}
          />
        }>
        <ScreenHero
          title={titleName || 'Activity'}
          subtitle="Transactions on this card"
          compact
          showBack
          right={
            <Pressable
              onPress={() => router.push('/search')}
              accessibilityRole="button"
              accessibilityLabel="Search"
              style={styles.searchBtn}>
              <FontAwesome name="search" size={16} color="#fff" />
            </Pressable>
          }
        />
        <View style={styles.inner}>
          <ErrorText message={error} />
          {rows.length === 0 ? (
            <EmptyState
              icon="list"
              title="No activity yet"
              body="Transactions for this account will show up here."
            />
          ) : (
            rows.map((tx, index) => {
              const isIncome = tx.type === 'income';
              const isTransfer = tx.type === 'transfer';
              const transferIn = isTransfer && tx.to_account_id === accountId;
              const transferOut = isTransfer && tx.account_id === accountId && Boolean(tx.to_account_id);
              const moneyIn =
                isIncome ||
                transferIn ||
                (isLoanLedgerTx(tx) && isLoanMoneyInCategory(tx.category));
              const displayAmt = transferOut
                ? roundMoney(Number(tx.amount) + feeAmountOf(tx))
                : displayedTxAmount(tx);
              const prefix = transferIn
                ? '+ '
                : transferOut
                  ? '- '
                  : isTransfer
                    ? ''
                    : moneyIn
                      ? '+ '
                      : '- ';
              const amountColor = moneyIn
                ? colors.success
                : transferOut || !isTransfer
                  ? colors.danger
                  : colors.textMuted;
              const catColor = getCategoryColor(tx.category);
              return (
                <Pressable
                  key={tx.id}
                  onPress={() => router.push(transactionScreen(tx))}
                  style={[
                    styles.row,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      marginBottom: index < rows.length - 1 ? 10 : 0,
                    },
                  ]}>
                  <View style={[styles.icon, { backgroundColor: catColor + '22' }]}>
                    <FontAwesome name={getCategoryIcon(tx.category)} size={14} color={catColor} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontWeight: '700' }} numberOfLines={2}>
                      {formatTransactionDescription(tx, accountNames, savingsIds)}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                      {whenLabel(tx)}
                    </Text>
                  </View>
                  <MoneyFigure
                    amount={displayAmt}
                    symbol={symbol}
                    color={amountColor}
                    size={14}
                    prefix={prefix}
                  />
                </Pressable>
              );
            })
          )}
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40, marginTop: -8 },
  searchBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
