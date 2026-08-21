import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format } from 'date-fns';
import { LinearGradient } from 'expo-linear-gradient';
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState, ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import { GuestLocked } from '@/components/GuestLocked';
import { SlideUpView } from '@/components/Motion';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { isLoanOverdue, listLoanPaymentsForLoans, listLoans, loanInterestSummary, loanTotalDue, loanTotals, sortLoansForSection } from '@/lib/loans';
import { ensureProfile, friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { showMessage } from '@/lib/uiFeedback';
import type { Loan } from '@/types/expense';

type Section = 'lent' | 'borrowed' | 'history';

function initialFromName(name: string): string {
  const first = Array.from(name.trim())[0];
  return (first ?? '?').toUpperCase();
}

export default function LoansScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { formatMoney, currency } = useCurrency();
  const { user, isGuest } = useAuth();
  const cachedLoans = cacheGet<Loan[]>('loans');
  const [loans, setLoans] = useState<Loan[]>(cachedLoans ?? []);
  const [section, setSection] = useState<Section>('lent');
  const [loading, setLoading] = useState(cachedLoans === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    if (isGuest) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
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
  }, [isGuest]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const totals = loanTotals(loans);
  const filtered = useMemo(() => {
    const rows =
      section === 'history'
        ? loans.filter((l) => l.status === 'paid')
        : loans.filter((l) => l.direction === section && l.status !== 'paid');
    return sortLoansForSection(rows, section);
  }, [loans, section]);
  const openCount = useMemo(() => loans.filter((l) => l.status !== 'paid').length, [loans]);

  function onCollectOrPay(loan: Loan) {
    router.push({
      pathname: '/loan-form',
      params: { id: loan.id, mode: 'payment' },
    });
  }

  function onEditLoan(loan: Loan) {
    router.push({
      pathname: '/loan-form',
      params: { id: loan.id, mode: 'edit' },
    });
  }

  async function onExportPdf() {
    if (exporting) return;
    setExporting(true);
    try {
      const [profile, payments] = await Promise.all([
        user ? ensureProfile(user.id).catch(() => null) : Promise.resolve(null),
        listLoanPaymentsForLoans(loans.map((l) => l.id)),
      ]);
      const holder =
        profile?.display_name?.trim() || user?.email?.split('@')[0] || 'Account holder';
      const { exportLoansPdf } = await import('@/lib/statementPdf');
      const filename = `Expense-Tracker-Loans-${format(new Date(), 'd-MMM-yyyy')}.pdf`;
      await exportLoansPdf(loans, payments, {
        accountHolder: holder,
        email: user?.email,
        periodLabel: `${loans.length} loan${loans.length === 1 ? '' : 's'}`,
        currencyCode: currency,
        filename,
        docTitle: 'Loans statement',
      });
    } catch (err) {
      showMessage('Could not export', friendlyDbError(err));
    } finally {
      setExporting(false);
    }
  }

  if (isGuest) {
    return (
      <GuestLocked
        title="Loans need an account"
        body="Track money you lent or borrowed, with interest, after you create an account."
      />
    );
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
            tintColor={colors.primary}
          />
        }>
        <LinearGradient
          colors={[colors.gradientFrom, colors.gradientTo]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.hero, { paddingTop: Math.max(insets.top, 12) + 12 }]}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <Text style={styles.heroTitle}>Loans</Text>
              <Text style={styles.heroSub}>
                {openCount === 0
                  ? 'Money lent and borrowed'
                  : `${openCount} open loan${openCount === 1 ? '' : 's'}`}
              </Text>
            </View>
            <Pressable
              onPress={() => void onExportPdf()}
              hitSlop={12}
              style={styles.heroIconBtn}
              accessibilityRole="button"
              accessibilityLabel="Download loans PDF">
              <FontAwesome name={exporting ? 'spinner' : 'file-pdf-o'} size={16} color="#fff" />
            </Pressable>
          </View>

          <Text style={styles.heroNetLabel}>Net position</Text>
          <Text
            style={[
              styles.heroNetValue,
              totals.net < 0 ? { color: '#FFE8E0' } : null,
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit>
            {formatMoney(totals.net)}
          </Text>

          <View style={styles.chipRow}>
            <View style={styles.chip}>
              <Text style={styles.chipLabel}>Owed to me</Text>
              <Text style={styles.chipValue} numberOfLines={1}>
                {formatMoney(totals.owedToMe)}
              </Text>
            </View>
            <View style={styles.chip}>
              <Text style={styles.chipLabel}>I owe</Text>
              <Text style={styles.chipValue} numberOfLines={1}>
                {formatMoney(totals.iOwe)}
              </Text>
            </View>
          </View>
        </LinearGradient>

        <View style={styles.body}>
          <Pressable
            onPress={() => router.push('/loan-form')}
            style={({ pressed }) => [
              styles.actionPill,
              { backgroundColor: colors.primary, opacity: pressed ? 0.9 : 1 },
            ]}>
            <FontAwesome name="plus" size={14} color="#fff" />
            <Text style={styles.actionPrimaryText}>Add loan</Text>
          </Pressable>

          <View style={styles.tabs}>
            {([
              { key: 'lent' as const, label: 'Lent' },
              { key: 'borrowed' as const, label: 'Borrowed' },
              { key: 'history' as const, label: 'Settled' },
            ]).map((tab) => {
              const active = section === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => setSection(tab.key)}
                  style={[
                    styles.tab,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '700', fontSize: 13 }}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ErrorText message={error} />

          {filtered.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={[styles.emptyIcon, { backgroundColor: colors.primarySoft }]}>
                <FontAwesome name="users" size={28} color={colors.primary} />
              </View>
              <EmptyState
                title={
                  section === 'history'
                    ? 'No settled loans yet'
                    : section === 'lent'
                      ? 'No open loans to you'
                      : 'Nothing you owe'
                }
                body={
                  section === 'history'
                    ? 'Paid and written-off loans will show up here.'
                    : 'Add a loan to track money you lent or borrowed — including past loans.'
                }
              />
              {section !== 'history' ? (
                <PrimaryButton label="Add your first loan" onPress={() => router.push('/loan-form')} gradient />
              ) : null}
            </View>
          ) : (
            filtered.map((loan, index) => {
              const progress =
                loan.amount > 0 ? Math.min(1, (loan.amount - loan.remaining) / loan.amount) : 0;
              const overdue = isLoanOverdue(loan);
              const interestDue = loan.accrued_interest ?? 0;
              const totalDue = loanTotalDue(loan);
              const interestSummary = loanInterestSummary(loan);
              const interestPaidTotal = loan.interest_paid_total ?? 0;
              return (
                <SlideUpView key={loan.id} index={Math.min(index, 8)} delay={30}>
                <Pressable
                    onPress={() => onEditLoan(loan)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.9 : 1 }]}
                    hitSlop={4}>
                <View
                    style={[
                    styles.loanCard,
                    {
                      backgroundColor: colors.card,
                      borderColor: overdue ? colors.danger : colors.border,
                    },
                  ]}>
                  <View
                    style={[
                      styles.accent,
                      {
                        backgroundColor: overdue
                          ? colors.danger
                          : loan.direction === 'lent'
                            ? colors.success
                            : colors.danger,
                      },
                    ]}
                  />
                  <View style={[styles.avatar, { backgroundColor: colors.primarySoft }]}>
                    <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 18 }}>
                      {initialFromName(loan.person_name)}
                    </Text>
                  </View>
                  <View style={styles.meta}>
                    <Text style={[styles.person, { color: colors.text }]} numberOfLines={1}>
                      {loan.person_name}
                    </Text>
                    <Text style={[styles.note, { color: colors.textMuted }]} numberOfLines={2}>
                      {loan.status === 'paid'
                        ? `${loan.written_off ? 'Written off' : 'Settled'} · ${formatMoney(loan.amount)}${
                            interestPaidTotal > 0
                              ? ` · ${formatMoney(interestPaidTotal)} interest ${
                                  loan.direction === 'lent' ? 'received' : 'paid'
                                }`
                              : ''
                          }`
                        : `${loan.status === 'partial' ? 'Partly paid · ' : ''}of ${formatMoney(loan.amount)}`}
                      {interestDue > 0 && loan.status !== 'paid' ? (
                        <Text style={{ color: colors.textMuted, fontWeight: '600' }}>
                          {` · +${formatMoney(interestDue)} interest`}
                        </Text>
                      ) : null}
                      {loan.status !== 'paid' && interestSummary.frozen ? (
                        <Text style={{ color: colors.textMuted, fontWeight: '700' }}> · Interest frozen</Text>
                      ) : null}
                      {loan.status !== 'paid' && interestSummary.atCap ? (
                        <Text style={{ color: colors.textMuted, fontWeight: '700' }}> · Cap reached</Text>
                      ) : null}
                      {loan.due_date && loan.status !== 'paid' ? (
                        <Text style={{ color: overdue ? colors.danger : colors.textMuted, fontWeight: overdue ? '800' : '500' }}>
                          {overdue ? ` · Overdue ${loan.due_date}` : ` · due ${loan.due_date}`}
                        </Text>
                      ) : null}
                    </Text>
                    <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                      <View
                        style={[
                          styles.progressFill,
                          {
                            width: `${Math.round(progress * 100)}%`,
                            backgroundColor: overdue
                              ? colors.danger
                              : loan.direction === 'lent'
                                ? colors.success
                                : colors.primary,
                          },
                        ]}
                      />
                    </View>
                  </View>
                  <View style={styles.rightCol}>
                    <Text
                      style={[styles.remaining, { color: overdue ? colors.danger : colors.text }]}
                      numberOfLines={1}>
                      {section === 'history' ? formatMoney(loan.amount) : formatMoney(totalDue)}
                    </Text>
                    <View style={styles.loanActions}>
                      <Pressable
                        onPress={() => onEditLoan(loan)}
                        hitSlop={6}
                        style={[styles.miniBtn, { backgroundColor: colors.backgroundAlt }]}>
                        <Text style={{ color: colors.textMuted, fontWeight: '800', fontSize: 11 }}>
                          {section === 'history' ? 'View' : 'Edit'}
                        </Text>
                      </Pressable>
                      {section !== 'history' ? (
                        <Pressable
                          onPress={() => onCollectOrPay(loan)}
                          hitSlop={6}
                          style={[styles.miniBtn, { backgroundColor: colors.primarySoft }]}>
                          <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 11 }}>
                            {loan.direction === 'lent' ? 'Received' : 'Pay'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                </View>
                </Pressable>
                </SlideUpView>
              );
            })
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 48 },
  hero: {
    paddingHorizontal: 22,
    paddingBottom: 36,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  heroIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { color: '#fff', fontSize: 28, fontWeight: '800', letterSpacing: -0.3 },
  heroSub: { color: 'rgba(255,255,255,0.88)', marginTop: 4, fontWeight: '600', fontSize: 13 },
  heroNetLabel: {
    color: 'rgba(255,255,255,0.85)',
    marginTop: 22,
    fontSize: 13,
    fontWeight: '600',
  },
  heroNetValue: {
    color: '#fff',
    fontSize: 38,
    fontWeight: '800',
    marginTop: 4,
    letterSpacing: -0.6,
  },
  chipRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  chip: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.16)',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  chipLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 11, fontWeight: '700' },
  chipValue: { color: '#fff', fontSize: 13, fontWeight: '800', marginTop: 3 },
  body: { paddingHorizontal: 16, marginTop: -18 },
  actionPill: {
    borderRadius: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    elevation: 4,
    shadowColor: '#1A1D26',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    marginBottom: 14,
  },
  actionPrimaryText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  tab: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  emptyCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    alignItems: 'center',
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  loanCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
    paddingRight: 14,
    paddingLeft: 10,
    marginBottom: 10,
    gap: 12,
    overflow: 'hidden',
  },
  accent: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  meta: { flex: 1 },
  person: { fontSize: 16, fontWeight: '800' },
  note: { fontSize: 12, marginTop: 2, fontWeight: '500' },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    marginTop: 8,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  rightCol: { alignItems: 'flex-end', gap: 6 },
  remaining: { fontSize: 16, fontWeight: '800' },
  loanActions: { flexDirection: 'row', gap: 6 },
  miniBtn: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  tapHint: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
});
