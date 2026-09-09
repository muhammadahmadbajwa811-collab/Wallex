import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { ExpenseListItem } from '@/components/ExpenseListItem';
import { ScreenHero } from '@/components/ScreenHero';
import { EmptyState, ErrorText, LoadingView } from '@/components/ui';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts } from '@/lib/accounts';
import { searchExpenses, transactionScreen } from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { paramString } from '@/lib/uiFeedback';
import type { Expense, TxType } from '@/types/expense';

export default function SearchResultsScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const params = useLocalSearchParams<{
    q?: string | string[];
    category?: string | string[];
    type?: string | string[];
    startDate?: string | string[];
    endDate?: string | string[];
  }>();

  const q = paramString(params.q) ?? '';
  const category = paramString(params.category) || undefined;
  const typeRaw = paramString(params.type) ?? 'all';
  const type = (typeRaw as TxType | 'all') || 'all';
  const startDate = paramString(params.startDate) || undefined;
  const endDate = paramString(params.endDate) || undefined;

  const [rows, setRows] = useState<Expense[]>([]);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [expenses, accounts] = await Promise.all([
        searchExpenses({
          query: q,
          category,
          type,
          startDate,
          endDate,
        }),
        listAccounts(true).catch(() => []),
      ]);
      setRows(expenses);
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

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  if (loading) return <LoadingView />;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: 'Results' }} />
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
              showBack
            />
            <View style={styles.body}>
              <Text
                style={resolveAppTextStyle({
                  color: colors.textMuted,
                  fontSize: 13,
                  fontWeight: '600',
                  marginBottom: 12,
                })}>
                {rows.length} transaction{rows.length === 1 ? '' : 's'}
              </Text>
              <ErrorText message={error} />
            </View>
          </>
        }
        ListEmptyComponent={
          <View style={styles.body}>
            <EmptyState title="No matches" body="Try a different search or widen the date range." />
          </View>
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
});
