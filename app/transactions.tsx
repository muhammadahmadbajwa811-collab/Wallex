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
import { APP_FONT_FAMILY } from '@/constants/Typography';
import { listAccounts, savingsFlagMap } from '@/lib/accounts';
import { useCurrency } from '@/lib/currency';
import {
  displayedTxAmount,
  formatTransactionDescription,
  formatTransactionTitle,
  isLoanLedgerTx,
  listExpenses,
  listExpensesInRange,
  matchesAccount,
  transactionScreen,
} from '@/lib/expenses';
import { useLanguage } from '@/lib/i18n';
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

/** Full transaction list (Home / Stats "View all"), honoring optional Stats filters. */
export default function TransactionsScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { symbol } = useCurrency();
  const { t } = useLanguage();
  const params = useLocalSearchParams<{
    startDate?: string | string[];
    endDate?: string | string[];
    accountId?: string | string[];
    category?: string | string[];
    periodLabel?: string | string[];
  }>();

  const startDate = paramString(params.startDate);
  const endDate = paramString(params.endDate);
  const accountId = paramString(params.accountId);
  const category = paramString(params.category);
  const periodLabel = paramString(params.periodLabel);

  useFocusedStatusBar('light');

  const [rows, setRows] = useState<Expense[]>([]);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [rawTx, accounts] = await Promise.all([
        startDate && endDate ? listExpensesInRange(startDate, endDate) : listExpenses(500),
        listAccounts(true),
      ]);
      let filtered = rawTx;
      if (accountId) filtered = filtered.filter((tx) => matchesAccount(tx, accountId));
      if (category) filtered = filtered.filter((tx) => tx.category === category);
      setRows(filtered);
      setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
      setSavingsIds(savingsFlagMap(accounts));
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [startDate, endDate, accountId, category]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (loading) return <LoadingView />;

  const heroSub = [periodLabel, category, accountId ? accountNames[accountId] : null]
    .filter(Boolean)
    .join(' · ') || t('stats.subtitle');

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
          subtitle={heroSub}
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
              const moneyIn = isIncome || (isLoanLedgerTx(tx) && isLoanMoneyInCategory(tx.category));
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
                    prefix={isTransfer ? '↔ ' : moneyIn ? '+ ' : '- '}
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
