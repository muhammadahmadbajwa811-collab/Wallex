import FontAwesome from '@expo/vector-icons/FontAwesome';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { Stack, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { MoneyFigure } from '@/components/MoneyFigure';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { ScreenHero } from '@/components/ScreenHero';
import { getCategoryColor, getCategoryIcon, isLoanMoneyInCategory } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { APP_FONT_FAMILY } from '@/constants/Typography';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts, savingsFlagMap } from '@/lib/accounts';
import { useCurrency } from '@/lib/currency';
import {
  displayedTxAmount,
  formatTransactionDescription,
  formatTransactionTitle,
  listExpenses,
  transactionScreen,
} from '@/lib/expenses';
import { useLanguage } from '@/lib/i18n';
import { friendlyDbError } from '@/lib/profiles';
import type { Expense } from '@/types/expense';

function whenLabel(tx: Expense) {
  try {
    const iso = tx.created_at || `${tx.spent_at}T12:00:00`;
    return formatDistanceToNow(parseISO(iso), { addSuffix: true })
      .replace('about ', '')
      .replace(' minutes', 'm')
      .replace(' minute', 'm')
      .replace(' hours', 'h')
      .replace(' hour', 'h')
      .replace(' days', 'd')
      .replace(' day', 'd');
  } catch {
    return tx.spent_at;
  }
}

/** Full transaction list (Home / Stats “View all”), same pattern as Wallet activity. */
export default function TransactionsScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { symbol } = useCurrency();
  const { t } = useLanguage();

  const [rows, setRows] = useState<Expense[]>([]);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [tx, accounts] = await Promise.all([listExpenses(250), listAccounts(true)]);
      setRows(tx);
      setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
      setSavingsIds(savingsFlagMap(accounts));
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (loading) return <LoadingView />;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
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
          title={t('stats.transactions')}
          subtitle={t('stats.subtitle')}
          compact
          showBack
          right={
            <Pressable
              onPress={() => router.push('/search')}
              accessibilityRole="button"
              accessibilityLabel={t('settings.search')}
              style={[styles.searchBtn, { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
              <FontAwesome name="search" size={16} color="#fff" />
            </Pressable>
          }
        />
        <View style={styles.inner}>
          <ErrorText message={error} />
          {rows.length === 0 ? (
            <EmptyState
              icon="list"
              title={t('stats.empty.transactionsTitle')}
              body={t('stats.empty.transactionsBody')}
            />
          ) : (
            rows.map((tx, index) => {
              const isIncome = tx.type === 'income';
              const isTransfer = tx.type === 'transfer';
              const moneyIn = isIncome || isLoanMoneyInCategory(tx.category);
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
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      style={{ color: colors.text, fontWeight: '700', fontFamily: APP_FONT_FAMILY }}
                      numberOfLines={1}>
                      {formatTransactionTitle(tx, accountNames, savingsIds)}
                    </Text>
                    <Text
                      style={{
                        color: colors.textMuted,
                        fontSize: 12,
                        marginTop: 2,
                        fontFamily: APP_FONT_FAMILY,
                      }}
                      numberOfLines={1}>
                      {formatTransactionDescription(tx, accountNames, savingsIds)}
                    </Text>
                    <Text
                      style={{
                        color: colors.textMuted,
                        fontSize: 12,
                        marginTop: 2,
                        fontFamily: APP_FONT_FAMILY,
                      }}>
                      {whenLabel(tx)}
                    </Text>
                  </View>
                  <MoneyFigure
                    amount={displayedTxAmount(tx)}
                    symbol={symbol}
                    color={moneyIn ? colors.success : isTransfer ? colors.textMuted : colors.danger}
                    size={14}
                    prefix={isTransfer ? '' : moneyIn ? '+ ' : '- '}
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
