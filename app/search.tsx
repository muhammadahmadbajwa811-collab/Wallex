import { Stack, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { CalendarField } from '@/components/CalendarField';
import { ExpenseListItem } from '@/components/ExpenseListItem';
import { ErrorText, Field, Label, LoadingView } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts, savingsFlagMap } from '@/lib/accounts';
import { searchExpenses, toDateInputValue } from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { useCategoryOptions } from '@/lib/useCategories';
import type { Expense, TxType } from '@/types/expense';

const TYPE_OPTIONS: { key: TxType | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'expense', label: 'Expense' },
  { key: 'income', label: 'Income' },
  { key: 'transfer', label: 'Transfer' },
];

export default function SearchScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const categoryOptions = useCategoryOptions('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | undefined>();
  const [type, setType] = useState<TxType | 'all'>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState(toDateInputValue(new Date()));
  const [results, setResults] = useState<Expense[]>([]);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  const [savingsIds, setSavingsIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  const runSearch = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const [rows, accounts] = await Promise.all([
        searchExpenses({
          query,
          category,
          type,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
        }),
        listAccounts(true).catch(() => []),
      ]);
      setResults(rows);
      setAccountNames(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
      setSavingsIds(savingsFlagMap(accounts));
    } catch (err) {
      setError(friendlyDbError(err));
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, [query, category, type, startDate, endDate]);

  return (
    <>
      <Stack.Screen options={{ title: 'Search' }} />
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.filters}>
          <Label>Search</Label>
          <Field
            value={query}
            onChangeText={setQuery}
            placeholder="Category, note, name, bank, or amount"
            returnKeyType="search"
            onSubmitEditing={runSearch}
          />

          <Label>Type</Label>
          <View style={styles.chipRow}>
            {TYPE_OPTIONS.map((opt) => {
              const active = type === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => setType(opt.key)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontSize: 13, fontWeight: '600' }}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Label>Category filter</Label>
          <View style={styles.chipRow}>
            <Pressable
              onPress={() => setCategory(undefined)}
              style={[
                styles.chip,
                {
                  backgroundColor: !category ? colors.primary : colors.card,
                  borderColor: !category ? colors.primary : colors.border,
                },
              ]}>
              <Text style={{ color: !category ? '#fff' : colors.text, fontSize: 13 }}>Any</Text>
            </Pressable>
            {categoryOptions.map((cat) => {
              const active = category === cat;
              return (
                <Pressable
                  key={cat}
                  onPress={() => setCategory(cat)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontSize: 13 }}>{cat}</Text>
                </Pressable>
              );
            })}
          </View>

          <CalendarField
            value={startDate || toDateInputValue(new Date(new Date().getFullYear(), 0, 1))}
            onChange={setStartDate}
            label="From date"
            maxDate={toDateInputValue(new Date())}
          />
          <CalendarField
            value={endDate}
            onChange={setEndDate}
            label="To date"
            maxDate={toDateInputValue(new Date())}
          />

          <Pressable
            onPress={runSearch}
            style={[styles.searchBtn, { backgroundColor: colors.primary }]}>
            <Text style={styles.searchBtnText}>{loading ? 'Searching…' : 'Search'}</Text>
          </Pressable>

          <ErrorText message={error} />
        </View>

        {loading ? (
          <LoadingView />
        ) : (
          <FlatList
            data={results}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              searched ? (
                <Text style={[styles.empty, { color: colors.textMuted }]}>No results found.</Text>
              ) : null
            }
            renderItem={({ item }) => (
              <ExpenseListItem
                expense={item}
                accountNames={accountNames}
                savingsIds={savingsIds}
                onPress={() =>
                  router.push({ pathname: '/expense-form', params: { id: item.id } })
                }
              />
            )}
          />
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  filters: { padding: 20, paddingBottom: 8 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 8,
  },
  searchBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  list: { padding: 20, paddingTop: 0, paddingBottom: 40 },
  empty: { textAlign: 'center', paddingVertical: 24 },
});
