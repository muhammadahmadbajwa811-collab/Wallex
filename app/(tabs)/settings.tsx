import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { ScreenHero } from '@/components/ScreenHero';
import { CurrencyPickerModal } from '@/components/CurrencyPickerModal';
import { Card, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import type { ThemeMode } from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { CURRENCIES, getCurrencyInfo, useCurrency, type CurrencyCode } from '@/lib/currency';
import { exportAllUserData } from '@/lib/export';
import { beginOnboardingPreview } from '@/lib/onboarding';
import { ensureProfile, updateProfile, friendlyDbError } from '@/lib/profiles';
import { ensureNotificationPermissions, scheduleDailyExpenseReminder } from '@/lib/notifications';
import { useTheme } from '@/lib/theme';
import { useLanguage } from '@/lib/i18n';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function LinkRow({
  label,
  icon,
  onPress,
  colors,
  muted,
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
}) {
  return (
    <Pressable onPress={onPress} style={styles.linkRow}>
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
      <AppText style={{ color: colors.primary, fontWeight: '700', fontSize: 18 }}>›</AppText>
    </Pressable>
  );
}

export default function SettingsScreen() {
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const { mode, setMode } = useTheme();
  const { user, signOut, isGuest } = useAuth();
  const router = useRouter();
  const { currency, setCurrency } = useCurrency();
  const [notifyDaily, setNotifyDaily] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [currencyOpen, setCurrencyOpen] = useState(false);

  const loadProfile = useCallback(async () => {
    if (!user) return;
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
  }, [user, setCurrency]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  async function onThemeChange(next: ThemeMode) {
    await setMode(next);
    if (user) {
      try {
        await updateProfile(user.id, { theme: next });
      } catch {
        // ignore
      }
    }
  }

  async function onCurrencyChange(code: CurrencyCode) {
    setCurrencyOpen(false);
    await setCurrency(code);
    if (user) {
      try {
        await updateProfile(user.id, { currency: code });
      } catch {
        // ignore
      }
    }
  }

  async function toggleNotify(key: 'notify_daily', value: boolean) {
    if (!user) return;

    if (value) {
      const allowed = await ensureNotificationPermissions({ offerSettings: true });
      if (!allowed) {
        setNotifyDaily(false);
        return;
      }
    }

    setNotifyDaily(value);
    try {
      await updateProfile(user.id, { [key]: value });
      if (key === 'notify_daily') {
        const scheduled = await scheduleDailyExpenseReminder(value, {
          offerSettings: false,
          userId: user.id,
        });
        if (value && scheduled === false) {
          setNotifyDaily(false);
          await updateProfile(user.id, { notify_daily: false }).catch(() => undefined);
          showMessage(t('settings.alert.permissionNeeded'), t('settings.alert.enableDailyReminder'));
        }
      }
    } catch (err) {
      setNotifyDaily(!value);
      showMessage(t('common.error'), friendlyDbError(err));
    }
  }

  async function onExport() {
    setExporting(true);
    try {
      const profile = user ? await ensureProfile(user.id).catch(() => null) : null;
      await exportAllUserData({
        accountHolder:
          profile?.display_name?.trim() || user?.email?.split('@')[0] || 'Account holder',
        email: user?.email,
        currencyCode: currency,
      });
      showMessage(t('settings.alert.exported'), t('settings.alert.exportedBody'));
    } catch (err) {
      showMessage(t('common.error'), friendlyDbError(err));
    } finally {
      setExporting(false);
    }
  }

  async function onLogout() {
    const ok = await confirmAction(
      isGuest ? t('settings.leaveGuest') : t('settings.logOut'),
      isGuest ? t('settings.confirm.leaveGuestBody') : t('settings.confirm.logOutBody')
    );
    if (!ok) return;
    setLoggingOut(true);
    await signOut();
    setLoggingOut(false);
  }

  const themeOptions: { key: ThemeMode; label: string }[] = [
    { key: 'light', label: t('settings.theme.light') },
    { key: 'dark', label: t('settings.theme.dark') },
    { key: 'system', label: t('settings.theme.system') },
  ];

  const currencyInfo = getCurrencyInfo(currency);

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('settings.title')}
        subtitle={isGuest ? t('settings.subtitleGuest') : user?.email ?? t('settings.subtitleAccount')}
        compact
      />

      <View style={styles.inner}>
        {isGuest ? (
          <Card style={{ marginBottom: 12, padding: 20 }}>
            <AppText style={{ color: colors.text, fontWeight: '800', fontSize: 16, letterSpacing: -0.2 }}>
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

        <AppText style={[styles.section, { color: colors.text }]}>{t('settings.section.account')}</AppText>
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
                onPress={() => onThemeChange(opt.key)}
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
              <AppText style={{ color: colors.text, fontWeight: '700', fontSize: 15, letterSpacing: -0.1 }}>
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
                {currencyInfo ? ` · ${currencyInfo.symbol}` : ''} — {t('settings.displayCurrencyHint')}
              </AppText>
            </View>
            <AppText style={{ color: colors.primary, fontWeight: '700', fontSize: 18 }}>›</AppText>
          </Pressable>
        </Card>

        <AppText style={[styles.section, { color: colors.text }]}>{t('settings.section.yourData')}</AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.storage')}
            icon="database"
            onPress={() => router.push('/storage' as Href)}
            colors={colors}
          />
        </Card>

        <AppText style={[styles.section, { color: colors.text }]}>{t('settings.section.moneyTools')}</AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.categories')}
            icon="tags"
            onPress={() => router.push('/capture-keywords' as Href)}
            colors={colors}
          />
          {!isGuest ? (
            <>
              <LinkRow
                label={t('settings.goals')}
                icon="flag"
                onPress={() => router.push('/goals')}
                colors={colors}
              />
              <LinkRow
                label={t('settings.tasks')}
                icon="check-square-o"
                onPress={() => router.push('/tasks')}
                colors={colors}
              />
              <LinkRow
                label={t('settings.subscriptions')}
                icon="refresh"
                onPress={() => router.push('/subscriptions')}
                colors={colors}
              />
            </>
          ) : null}
          {!isGuest ? (
            <LinkRow
              label={t('settings.recurring')}
              icon="repeat"
              onPress={() => router.push('/recurring-form')}
              colors={colors}
            />
          ) : null}
        </Card>

        <AppText style={[styles.section, { color: colors.text }]}>{t('settings.section.accountTools')}</AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.transactionCapture')}
            icon="bell"
            onPress={() => router.push('/transaction-capture' as Href)}
            colors={colors}
          />
          <LinkRow
            label={t('settings.balanceChecks')}
            icon="check-square-o"
            onPress={() => router.push('/balance-checks' as Href)}
            colors={colors}
          />
        </Card>

        <AppText style={[styles.section, { color: colors.text }]}>{t('settings.section.preferences')}</AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.language')}
            icon="language"
            onPress={() => router.push('/language' as Href)}
            colors={colors}
          />
          <LinkRow
            label={t('settings.blockedKeywords')}
            icon="ban"
            onPress={() => router.push('/blocked-keywords' as Href)}
            colors={colors}
          />
        </Card>

        <AppText style={[styles.section, { color: colors.text }]}>{t('settings.section.settings')}</AppText>
        <Card style={styles.linkCard}>
          <LinkRow
            label={t('settings.search')}
            icon="search"
            onPress={() => router.push('/search')}
            colors={colors}
          />
          {!isGuest ? (
            <LinkRow
              label={exporting ? t('settings.exporting') : t('settings.export')}
              icon="download"
              onPress={onExport}
              colors={colors}
              muted={exporting}
            />
          ) : null}
        </Card>
        {!isGuest ? (
          <Card style={[styles.linkCard, { marginTop: 12 }]}>
            <View style={styles.switchRow}>
              <AppText style={{ color: colors.text, flex: 1, fontWeight: '700', fontSize: 15 }}>
                {t('settings.dailyReminder')}
              </AppText>
              <Switch
                value={notifyDaily}
                onValueChange={(v) => toggleNotify('notify_daily', v)}
                trackColor={{ true: colors.primary }}
              />
            </View>
          </Card>
        ) : null}

        <AppText style={[styles.section, { color: colors.text }]}>{t('settings.section.support')}</AppText>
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

        <AppText style={[styles.section, { color: colors.text }]}>{t('settings.section.data')}</AppText>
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
            onPress={onLogout}
            loading={loggingOut}
          />
        </View>
      </View>

      <CurrencyPickerModal
        visible={currencyOpen}
        selected={currency}
        onClose={() => setCurrencyOpen(false)}
        onSelect={onCurrencyChange}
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
