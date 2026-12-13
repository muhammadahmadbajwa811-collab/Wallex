import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { CurrencyPickerModal } from '@/components/CurrencyPickerModal';
import { ScreenHero } from '@/components/ScreenHero';
import { Card, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import type { ThemeMode } from '@/constants/Colors';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import { CURRENCIES, getCurrencyInfo, useCurrency, type CurrencyCode } from '@/lib/currency';
import { exportAllExpensesCsv, exportFullStatementPdf } from '@/lib/export';
import { useLanguage } from '@/lib/i18n';
import { ensureNotificationPermissions, scheduleDailyExpenseReminder } from '@/lib/notifications';
import { beginOnboardingPreview } from '@/lib/onboarding';
import { ensureProfile, friendlyDbError, updateProfile } from '@/lib/profiles';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { useTheme } from '@/lib/theme';
import { getCapturePrefs } from '@/lib/transactionCapture/prefs';
import { listPendingCapture, subscribeCaptureQueue } from '@/lib/transactionCapture/store';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function LinkRow({
  label,
  icon,
  onPress,
  colors,
  muted,
  badge,
  badgeHighlight,
  disabled,
}: {
  label: string;
  icon: ComponentProps<typeof FontAwesome>['name'];
  onPress: () => void;
  colors: {
    text: string;
    textMuted: string;
    primary: string;
    primarySoft: string;
  };
  muted?: boolean;
  badge?: string;
  badgeHighlight?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={styles.linkRow}>
      <View style={[styles.linkIcon, { backgroundColor: colors.primarySoft }]}>
        <FontAwesome name={icon} size={14} color={colors.primary} />
      </View>
      <AppText
        style={{
          color: muted ? colors.textMuted : colors.text,
          fontWeight: '700',
          fontSize: 15,
          letterSpacing: -0.1,
          flex: 1,
        }}>
        {label}
      </AppText>
      {badge ? (
        <View
          style={{
            backgroundColor: badgeHighlight ? colors.primary : colors.primarySoft,
            borderRadius: 999,
            paddingHorizontal: 9,
            paddingVertical: 3,
          }}>
          <AppText
            style={{
              color: badgeHighlight ? '#fff' : colors.primary,
              fontSize: 11,
              fontWeight: '800',
            }}>
            {badge}
          </AppText>
        </View>
      ) : null}
      <AppText style={{ color: colors.primary, fontWeight: '700', fontSize: 18 }}>›</AppText>
    </Pressable>
  );
}

export default function SettingsScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const { mode, setMode } = useTheme();
  const { user, signOut, isGuest } = useAuth();
  const router = useRouter();
  const { currency, setCurrency } = useCurrency();
  const [notifyDaily, setNotifyDaily] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [exportingKind, setExportingKind] = useState<'pdf' | 'csv' | null>(null);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [pendingChecks, setPendingChecks] = useState(0);
  const [captureBadge, setCaptureBadge] = useState<string | undefined>(undefined);

  const exportBusyRef = useRef(false);
  const logoutBusyRef = useRef(false);
  const notifyBusyRef = useRef(false);

  const loadCaptureMeta = useCallback(async () => {
    if (!user || isGuest || Platform.OS !== 'android') {
      setPendingChecks(0);
      setCaptureBadge(undefined);
      return;
    }
    const [pending, prefs] = await Promise.all([
      listPendingCapture(user.id).catch(() => []),
      getCapturePrefs(user.id).catch(() => null),
    ]);
    setPendingChecks(pending.length);
    if (!prefs?.enabled) setCaptureBadge('Off');
    else setCaptureBadge(prefs.mode === 'auto' ? 'Auto' : 'On');
  }, [user, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void loadCaptureMeta();
      return subscribeCaptureQueue(() => {
        void loadCaptureMeta();
      });
    }, [loadCaptureMeta])
  );

  const loadProfile = useCallback(async () => {
    if (!user || isGuest) return;
    try {
      const profile = await ensureProfile(user.id);
      if (profile) {
        setNotifyDaily(profile.notify_daily);
        if (CURRENCIES.some((c) => c.code === profile.currency)) {
          await setCurrency(profile.currency as CurrencyCode);
        }
      }
    } catch {
      // profile table may not exist yet
    }
  }, [user, isGuest, setCurrency]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  async function onThemeChange(next: ThemeMode) {
    await setMode(next);
    if (user && !isGuest) {
      await updateProfile(user.id, { theme: next }).catch(() => undefined);
    }
  }

  async function onCurrencyChange(code: CurrencyCode) {
    setCurrencyOpen(false);
    await setCurrency(code);
    if (user && !isGuest) {
      await updateProfile(user.id, { currency: code }).catch(() => undefined);
    }
  }

  async function toggleNotify(value: boolean) {
    if (!user || isGuest || notifyBusyRef.current) return;
    notifyBusyRef.current = true;
    try {
      if (value) {
        const allowed = await ensureNotificationPermissions({
          offerSettings: true,
          prompt: true,
        });
        if (!allowed) {
          setNotifyDaily(false);
          return;
        }
      }

      setNotifyDaily(value);
      await updateProfile(user.id, { notify_daily: value });
      const scheduled = await scheduleDailyExpenseReminder(value, {
        offerSettings: false,
        prompt: false,
        userId: user.id,
      });
      if (value && scheduled === false) {
        setNotifyDaily(false);
        await updateProfile(user.id, { notify_daily: false }).catch(() => undefined);
        showMessage(
          t('settings.alert.permissionNeeded'),
          t('settings.alert.enableDailyReminder')
        );
      }
    } catch (err) {
      setNotifyDaily(!value);
      showMessage(t('common.error'), friendlyDbError(err));
    } finally {
      notifyBusyRef.current = false;
    }
  }

  async function onExportPdf() {
    if (exportBusyRef.current) return;
    exportBusyRef.current = true;
    setExportingKind('pdf');
    try {
      const profile = user ? await ensureProfile(user.id).catch(() => null) : null;
      await exportFullStatementPdf({
        accountHolder:
          profile?.display_name?.trim() || user?.email?.split('@')[0] || 'Account holder',
        email: user?.email,
        currencyCode: currency,
      });
      showMessage(t('settings.alert.exported'), 'Your full PDF statement is ready.');
    } catch (err) {
      showMessage(t('common.error'), friendlyDbError(err));
    } finally {
      exportBusyRef.current = false;
      setExportingKind(null);
    }
  }

  async function onExportCsv() {
    if (exportBusyRef.current) return;
    exportBusyRef.current = true;
    setExportingKind('csv');
    try {
      await exportAllExpensesCsv();
      showMessage(t('settings.alert.exported'), 'Your CSV transaction backup is ready.');
    } catch (err) {
      showMessage(t('common.error'), friendlyDbError(err));
    } finally {
      exportBusyRef.current = false;
      setExportingKind(null);
    }
  }

  async function onLogout() {
    if (logoutBusyRef.current) return;
    logoutBusyRef.current = true;
    try {
      const ok = await confirmAction(
        isGuest ? t('settings.leaveGuest') : t('settings.logOut'),
        isGuest ? t('settings.confirm.leaveGuestBody') : t('settings.confirm.logOutBody'),
        { confirmLabel: isGuest ? 'Leave' : 'Log out', destructive: true }
      );
      if (!ok) return;
      setLoggingOut(true);
      await signOut();
    } finally {
      logoutBusyRef.current = false;
      setLoggingOut(false);
    }
  }

  const themeOptions: { key: ThemeMode; label: string }[] = [
    { key: 'light', label: t('settings.theme.light') },
    { key: 'dark', label: t('settings.theme.dark') },
    { key: 'system', label: t('settings.theme.system') },
  ];

  const currencyInfo = getCurrencyInfo(currency);
  const showAndroidCapture = !isGuest && Platform.OS === 'android';

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('settings.title')}
        subtitle={
          isGuest ? t('settings.subtitleGuest') : user?.email ?? t('settings.subtitleAccount')
        }
        compact
      />

      <View style={styles.inner}>
        {isGuest ? (
          <Card style={{ marginBottom: 12, padding: 20 }}>
            <AppText
              style={{ color: colors.text, fontWeight: '800', fontSize: 16, letterSpacing: -0.2 }}>
              {t('settings.keepDataTitle')}
            </AppText>
            <AppText
              style={{
                color: colors.textMuted,
                marginTop: 8,
                marginBottom: 4,
                lineHeight: 21,
                fontWeight: '500',
                fontSize: 14,
              }}>
              {t('settings.keepDataBody')}
            </AppText>
            <PrimaryButton
              label={t('settings.createAccount')}
              onPress={() => router.push('/(auth)/signup')}
              gradient
            />
          </Card>
        ) : null}

        <AppText style={[styles.section, { color: colors.text }]}>
          {t('settings.section.account')}
        </AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.profile')}
            icon="user"
            onPress={() => router.push('/profile')}
            colors={colors}
          />
        </Card>

        <View style={styles.chipRow}>
          {themeOptions.map((opt) => {
            const selected = mode === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => void onThemeChange(opt.key)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: selected ? colors.primary : colors.card,
                    borderColor: selected ? colors.primary : colors.border,
                  },
                ]}>
                <AppText
                  style={{
                    color: selected ? '#fff' : colors.text,
                    fontWeight: '700',
                    fontSize: 14,
                    letterSpacing: -0.1,
                  }}>
                  {opt.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        <Card style={[styles.linkCard, { marginTop: 12 }]}>
          <Pressable onPress={() => setCurrencyOpen(true)} style={styles.linkRow}>
            <View style={[styles.linkIcon, { backgroundColor: colors.primarySoft }]}>
              <FontAwesome name="money" size={14} color={colors.primary} />
            </View>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <AppText
                style={{
                  color: colors.text,
                  fontWeight: '700',
                  fontSize: 15,
                  letterSpacing: -0.1,
                }}>
                {t('settings.displayCurrency')}
              </AppText>
              <AppText
                style={{
                  color: colors.textMuted,
                  marginTop: 2,
                  fontSize: 13,
                  fontWeight: '500',
                }}>
                {currency}
                {currencyInfo ? ` · ${currencyInfo.symbol}` : ''} —{' '}
                {t('settings.displayCurrencyHint')}
              </AppText>
            </View>
            <AppText style={{ color: colors.primary, fontWeight: '700', fontSize: 18 }}>›</AppText>
          </Pressable>
        </Card>

        <AppText style={[styles.section, { color: colors.text }]}>
          {t('settings.section.yourData')}
        </AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.storage')}
            icon="database"
            onPress={() => router.push('/storage' as Href)}
            colors={colors}
          />
        </Card>

        {!isGuest ? (
          <>
            <AppText style={[styles.section, { color: colors.text }]}>
              {t('settings.section.moneyTools')}
            </AppText>
            <Card style={styles.linkCard}>
              <LinkRow
                label={t('settings.categories')}
                icon="tags"
                onPress={() => router.push('/capture-keywords' as Href)}
                colors={colors}
              />
              <LinkRow
                label={t('settings.goals')}
                icon="flag"
                onPress={() => router.push('/goals')}
                colors={colors}
              />
              <LinkRow
                label="Subscriptions & Recurring"
                icon="repeat"
                onPress={() => router.push('/subscriptions')}
                colors={colors}
              />
            </Card>
          </>
        ) : null}

        {showAndroidCapture ? (
          <>
            <AppText style={[styles.section, { color: colors.text }]}>
              {t('settings.section.accountTools')}
            </AppText>
            <Card style={styles.linkCard}>
              <LinkRow
                label={t('settings.transactionCapture')}
                icon="bell"
                badge={captureBadge}
                onPress={() => router.push('/transaction-capture' as Href)}
                colors={colors}
              />
              <LinkRow
                label={t('settings.balanceChecks')}
                icon="check-square-o"
                badge={pendingChecks > 0 ? `${pendingChecks} pending` : undefined}
                badgeHighlight={pendingChecks > 0}
                onPress={() => router.push('/balance-checks' as Href)}
                colors={colors}
              />
              <LinkRow
                label={t('settings.blockedKeywords')}
                icon="ban"
                onPress={() => router.push('/blocked-keywords' as Href)}
                colors={colors}
              />
            </Card>
          </>
        ) : null}

        <AppText style={[styles.section, { color: colors.text }]}>
          {t('settings.section.preferences')}
        </AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.language')}
            icon="language"
            onPress={() => router.push('/language' as Href)}
            colors={colors}
          />
          <LinkRow
            label={t('settings.search')}
            icon="search"
            onPress={() => router.push('/search')}
            colors={colors}
          />
        </Card>

        {!isGuest ? (
          <>
            <AppText style={[styles.section, { color: colors.text }]}>Exports & Reminders</AppText>
            <Card style={styles.linkCard}>
              <LinkRow
                label={exportingKind === 'pdf' ? 'Preparing PDF…' : 'Export full PDF statement'}
                icon="file-pdf-o"
                onPress={() => void onExportPdf()}
                colors={colors}
                muted={exportingKind === 'pdf'}
                disabled={exportingKind != null}
              />
              <LinkRow
                label={exportingKind === 'csv' ? 'Preparing CSV…' : 'Export all transactions (CSV)'}
                icon="table"
                onPress={() => void onExportCsv()}
                colors={colors}
                muted={exportingKind === 'csv'}
                disabled={exportingKind != null}
              />
            </Card>
            <Card style={[styles.linkCard, { marginTop: 12 }]}>
              <View style={styles.switchRow}>
                <AppText style={{ color: colors.text, flex: 1, fontWeight: '700', fontSize: 15 }}>
                  {t('settings.dailyReminder')}
                </AppText>
                <Switch
                  value={notifyDaily}
                  onValueChange={(v) => void toggleNotify(v)}
                  trackColor={{ false: colors.border, true: colors.primary }}
                  thumbColor="#fff"
                />
              </View>
            </Card>
          </>
        ) : null}

        <AppText style={[styles.section, { color: colors.text }]}>
          {t('settings.section.support')}
        </AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.helpCentre')}
            icon="life-ring"
            onPress={() => router.push('/help-centre' as Href)}
            colors={colors}
          />
          <LinkRow
            label={t('settings.privacyPolicy')}
            icon="shield"
            onPress={() => router.push('/privacy-policy' as Href)}
            colors={colors}
          />
          <LinkRow
            label={t('settings.howItWorks')}
            icon="info-circle"
            onPress={() => {
              beginOnboardingPreview();
              router.push('/onboarding?preview=1');
            }}
            colors={colors}
          />
        </Card>

        <AppText style={[styles.section, { color: colors.text }]}>
          {t('settings.section.data')}
        </AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.eraseData')}
            icon="trash"
            onPress={() => router.push('/erase-data' as Href)}
            colors={colors}
          />
        </Card>

        <View style={styles.logout}>
          <PrimaryButton
            label={isGuest ? t('settings.leaveGuest') : t('settings.logOut')}
            variant="danger"
            onPress={() => void onLogout()}
            loading={loggingOut}
          />
        </View>
      </View>

      <CurrencyPickerModal
        visible={currencyOpen}
        selected={currency}
        onClose={() => setCurrencyOpen(false)}
        onSelect={(c) => void onCurrencyChange(c)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40, marginTop: -8 },
  section: {
    marginTop: 24,
    marginBottom: 12,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  chipRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  chip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  linkCard: { paddingVertical: 4, borderRadius: 18 },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 16,
  },
  linkIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
  },
  logout: { marginTop: 32 },
});
