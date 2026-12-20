import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { CurrencyPickerModal } from '@/components/CurrencyPickerModal';
import { ThemeTogglePill } from '@/components/ThemeTogglePill';
import { PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import type { ThemeMode } from '@/constants/Colors';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import { CURRENCIES, getCurrencyInfo, useCurrency, type CurrencyCode } from '@/lib/currency';
import { exportAllExpensesCsv, exportFullStatementPdf } from '@/lib/export';
import { APP_LANGUAGES, useLanguage } from '@/lib/i18n';
import { ensureNotificationPermissions, scheduleDailyExpenseReminder } from '@/lib/notifications';
import { beginOnboardingPreview } from '@/lib/onboarding';
import {
  ensureProfile,
  friendlyDbError,
  peekCachedAvatarUrl,
  resolveAvatarDisplayUrl,
  updateProfile,
} from '@/lib/profiles';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { getStorageMode, type StorageMode } from '@/lib/storageMode';
import { useTheme } from '@/lib/theme';
import { getCaptureListenerHealth } from '@/lib/transactionCapture';
import { getCapturePrefs } from '@/lib/transactionCapture/prefs';
import { listPendingCapture, subscribeCaptureQueue } from '@/lib/transactionCapture/store';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function SettingsRow({
  label,
  icon,
  onPress,
  colors,
  valueText,
  badge,
  badgeTone,
  muted,
  dangerIcon,
  disabled,
  showDivider = true,
  rightElement,
}: {
  label: string;
  icon: ComponentProps<typeof FontAwesome>['name'];
  onPress?: () => void;
  colors: {
    text: string;
    textMuted: string;
    primary: string;
    primarySoft: string;
    border: string;
    danger: string;
    success: string;
  };
  valueText?: string;
  badge?: string;
  badgeTone?: 'live' | 'pending' | 'muted';
  muted?: boolean;
  dangerIcon?: boolean;
  disabled?: boolean;
  showDivider?: boolean;
  rightElement?: React.ReactNode;
}) {
  const badgeBg =
    badgeTone === 'live'
      ? '#16A34A'
      : badgeTone === 'pending'
        ? colors.primary
        : colors.primarySoft;
  const badgeFg = badgeTone === 'muted' ? colors.primary : '#FFFFFF';

  const content = (
    <View
      style={[
        styles.row,
        showDivider && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
      ]}>
      <View
        style={[
          styles.rowIcon,
          { backgroundColor: dangerIcon ? `${colors.danger}1A` : colors.primarySoft },
        ]}>
        <FontAwesome
          name={icon}
          size={14}
          color={dangerIcon ? colors.danger : colors.primary}
        />
      </View>

      <AppText
        style={{
          color: muted ? colors.textMuted : colors.text,
          fontWeight: '700',
          fontSize: 15,
          letterSpacing: -0.15,
          flex: 1,
        }}
        numberOfLines={1}>
        {label}
      </AppText>

      {rightElement ? (
        rightElement
      ) : (
        <View style={styles.rowRight}>
          {valueText ? (
            <AppText
              style={{
                color: colors.textMuted,
                fontSize: 13,
                fontWeight: '600',
              }}
              numberOfLines={1}>
              {valueText}
            </AppText>
          ) : null}
          {badge ? (
            <View style={[styles.badgePill, { backgroundColor: badgeBg }]}>
              <AppText style={{ color: badgeFg, fontSize: 11, fontWeight: '800' }}>
                {badge}
              </AppText>
            </View>
          ) : null}
          <FontAwesome name="angle-right" size={17} color={colors.textMuted} />
        </View>
      )}
    </View>
  );

  if (!onPress) return content;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({ opacity: pressed ? 0.72 : 1 })}>
      {content}
    </Pressable>
  );
}

function initialsFrom(name?: string | null, email?: string | null): string {
  const src = (name || email || 'W').trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

function storageModeLabel(mode: StorageMode): string {
  if (mode === 'local') return 'This phone';
  if (mode === 'cloud') return 'Cloud';
  return 'Phone + Cloud';
}

export default function SettingsScreen() {
  useFocusedStatusBar('light');
  const scheme = useColorScheme();
  const colors = Colors[scheme];
  const isDark = scheme === 'dark';
  const insets = useSafeAreaInsets();
  const { t, code: langCode } = useLanguage();
  const { resolved, setMode } = useTheme();
  const { user, signOut, isGuest } = useAuth();
  const router = useRouter();
  const { currency, setCurrency } = useCurrency();

  const [displayName, setDisplayName] = useState<string>('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [storageMode, setStorageModeState] = useState<StorageMode>('both');
  const [notifyDaily, setNotifyDaily] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [exportingKind, setExportingKind] = useState<'pdf' | 'csv' | null>(null);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [pendingChecks, setPendingChecks] = useState(0);
  const [captureBadge, setCaptureBadge] = useState<string | undefined>(undefined);
  const [captureBadgeTone, setCaptureBadgeTone] = useState<'live' | 'muted'>('muted');

  const exportBusyRef = useRef(false);
  const logoutBusyRef = useRef(false);
  const notifyBusyRef = useRef(false);

  const loadCaptureMeta = useCallback(async () => {
    if (!user || isGuest || Platform.OS !== 'android') {
      setPendingChecks(0);
      setCaptureBadge(undefined);
      setCaptureBadgeTone('muted');
      return;
    }
    const [pending, prefs, health] = await Promise.all([
      listPendingCapture(user.id).catch(() => []),
      getCapturePrefs(user.id).catch(() => null),
      getCaptureListenerHealth().catch(() => null),
    ]);
    setPendingChecks(pending.length);
    if (!prefs?.enabled) {
      setCaptureBadge('Off');
      setCaptureBadgeTone('muted');
    } else if (health?.accessGranted && health?.serviceBound) {
      setCaptureBadge(prefs.mode === 'auto' ? 'Auto' : 'Live');
      setCaptureBadgeTone('live');
    } else {
      setCaptureBadge(prefs.mode === 'auto' ? 'Auto' : 'On');
      setCaptureBadgeTone('muted');
    }
  }, [user, isGuest]);

  const loadProfileAndStorage = useCallback(async () => {
    if (!user) return;
    try {
      const sMode = await getStorageMode(user.id).catch(() => (isGuest ? 'local' : 'both') as StorageMode);
      setStorageModeState(sMode);

      if (isGuest) {
        setDisplayName('Guest account');
        setAvatarUrl(null);
        return;
      }
      const profile = await ensureProfile(user.id);
      if (profile) {
        setDisplayName(profile.display_name?.trim() || '');
        setNotifyDaily(profile.notify_daily);
        if (CURRENCIES.some((c) => c.code === profile.currency)) {
          await setCurrency(profile.currency as CurrencyCode);
        }
        const cachedAvatar = peekCachedAvatarUrl(profile.avatar_path);
        if (cachedAvatar) setAvatarUrl(cachedAvatar);
        const url = await resolveAvatarDisplayUrl({
          avatarPath: profile.avatar_path,
          authMeta: (user.user_metadata as Record<string, unknown> | null) ?? null,
          userId: user.id,
        }).catch(() => null);
        setAvatarUrl(url);
      }
    } catch {
      // keep existing UI state
    }
  }, [user, isGuest, setCurrency]);

  useFocusEffect(
    useCallback(() => {
      void loadCaptureMeta();
      void loadProfileAndStorage();
      return subscribeCaptureQueue(() => {
        void loadCaptureMeta();
      });
    }, [loadCaptureMeta, loadProfileAndStorage])
  );

  useEffect(() => {
    void loadProfileAndStorage();
  }, [loadProfileAndStorage]);

  async function onThemeToggle(nextDark: boolean) {
    const next: ThemeMode = nextDark ? 'dark' : 'light';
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

  const currencyInfo = getCurrencyInfo(currency);
  const currencyValue = `${currency}${currencyInfo ? ` · ${currencyInfo.symbol}` : ''}`;
  const currentLangLabel =
    APP_LANGUAGES.find((l) => l.code === langCode)?.label ?? 'English';
  const showAndroidCapture = !isGuest && Platform.OS === 'android';
  const profileTitle =
    displayName ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    (isGuest ? 'Guest Mode' : 'Wallex User');
  const profileSub = isGuest
    ? 'Data stored on this phone only'
    : user?.email ?? t('settings.subtitleAccount');

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 32 }}
      showsVerticalScrollIndicator={false}>
      {/* Compact Signature Wallex Orange Header */}
      <LinearGradient
        colors={['#FF5B3D', '#FF3B2F']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.hero, { paddingTop: Math.max(insets.top, 14) + 12 }]}>
        <View style={styles.heroTopRow}>
          <AppText style={styles.heroTitle}>{t('settings.title')}</AppText>
          <Pressable
            onPress={() => router.push('/search')}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Search transactions"
            style={styles.heroIconBtn}>
            <FontAwesome name="search" size={16} color="#FFFFFF" />
          </Pressable>
        </View>
      </LinearGradient>

      <View style={styles.inner}>
        {/* Overlapping Profile Banner Card */}
        <Pressable
          onPress={() => router.push('/profile')}
          style={({ pressed }) => [
            styles.profileCard,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              opacity: pressed ? 0.92 : 1,
            },
          ]}>
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={styles.avatarImg} />
          ) : (
            <View style={[styles.avatarFallback, { backgroundColor: colors.primarySoft }]}>
              <AppText style={{ color: colors.primary, fontWeight: '800', fontSize: 17 }}>
                {initialsFrom(displayName, user?.email)}
              </AppText>
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText
              style={{ color: colors.text, fontWeight: '800', fontSize: 16, letterSpacing: -0.2 }}
              numberOfLines={1}>
              {profileTitle}
            </AppText>
            <AppText
              style={{ color: colors.textMuted, fontSize: 13, marginTop: 2, fontWeight: '500' }}
              numberOfLines={1}>
              {profileSub}
            </AppText>
          </View>
          <FontAwesome name="angle-right" size={19} color={colors.textMuted} />
        </Pressable>

        {/* Guest upgrade card */}
        {isGuest ? (
          <View
            style={[
              styles.groupCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                padding: 18,
                marginTop: 14,
              },
            ]}>
            <AppText style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>
              {t('settings.keepDataTitle')}
            </AppText>
            <AppText
              style={{
                color: colors.textMuted,
                marginTop: 6,
                marginBottom: 14,
                lineHeight: 20,
                fontSize: 13,
              }}>
              {t('settings.keepDataBody')}
            </AppText>
            <PrimaryButton
              label={t('settings.createAccount')}
              onPress={() => router.push('/(auth)/signup')}
              gradient
            />
          </View>
        ) : null}

        {/* Preferences Card (Single Sun↔Moon Theme Switch + Display Currency + Language) */}
        <View
          style={[
            styles.groupCard,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              marginTop: 14,
            },
          ]}>
          <SettingsRow
            label="Theme"
            icon={isDark ? 'moon-o' : 'sun-o'}
            colors={colors}
            rightElement={
              <ThemeTogglePill
                isDark={resolved === 'dark'}
                onToggle={(nextDark) => void onThemeToggle(nextDark)}
              />
            }
          />
          <SettingsRow
            label={t('settings.displayCurrency')}
            icon="money"
            valueText={currencyValue}
            onPress={() => setCurrencyOpen(true)}
            colors={colors}
          />
          <SettingsRow
            label={t('settings.language')}
            icon="globe"
            valueText={currentLangLabel}
            onPress={() => router.push('/language' as Href)}
            colors={colors}
            showDivider={false}
          />
        </View>

        {/* Auto Capture Section (Android signed-in users) */}
        {showAndroidCapture ? (
          <>
            <AppText style={[styles.sectionLabel, { color: colors.textMuted }]}>
              AUTO CAPTURE
            </AppText>
            <View
              style={[
                styles.groupCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <SettingsRow
                label={t('settings.transactionCapture')}
                icon="bell"
                badge={captureBadge}
                badgeTone={captureBadgeTone}
                onPress={() => router.push('/transaction-capture' as Href)}
                colors={colors}
              />
              <SettingsRow
                label={t('settings.balanceChecks')}
                icon="check-square-o"
                badge={pendingChecks > 0 ? `${pendingChecks} pending` : undefined}
                badgeTone={pendingChecks > 0 ? 'pending' : 'muted'}
                onPress={() => router.push('/balance-checks' as Href)}
                colors={colors}
              />
              <SettingsRow
                label="Categories & keywords"
                icon="tags"
                onPress={() => router.push('/capture-keywords' as Href)}
                colors={colors}
              />
              <SettingsRow
                label={t('settings.blockedKeywords')}
                icon="ban"
                onPress={() => router.push('/blocked-keywords' as Href)}
                colors={colors}
                showDivider={false}
              />
            </View>
          </>
        ) : null}

        {/* Money & Storage Section */}
        <AppText style={[styles.sectionLabel, { color: colors.textMuted }]}>
          MONEY &amp; STORAGE
        </AppText>
        <View
          style={[
            styles.groupCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}>
          {!isGuest && !showAndroidCapture ? (
            <SettingsRow
              label="Categories & keywords"
              icon="tags"
              onPress={() => router.push('/capture-keywords' as Href)}
              colors={colors}
            />
          ) : null}
          {!isGuest ? (
            <>
              <SettingsRow
                label={t('settings.goals')}
                icon="bullseye"
                onPress={() => router.push('/goals')}
                colors={colors}
              />
              <SettingsRow
                label="Subscriptions & Recurring"
                icon="repeat"
                onPress={() => router.push('/subscriptions')}
                colors={colors}
              />
            </>
          ) : null}
          <SettingsRow
            label={t('settings.storage')}
            icon="database"
            valueText={storageModeLabel(storageMode)}
            onPress={() => router.push('/storage' as Href)}
            colors={colors}
            showDivider={!isGuest}
          />
          {!isGuest ? (
            <>
              <SettingsRow
                label={exportingKind === 'pdf' ? 'Preparing PDF…' : 'Export full PDF statement'}
                icon="file-pdf-o"
                onPress={() => void onExportPdf()}
                colors={colors}
                muted={exportingKind === 'pdf'}
                disabled={exportingKind != null}
              />
              <SettingsRow
                label={exportingKind === 'csv' ? 'Preparing CSV…' : 'Export all transactions (CSV)'}
                icon="table"
                onPress={() => void onExportCsv()}
                colors={colors}
                muted={exportingKind === 'csv'}
                disabled={exportingKind != null}
              />
              <SettingsRow
                label={t('settings.dailyReminder')}
                icon="clock-o"
                colors={colors}
                showDivider={false}
                rightElement={
                  <Switch
                    value={notifyDaily}
                    onValueChange={(v) => void toggleNotify(v)}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#FFFFFF"
                  />
                }
              />
            </>
          ) : null}
        </View>

        {/* Support & Data Section */}
        <AppText style={[styles.sectionLabel, { color: colors.textMuted }]}>
          SUPPORT &amp; DATA
        </AppText>
        <View
          style={[
            styles.groupCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}>
          <SettingsRow
            label={t('settings.helpCentre')}
            icon="life-ring"
            onPress={() => router.push('/help-centre' as Href)}
            colors={colors}
          />
          <SettingsRow
            label={t('settings.privacyPolicy')}
            icon="shield"
            onPress={() => router.push('/privacy-policy' as Href)}
            colors={colors}
          />
          <SettingsRow
            label={t('settings.howItWorks')}
            icon="info-circle"
            onPress={() => {
              beginOnboardingPreview();
              router.push('/onboarding?preview=1');
            }}
            colors={colors}
          />
          <SettingsRow
            label={t('settings.eraseData')}
            icon="trash"
            dangerIcon
            onPress={() => router.push('/erase-data' as Href)}
            colors={colors}
            showDivider={false}
          />
        </View>

        <View style={styles.logoutWrap}>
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
  hero: {
    paddingHorizontal: 20,
    paddingBottom: 46,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  heroIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inner: {
    paddingHorizontal: 18,
    marginTop: -28,
  },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 14,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  avatarImg: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  avatarFallback: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionLabel: {
    marginTop: 22,
    marginBottom: 8,
    marginLeft: 6,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
    textTransform: 'uppercase',
  },
  groupCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  rowIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badgePill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  logoutWrap: {
    marginTop: 24,
  },
});
