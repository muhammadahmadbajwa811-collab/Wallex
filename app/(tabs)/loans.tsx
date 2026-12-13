import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format } from 'date-fns';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GuestLocked } from '@/components/GuestLocked';
import { MoneyFigure } from '@/components/MoneyFigure';
import { SlideUpView } from '@/components/Motion';
import { EmptyState, ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { APP_FONT_FAMILY } from '@/constants/Typography';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { useLanguage } from '@/lib/i18n';
import {
  isLoanOverdue,
  listLoanPaymentsForLoans,
  listLoans,
  loanInterestSummary,
  loanTotalDue,
  loanTotals,
  sortLoansForSection,
} from '@/lib/loans';
import { ensureProfile, friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { showMessage } from '@/lib/uiFeedback';
import type { Loan } from '@/types/expense';

const LOANS_HEADER_LIGHT = require('../../assets/images/loans-header.webp');
const LOANS_HEADER_DARK = require('../../assets/images/loans-header-dark.webp');

type Section = 'lent' | 'borrowed' | 'history';

const C = {
  page: '#FFF9F5',
  title: '#E64A19',
  subtitle: '#C49A8A',
  brand: '#FF5B3D',
  brandDeep: '#FF4E3D',
  ink: '#1A1A1A',
  muted: '#5C6378',
  overdue: '#E53935',
  card: '#FFFFFF',
  split: '#FFF5F0',
  tabIdleBorder: '#E8E0DB',
  tabIdleText: '#5C5552',
  editBg: '#EEF1F5',
  editText: '#5B6572',
  receivedBg: '#FFE8DF',
};

function fw(weight: '400' | '500' | '600' | '700' | '800') {
  if (Platform.OS === 'android' && (weight === '700' || weight === '800')) {
    return 'bold' as const;
  }
  return weight;
}

function initialFromName(name: string): string {
  const first = Array.from(name.trim())[0];
  return (first ?? '?').toUpperCase();
}

function loanMeta(
  loan: Loan,
  formatMoney: (n: number) => string,
  overdue: boolean,
  interestDue: number,
  interestSummary: ReturnType<typeof loanInterestSummary>,
  interestPaidTotal: number
): { line: string; overdueText?: string } {
  if (loan.status === 'paid') {
    const interestBit =
      interestPaidTotal > 0
        ? ` · ${formatMoney(interestPaidTotal)} interest ${
            loan.direction === 'lent' ? 'received' : 'paid'
          }`
        : '';
    return {
      line: `${loan.written_off ? 'Written off' : 'Settled'} · ${formatMoney(loan.amount)}${interestBit}`,
    };
  }

  const bits: string[] = [];
  if (loan.status === 'partial') bits.push('Partly paid');
  bits.push(`of ${formatMoney(loan.amount)}`);
  if (interestDue > 0) bits.push(`+ ${formatMoney(interestDue)} interest`);
  if (interestSummary.frozen) bits.push('Interest frozen');
  if (interestSummary.atCap) bits.push('Cap reached');

  const line = bits.join(' · ');
  if (loan.due_date && overdue) return { line, overdueText: `Overdue ${loan.due_date}` };
  if (loan.due_date) return { line: `${line} | due ${loan.due_date}` };
  return { line };
}

export default function LoansScreen() {
  const scheme = useColorScheme();
  const isLight = scheme === 'light';
  useFocusedStatusBar(isLight ? 'dark' : 'light');

  const colors = Colors[scheme];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { formatMoney, currency, symbol } = useCurrency();
  const { user, isGuest } = useAuth();
  const { t } = useLanguage();
  const cachedLoans = cacheGet<Loan[]>('loans');
  const [loans, setLoans] = useState<Loan[]>(cachedLoans ?? []);
  const [section, setSection] = useState<Section>('lent');
  const [loading, setLoading] = useState(cachedLoans === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const exportingRef = useRef(false);

  const pageBg = isLight ? C.page : colors.background;
  const cardBg = isLight ? C.card : colors.card;
  const ink = isLight ? C.ink : colors.text;
  const muted = isLight ? C.muted : colors.textMuted;

  const load = useCallback(async () => {
    if (isGuest || !user) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      setError(null);
      setLoans(await listLoans());
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isGuest, user]);

  useEffect(() => {
    setLoans([]);
    setError(null);
    setLoading(!isGuest);
    if (user && !isGuest) void load();
  }, [user?.id, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const totals = useMemo(() => loanTotals(loans), [loans]);
  const filtered = useMemo(() => {
    const rows =
      section === 'history'
        ? loans.filter((l) => l.status === 'paid')
        : loans.filter((l) => l.direction === section && l.status !== 'paid');
    return sortLoansForSection(rows, section);
  }, [loans, section]);
  const openCount = useMemo(() => loans.filter((l) => l.status !== 'paid').length, [loans]);

  function onCollectOrPay(loan: Loan) {
    router.push({ pathname: '/loan-form', params: { id: loan.id, mode: 'payment' } });
  }
  function onEditLoan(loan: Loan) {
    router.push({ pathname: '/loan-form', params: { id: loan.id, mode: 'edit' } });
  }

  async function onExportPdf() {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    try {
      const [profile, payments] = await Promise.all([
        user ? ensureProfile(user.id).catch(() => null) : Promise.resolve(null),
        listLoanPaymentsForLoans(loans.map((l) => l.id)),
      ]);
      const holder =
        profile?.display_name?.trim() || user?.email?.split('@')[0] || 'Account holder';
      const { exportLoansPdf } = await import('@/lib/statementPdf');
      await exportLoansPdf(loans, payments, {
        accountHolder: holder,
        email: user?.email,
        periodLabel: `${loans.length} loan${loans.length === 1 ? '' : 's'}`,
        currencyCode: currency,
        filename: `Wallex-Loans-${format(new Date(), 'd-MMM-yyyy')}.pdf`,
        docTitle: 'Loans statement',
      });
    } catch (err) {
      showMessage('Could not export', friendlyDbError(err));
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  }

  if (isGuest) {
    return <GuestLocked title={t('loans.guest.title')} body={t('loans.guest.body')} />;
  }
  if (loading) return <LoadingView />;

  const topPad = Math.max(insets.top, 10);
  const heroH = 188 + topPad;
  const subtitle =
    openCount === 0
      ? t('loans.subtitleEmpty')
      : `${openCount} open loan${openCount === 1 ? '' : 's'}`;

  return (
    <View style={[styles.root, { backgroundColor: pageBg }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 36 + Math.max(insets.bottom, 8) }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={C.brand}
          />
        }>
        {/* —— Header banner —— */}
        <View style={{ height: heroH, overflow: 'hidden', backgroundColor: pageBg }}>
          <Image
            source={isLight ? LOANS_HEADER_LIGHT : LOANS_HEADER_DARK}
            style={styles.headerBanner}
            resizeMode="cover"
          />

          <View style={[styles.headerRow, { paddingTop: topPad + 6 }]}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.title, !isLight && { color: '#FF8A65' }]}>
                {t('loans.title')}
              </Text>
              <Text style={[styles.subtitle, !isLight && { color: 'rgba(255,210,192,0.82)' }]}>
                {subtitle}
              </Text>
            </View>
            <Pressable
              onPress={() => void onExportPdf()}
              disabled={exporting}
              accessibilityRole="button"
              accessibilityLabel="Download loans PDF"
              style={[
                styles.docBtn,
                {
                  backgroundColor: isLight ? '#FFFFFF' : 'rgba(26,30,46,0.92)',
                  borderColor: isLight ? 'rgba(230,74,25,0.12)' : 'rgba(255,255,255,0.12)',
                },
              ]}>
              <FontAwesome
                name={exporting ? 'spinner' : 'file-text-o'}
                size={16}
                color={C.brand}
              />
            </Pressable>
          </View>
        </View>

        <View style={styles.sheet}>
          {/* —— Net position —— */}
          <View style={[styles.netCard, { backgroundColor: cardBg }]}>
            <Text style={[styles.netLabel, { color: muted }]}>{t('loans.netPosition')}</Text>
            <View style={{ marginTop: 2 }}>
              <MoneyFigure
                amount={totals.net}
                symbol={symbol}
                color={totals.net < 0 ? colors.danger : C.brand}
                size={32}
              />
            </View>

            <View style={styles.splitRow}>
              <View
                style={[
                  styles.splitCard,
                  { backgroundColor: isLight ? C.split : colors.backgroundAlt },
                ]}>
                <View style={styles.arrowCircle}>
                  <FontAwesome name="arrow-up" size={11} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.splitLabel, { color: muted }]} numberOfLines={1}>
                    {t('loans.owedToMe')}
                  </Text>
                  <MoneyFigure amount={totals.owedToMe} symbol={symbol} color={ink} size={15} />
                </View>
              </View>

              <View
                style={[
                  styles.splitCard,
                  { backgroundColor: isLight ? C.split : colors.backgroundAlt },
                ]}>
                <View style={styles.arrowCircle}>
                  <FontAwesome name="arrow-down" size={11} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.splitLabel, { color: muted }]} numberOfLines={1}>
                    {t('loans.iOwe')}
                  </Text>
                  <MoneyFigure amount={totals.iOwe} symbol={symbol} color={ink} size={15} />
                </View>
              </View>
            </View>
          </View>

          {/* —— Add loan —— */}
          <Pressable
            onPress={() => router.push('/loan-form')}
            style={({ pressed }) => [{ marginTop: 14, opacity: pressed ? 0.92 : 1 }]}>
            <LinearGradient
              colors={['#FF8A65', '#FF5B3D', '#FF4E48']}
              locations={[0, 0.5, 1]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={styles.addBtn}>
              <Text style={styles.addBtnLabel}>+ {t('loans.addLoan')}</Text>
            </LinearGradient>
          </Pressable>

          {/* —— Tabs —— */}
          <View style={styles.tabsRow}>
            {(
              [
                { key: 'lent' as const, label: t('loans.tab.lent') },
                { key: 'borrowed' as const, label: t('loans.tab.borrowed') },
                { key: 'history' as const, label: t('loans.tab.settled') },
              ] as const
            ).map((tab) => {
              const active = section === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => setSection(tab.key)}
                  style={[
                    styles.tab,
                    active
                      ? styles.tabOn
                      : [
                          styles.tabOff,
                          {
                            backgroundColor: cardBg,
                            borderColor: isLight ? C.tabIdleBorder : colors.border,
                          },
                        ],
                  ]}>
                  <Text
                    style={[
                      styles.tabLabel,
                      { color: active ? '#FFFFFF' : isLight ? C.tabIdleText : colors.text },
                    ]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ErrorText message={error} />

          {filtered.length === 0 ? (
            <View style={[styles.empty, { backgroundColor: cardBg }]}>
              <EmptyState
                title={
                  section === 'history'
                    ? t('loans.empty.settledTitle')
                    : section === 'lent'
                      ? t('loans.empty.lentTitle')
                      : t('loans.empty.borrowedTitle')
                }
                body={
                  section === 'history'
                    ? t('loans.empty.settledBody')
                    : t('loans.empty.openBody')
                }
              />
              {section !== 'history' ? (
                <PrimaryButton
                  label={t('loans.emptyCta')}
                  onPress={() => router.push('/loan-form')}
                  gradient
                />
              ) : null}
            </View>
          ) : (
            filtered.map((loan, index) => {
              const overdue = isLoanOverdue(loan);
              const interestDue = loan.accrued_interest ?? 0;
              const totalDue = loanTotalDue(loan);
              const interestSummary = loanInterestSummary(loan);
              const interestPaidTotal = loan.interest_paid_total ?? 0;
              const meta = loanMeta(
                loan,
                formatMoney,
                overdue,
                interestDue,
                interestSummary,
                interestPaidTotal
              );
              const amountValue = section === 'history' ? loan.amount : totalDue;

              return (
                <SlideUpView key={loan.id} index={Math.min(index, 8)} delay={22}>
                  <Pressable
                    onPress={() => onEditLoan(loan)}
                    style={({ pressed }) => [
                      styles.loanCard,
                      { backgroundColor: cardBg, opacity: pressed ? 0.97 : 1 },
                    ]}>
                    <View style={styles.loanMain}>
                      <LinearGradient
                        colors={['#FF8A65', '#FF5B3D']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={styles.avatar}>
                        <Text style={styles.avatarLetter}>
                          {initialFromName(loan.person_name)}
                        </Text>
                      </LinearGradient>

                      <View style={styles.loanCenter}>
                        <View style={styles.loanTopLine}>
                          <Text style={[styles.person, { color: ink }]} numberOfLines={1}>
                            {loan.person_name}
                          </Text>
                          <View style={styles.amountRow}>
                            <MoneyFigure
                              amount={amountValue}
                              symbol={symbol}
                              color={C.brand}
                              size={15}
                            />
                            <Text style={[styles.chevron, { color: muted }]}>›</Text>
                          </View>
                        </View>

                        <Text style={[styles.meta, { color: muted }]} numberOfLines={2}>
                          {meta.line}
                          {meta.overdueText ? (
                            <>
                              {' | '}
                              <Text style={[styles.overdue, { color: colors.danger }]}>
                                {meta.overdueText}
                              </Text>
                            </>
                          ) : null}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.actions}>
                      <Pressable
                        onPress={() => onEditLoan(loan)}
                        style={[
                          styles.pill,
                          { backgroundColor: isLight ? C.editBg : colors.backgroundAlt },
                        ]}>
                        <Text
                          style={[
                            styles.pillEdit,
                            { color: isLight ? C.editText : colors.text },
                          ]}>
                          {section === 'history' ? 'View' : 'Edit'}
                        </Text>
                      </Pressable>
                      {section !== 'history' ? (
                        <Pressable
                          onPress={() => onCollectOrPay(loan)}
                          style={[
                            styles.pill,
                            {
                              backgroundColor: isLight
                                ? C.receivedBg
                                : 'rgba(255, 91, 61, 0.22)',
                              borderWidth: isLight ? 0 : StyleSheet.hairlineWidth,
                              borderColor: isLight ? 'transparent' : 'rgba(255, 138, 101, 0.4)',
                            },
                          ]}>
                          <Text
                            style={[
                              styles.pillReceived,
                              { color: isLight ? C.brand : '#FF9472' },
                            ]}>
                            {loan.direction === 'lent' ? 'Received' : 'Pay'}
                          </Text>
                        </Pressable>
                      ) : null}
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
  root: { flex: 1 },
  headerBanner: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    zIndex: 2,
  },
  title: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 36,
    lineHeight: 40,
    fontWeight: fw('800'),
    color: C.title,
    letterSpacing: -0.7,
  },
  subtitle: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: fw('500'),
    color: C.subtitle,
    marginTop: 2,
  },
  docBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    ...Platform.select({
      ios: {
        shadowColor: '#E64A19',
        shadowOpacity: 0.1,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
      },
      android: { elevation: 2 },
    }),
  },
  sheet: {
    paddingHorizontal: 16,
    marginTop: -56,
  },
  netCard: {
    borderRadius: 28,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    ...Platform.select({
      ios: {
        shadowColor: '#E8A090',
        shadowOpacity: 0.28,
        shadowRadius: 20,
        shadowOffset: { width: 0, height: 10 },
      },
      android: { elevation: 8 },
    }),
  },
  netLabel: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: fw('500'),
  },
  splitRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  splitCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  arrowCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitLabel: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: fw('500'),
  },
  addBtn: {
    height: 52,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({
      ios: {
        shadowColor: C.brand,
        shadowOpacity: 0.32,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 6 },
      },
      android: { elevation: 5 },
    }),
  },
  addBtnLabel: {
    fontFamily: APP_FONT_FAMILY,
    color: '#FFFFFF',
    fontSize: 15,
    lineHeight: 18,
    fontWeight: fw('700'),
  },
  tabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 16,
    marginBottom: 12,
  },
  tab: {
    flex: 1,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabOn: {
    backgroundColor: C.brand,
    ...Platform.select({
      ios: {
        shadowColor: C.brand,
        shadowOpacity: 0.28,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
      },
      android: { elevation: 3 },
    }),
  },
  tabOff: {
    borderWidth: 1,
  },
  tabLabel: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: fw('700'),
  },
  empty: {
    borderRadius: 22,
    padding: 22,
    alignItems: 'center',
  },
  loanCard: {
    borderRadius: 20,
    paddingTop: 14,
    paddingHorizontal: 14,
    paddingBottom: 12,
    marginBottom: 12,
    ...Platform.select({
      ios: {
        shadowColor: '#D4B8AE',
        shadowOpacity: 0.22,
        shadowRadius: 14,
        shadowOffset: { width: 0, height: 5 },
      },
      android: { elevation: 3 },
    }),
  },
  loanMain: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: {
    fontFamily: APP_FONT_FAMILY,
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: fw('700'),
  },
  loanCenter: { flex: 1, minWidth: 0 },
  loanTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  person: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: fw('700'),
    flex: 1,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  chevron: {
    fontSize: 18,
    fontWeight: fw('400'),
    marginTop: -1,
  },
  meta: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: fw('400'),
    marginTop: 3,
  },
  overdue: {
    fontWeight: fw('700'),
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 12,
  },
  pill: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  pillEdit: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 12,
    lineHeight: 14,
    fontWeight: fw('600'),
  },
  pillReceived: {
    fontFamily: APP_FONT_FAMILY,
    fontSize: 12,
    lineHeight: 14,
    fontWeight: fw('700'),
  },
});
