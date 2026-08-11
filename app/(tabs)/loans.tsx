import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { EmptyState, ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { listLoans, loanTotals } from '@/lib/loans';
import { useCurrency } from '@/lib/currency';
import { friendlyDbError } from '@/lib/profiles';
import { confirmAction } from '@/lib/uiFeedback';
import type { Loan } from '@/types/expense';

type Section = 'lent' | 'borrowed';

export default function LoansScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { formatMoney } = useCurrency();
  const [loans, setLoans] = useState<Loan[]>([]);
  const [section, setSection] = useState<Section>('lent');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const data = await listLoans();
      setLoans(data);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load])
  );

  const totals = loanTotals(loans);
  const filtered = useMemo(
    () => loans.filter((l) => l.direction === section && l.status !== 'paid'),
    [loans, section]
  );

  async function onLoanPress(loan: Loan) {
    const ok = await confirmAction(
      loan.person_name,
      `Remaining: ${formatMoney(loan.remaining)}\n\nRecord a payment?`
    );
    if (!ok) return;
    router.push({
      pathname: '/loan-form',
      params: { id: loan.id, mode: 'payment' },
    });
  }

  if (loading) return <LoadingView />;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor="#fff"
          />
        }>
        <ScreenHero title="Loans" subtitle="Money lent and borrowed">
          <View style={styles.heroTotals}>
            <View style={styles.heroCol}>
              <Text style={styles.heroTiny}>Owed to me</Text>
              <Text style={styles.heroAmount}>{formatMoney(totals.owedToMe)}</Text>
            </View>
            <View style={styles.heroDivider} />
            <View style={styles.heroCol}>
              <Text style={styles.heroTiny}>I owe</Text>
              <Text style={styles.heroAmount}>{formatMoney(totals.iOwe)}</Text>
            </View>
          </View>
        </ScreenHero>

        <View style={styles.body}>
          <View style={[styles.netCard, { backgroundColor: colors.card, shadowColor: '#1A1D26' }]}>
            <Text style={[styles.netLabel, { color: colors.textMuted }]}>Net position</Text>
            <Text
              style={[
                styles.netValue,
                { color: totals.net >= 0 ? colors.success : colors.danger },
              ]}>
              {formatMoney(totals.net)}
            </Text>
          </View>

          <View style={styles.tabs}>
            {(['lent', 'borrowed'] as const).map((key) => {
              const active = section === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setSection(key)}
                  style={[
                    styles.tab,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '700' }}>
                    {key === 'lent' ? 'Owed to me' : 'I owe'}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <PrimaryButton label="Add loan" onPress={() => router.push('/loan-form')} gradient />

          <ErrorText message={error} />

          {filtered.length === 0 ? (
            <EmptyState
              title={section === 'lent' ? 'No open loans to you' : 'Nothing you owe'}
              body="Tap Add loan to track lending or borrowing."
            />
          ) : (
            <View style={[styles.listCard, { backgroundColor: colors.card }]}>
              {filtered.map((loan, index) => (
                <Pressable
                  key={loan.id}
                  onPress={() => onLoanPress(loan)}
                  style={[
                    styles.row,
                    index < filtered.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.border,
                    },
                  ]}>
                  <View style={[styles.avatar, { backgroundColor: colors.primarySoft }]}>
                    <Text style={{ color: colors.primary, fontWeight: '800' }}>
                      {loan.person_name.charAt(0).toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.meta}>
                    <Text style={[styles.person, { color: colors.text }]}>{loan.person_name}</Text>
                    <Text style={[styles.note, { color: colors.textMuted }]}>
                      {loan.status === 'partial' ? 'Partially paid · ' : ''}
                      of {formatMoney(loan.amount)}
                    </Text>
                  </View>
                  <Text style={[styles.remaining, { color: colors.text }]}>
                    {formatMoney(loan.remaining)}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 40 },
  heroTotals: {
    flexDirection: 'row',
    marginTop: 22,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 18,
    paddingVertical: 14,
  },
  heroCol: { flex: 1, paddingHorizontal: 16 },
  heroDivider: { width: 1, backgroundColor: 'rgba(255,255,255,0.25)' },
  heroTiny: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: '600' },
  heroAmount: { color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 4 },
  body: { paddingHorizontal: 16, marginTop: -14 },
  netCard: {
    borderRadius: 20,
    padding: 16,
    marginBottom: 14,
    elevation: 4,
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  netLabel: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase' },
  netValue: { fontSize: 26, fontWeight: '800', marginTop: 6 },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  tab: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  listCard: {
    marginTop: 14,
    borderRadius: 22,
    paddingHorizontal: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: { flex: 1 },
  person: { fontSize: 16, fontWeight: '700' },
  note: { fontSize: 13, marginTop: 2 },
  remaining: { fontSize: 17, fontWeight: '800' },
});
