import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Stack, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { AppText } from '@/components/AppText';
import { CalendarField } from '@/components/CalendarField';
import { ErrorText, Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { listAccounts } from '@/lib/accounts';
import { searchExpenses, toDateInputValue, transactionScreen, formatTransactionTitle } from '@/lib/expenses';
import { listLoans } from '@/lib/loans';
import { friendlyDbError } from '@/lib/profiles';
import { useCategoryOptions } from '@/lib/useCategories';
import type { Expense, Loan, TxType } from '@/types/expense';

const YEAR_START = toDateInputValue(new Date(new Date().getFullYear(), 0, 1));

const TYPE_OPTIONS: { key: TxType | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'expense', label: 'Expense' },
  { key: 'income', label: 'Income' },
  { key: 'transfer', label: 'Transfer' },
  { key: 'loan', label: 'Loan' },
];

type Suggestion =
  | { kind: 'tx'; id: string; title: string; subtitle: string; expense: Expense }
  | { kind: 'loan'; id: string; title: string; subtitle: string; loan: Loan };

export default function SearchScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const categoryOptions = useCategoryOptions('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | undefined>();
  const [type, setType] = useState<TxType | 'all'>('all');
  const [startDate, setStartDate] = useState(YEAR_START);
  const [endDate, setEndDate] = useState(toDateInputValue(new Date()));
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestId = useRef(0);

  const loadSuggestions = useCallback(
    async (text: string) => {
      const needle = text.trim();
      if (needle.length < 1) {
        setSuggestions([]);
        setSuggesting(false);
        return;
      }
      const id = ++requestId.current;
      setSuggesting(true);
      try {
        const [rows, loans, accounts] = await Promise.all([
          searchExpenses({
            query: needle,
            category,
            type,
            startDate: startDate || undefined,
            endDate: endDate || undefined,
          }),
          listLoans().catch(() => [] as Loan[]),
          listAccounts(true).catch(() => []),
        ]);
        if (id !== requestId.current) return;
        const names = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
        const q = needle.toLowerCase();
        const loanHits =
          type === 'all' || type === 'loan'
            ? loans
                .filter(
                  (l) =>
                    l.person_name.toLowerCase().includes(q) ||
                    (l.note ?? '').toLowerCase().includes(q)
                )
                .slice(0, 4)
            : [];
        const next: Suggestion[] = [
          ...loanHits.map((loan) => ({
            kind: 'loan' as const,
            id: loan.id,
            title: loan.person_name,
            subtitle: loan.direction === 'lent' ? 'Loan · owed to me' : 'Loan · I owe',
            loan,
          })),
          ...rows.slice(0, 8).map((expense) => ({
            kind: 'tx' as const,
            id: expense.id,
            title: formatTransactionTitle(expense, names),
            subtitle: [
              expense.category,
              expense.spent_at,
              expense.account_id ? names[expense.account_id] : null,
            ]
              .filter(Boolean)
              .join(' · '),
            expense,
          })),
        ].slice(0, 10);
        setSuggestions(next);
        setError(null);
      } catch (err) {
        if (id !== requestId.current) return;
        setSuggestions([]);
        setError(friendlyDbError(err));
      } finally {
        if (id === requestId.current) setSuggesting(false);
      }
    },
    [category, type, startDate, endDate]
  );

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void loadSuggestions(query);
    }, 280);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, loadSuggestions]);

  function openResults() {
    router.push({
      pathname: '/search-results' as never,
      params: {
        q: query.trim(),
        category: category ?? '',
        type,
        startDate,
        endDate,
      },
    });
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Search' }} />
      <ScrollView
        style={[styles.container, { backgroundColor: colors.background }]}
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="none"
        nestedScrollEnabled
        contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={styles.filters}>
          <Label>Search</Label>
          <View style={{ position: 'relative', zIndex: 20 }}>
            <Field
              value={query}
              onChangeText={setQuery}
              placeholder="Category, note, name, bank, or amount"
              returnKeyType="search"
              onSubmitEditing={openResults}
              autoCorrect={false}
            />
            {(suggesting || suggestions.length > 0) && query.trim().length > 0 ? (
              <View
                style={[
                  styles.dropdown,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}>
                {suggesting ? (
                  <View style={styles.dropRow}>
                    <ActivityIndicator color={colors.primary} size="small" />
                    <AppText style={{ color: colors.textMuted, marginLeft: 10, fontWeight: '500' }}>
                      Searching…
                    </AppText>
                  </View>
                ) : (
                  suggestions.map((item) => (
                    <Pressable
                      key={`${item.kind}-${item.id}`}
                      onPress={() => {
                        setSuggestions([]);
                        if (item.kind === 'loan') {
                          router.push({
                            pathname: '/loan-form',
                            params: { id: item.loan.id, mode: 'edit' },
                          });
                          return;
                        }
                        router.push(transactionScreen(item.expense));
                      }}
                      style={[styles.dropRow, { borderBottomColor: colors.border }]}>
                      <FontAwesome
                        name={item.kind === 'loan' ? 'handshake-o' : 'search'}
                        size={13}
                        color={colors.primary}
                        style={{ marginRight: 10, marginTop: 2 }}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <AppText
                          style={{
                            color: colors.text,
                            fontWeight: '700',
                            fontSize: 14,
                            letterSpacing: -0.1,
                          }}
                          numberOfLines={1}>
                          {item.title}
                        </AppText>
                        <AppText
                          style={{
                            color: colors.textMuted,
                            fontSize: 12,
                            marginTop: 2,
                            fontWeight: '500',
                          }}
                          numberOfLines={1}>
                          {item.subtitle}
                        </AppText>
                      </View>
                    </Pressable>
                  ))
                )}
                {!suggesting && suggestions.length === 0 ? (
                  <AppText style={[styles.dropEmpty, { color: colors.textMuted }]}>
                    No quick matches
                  </AppText>
                ) : null}
              </View>
            ) : null}
          </View>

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
                  <AppText
                    style={{
                      color: active ? '#fff' : colors.text,
                      fontSize: 13,
                      fontWeight: '700',
                    }}>
                    {opt.label}
                  </AppText>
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
              <AppText style={{ color: !category ? '#fff' : colors.text, fontSize: 13, fontWeight: '700' }}>
                Any
              </AppText>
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
                  <AppText style={{ color: active ? '#fff' : colors.text, fontSize: 13, fontWeight: '600' }}>
                    {cat}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <CalendarField
            value={startDate}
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

          <PrimaryButton label="Search" onPress={openResults} gradient />
          <ErrorText message={error} />
          <AppText style={{ color: colors.textMuted, marginTop: 8, fontSize: 12, lineHeight: 18, fontWeight: '500' }}>
            Tip: start typing for quick matches. Tap a result for details, or Search for the full list.
          </AppText>
        </View>
      </ScrollView>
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
  dropdown: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '100%',
    marginTop: 6,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  dropRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dropEmpty: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 13,
  },
});
