import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { ExpenseListItem } from '@/components/ExpenseListItem';
import { MoneyFigure } from '@/components/MoneyFigure';
import { ScreenHero } from '@/components/ScreenHero';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { listAccounts } from '@/lib/accounts';
import { useCurrency } from '@/lib/currency';
import { searchExpenses, transactionScreen } from '@/lib/expenses';
import { listLoans, loanTotalDue } from '@/lib/loans';
import { friendlyDbError } from '@/lib/profiles';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { paramString } from '@/lib/uiFeedback';
import type { Expense, Loan, TxType } from '@/types/expense';

export default function SearchResultsScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { symbol } = useCurrency();
  const params = useLocalSearchParams<{
    q?: string | string[];
    category?: string | string[];
    type?: string | string[];
    startDate?: string | string[];
    endDate?: string | string[];
  }>();

  useFocusedStatusBar('light');

  const q = paramString(params.q) ?? '';
  const category = paramString(params.category) || undefined;
  const typeRaw = paramString(params.type) ?? 'all';
  const type = (typeRaw as TxType | 'all') || 'all';
  const startDate = paramString(params.startDate) || undefined;
  const endDate = paramString(params.endDate) || undefined;

  const [rows, setRows] = useState<Expense[]>([]);
  const [matchingLoans, setMatchingLoans] = useState<Loan[]>([]);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [expenses, loans, accounts] = await Promise.all([
        searchExpenses({
          query: q,
          category,
          type,
          startDate,
          endDate,
        }),
        type === 'all' || type === 'loan' ? listLoans().catch(() => [] as Loan[]) : Promise.resolve([]),
        listAccounts(true).catch(() => []),
      ]);
      const needle = q.trim().toLowerCase();
      const filteredLoans = !category
        ? loans.filter((l) => {
            if (startDate && l.originated_at < startDate) return false;
            if (endDate && l.originated_at > endDate) return false;
            if (!needle) return type === 'loan';
            return (
              l.person_name.toLowerCase().includes(needle) ||
              (l.note ?? '').toLowerCase().includes(needle) ||
              String(l.amount).includes(needle.replace(/[,\s]+/g, ''))
            );
          })
        : [];
      setRows(expenses);
      setMatchingLoans(filteredLoans);
      setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
      setSavingsIds(
        Object.fromEntries(accounts.filter((a) => a.is_savings).map((a) => [a.id, true]))
      );
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
    }
  }, [q, category, type, startDate, endDate]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (loading) return <LoadingView />;

  const totalMatches = rows.length + matchingLoans.length;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: 'Results', headerShown: false }} />
      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <>
            <ScreenHero
              title="Results"
              subtitle={q ? `Matches for “${q}”` : 'Filtered transactions'}
              compact
              showBack>
              <Text style={styles.countInBanner}>
                {totalMatches} match{totalMatches === 1 ? '' : 'es'}
              </Text>
            </ScreenHero>
            <View style={styles.body}>
              <ErrorText message={error} />
              {matchingLoans.length > 0 ? (
                <View style={styles.loanSection}>
                  <Text style={[styles.sectionHeading, { color: colors.text }]}>
                    Loans ({matchingLoans.length})
                  </Text>
                  {matchingLoans.map((loan) => (
                    <Pressable
                      key={loan.id}
                      onPress={() =>
                        router.push({
                          pathname: '/loan-form',
                          params: { id: loan.id, mode: 'edit' },
                        })
                      }
                      style={[
                        styles.loanRow,
                        { backgroundColor: colors.card, borderColor: colors.border },
                      ]}>
                      <View
                        style={[styles.loanIcon, { backgroundColor: colors.primarySoft }]}>
                        <FontAwesome name="handshake-o" size={16} color={colors.primary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>
                          {loan.person_name}
                        </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                          {loan.direction === 'lent' ? 'Owed to me' : 'I owe'} ·{' '}
                          {loan.status === 'paid' ? 'Settled' : 'Open'} · {loan.originated_at}
                        </Text>
                      </View>
                      <MoneyFigure
                        amount={loan.status === 'paid' ? loan.amount : loanTotalDue(loan)}
                        symbol={symbol}
                        color={loan.direction === 'lent' ? colors.success : colors.danger}
                        size={14}
                      />
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {rows.length > 0 && matchingLoans.length > 0 ? (
                <Text style={[styles.sectionHeading, { color: colors.text, marginBottom: 8 }]}>
                  Transactions ({rows.length})
                </Text>
              ) : null}
            </View>
          </>
        }
        ListEmptyComponent={
          matchingLoans.length === 0 ? (
            <View style={styles.body}>
              <EmptyState
                title="No matches"
                body="Try a different search or widen the date range."
              />
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <View style={styles.bodyPad}>
            <ExpenseListItem
              expense={item}
              accountNames={accountNames}
              savingsIds={savingsIds}
              onPress={() => router.push(transactionScreen(item))}
            />
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: { paddingBottom: 40 },
  body: { paddingHorizontal: 16, marginTop: -8 },
  bodyPad: { paddingHorizontal: 16 },
  countInBanner: resolveAppTextStyle({
    color: 'rgba(255,255,255,0.95)',
    marginTop: 12,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.1,
  }),
  loanSection: { marginBottom: 14, gap: 8 },
  sectionHeading: { fontSize: 15, fontWeight: '800', marginBottom: 4 },
  loanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  loanIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
