import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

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
import { confirmAction, showMessage } from '@/lib/uiFeedback';
import { useWeekStart } from '@/lib/weekStart';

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
      <Text style={{ color: muted ? colors.textMuted : colors.text, fontWeight: '600', flex: 1 }}>
        {label}
      </Text>
      <Text style={{ color: colors.primary }}>›</Text>
    </Pressable>
  );
}

export default function SettingsScreen() {
  const colors = Colors[useColorScheme()];
  const { mode, setMode } = useTheme();
  const { weekStartsOn, setWeekStartsOn } = useWeekStart();
  const { user, signOut, isGuest } = useAuth();
  const router = useRouter();
  const { currency, setCurrency } = useCurrency();
  const [notifyDaily, setNotifyDaily] = useState(false);
  const [notifyBudget, setNotifyBudget] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [currencyOpen, setCurrencyOpen] = useState(false);

  const loadProfile = useCallback(async () => {
    if (!user) return;
    try {
      const profile = await ensureProfile(user.id);
      if (profile) {
        setNotifyDaily(profile.notify_daily);
        setNotifyBudget(profile.notify_budget);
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

  async function toggleNotify(key: 'notify_daily' | 'notify_budget', value: boolean) {
    if (!user) return;

    if (value) {
      const allowed = await ensureNotificationPermissions({ offerSettings: true });
      if (!allowed) {
        // Keep switch off until the user grants permission (possibly via Settings).
        if (key === 'notify_daily') setNotifyDaily(false);
        else setNotifyBudget(false);
        return;
      }
    }

    if (key === 'notify_daily') setNotifyDaily(value);
    else setNotifyBudget(value);
    try {
      await updateProfile(user.id, { [key]: value });
      if (key === 'notify_daily') {
        const scheduled = await scheduleDailyExpenseReminder(value, { offerSettings: false });
        if (value && scheduled === false) {
          setNotifyDaily(false);
          await updateProfile(user.id, { notify_daily: false }).catch(() => undefined);
          showMessage(
            'Permission needed',
            'Turn on notifications in Settings, then enable Daily reminder again.'
          );
        }
      }
    } catch (err) {
      if (key === 'notify_daily') setNotifyDaily(!value);
      else setNotifyBudget(!value);
      showMessage('Error', friendlyDbError(err));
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
      showMessage('Exported', 'Your PDF statement and CSV backup are ready.');
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      setExporting(false);
    }
  }

  async function onLogout() {
    const ok = await confirmAction(
      isGuest ? 'Leave guest mode' : 'Log out',
      isGuest
        ? 'You’ll go back to the login screen. Guest data stays on this phone until you uninstall the app.'
        : 'Are you sure you want to log out?'
    );
    if (!ok) return;
    setLoggingOut(true);
    await signOut();
    setLoggingOut(false);
  }

  const themeOptions: { key: ThemeMode; label: string }[] = [
    { key: 'light', label: 'Light' },
    { key: 'dark', label: 'Dark' },
    { key: 'system', label: 'System' },
  ];

  const currencyInfo = getCurrencyInfo(currency);

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title="More"
        subtitle={isGuest ? 'Guest · data stays on this phone' : user?.email ?? 'Account preferences'}
        compact
      />

      <View style={styles.inner}>
        {isGuest ? (
          <Card style={[styles.linkCard, { marginBottom: 8, padding: 14 }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>
              Keep this data
            </Text>
            <Text style={{ color: colors.textMuted, marginTop: 6, marginBottom: 12, lineHeight: 20 }}>
              Guest mode is temporary. Create an account to move these transactions to the cloud.
              Uninstalling the app deletes them.
            </Text>
            <PrimaryButton label="Create account" onPress={() => router.push('/(auth)/signup')} gradient />
          </Card>
        ) : null}

        <Text style={[styles.section, { color: colors.text }]}>Account</Text>
        <Card style={styles.linkCard}>
          <LinkRow
            label="Profile"
            icon="user"
            onPress={() => router.push('/profile')}
            colors={colors}
          />
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>Appearance</Text>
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
                <Text style={{ color: selected ? '#fff' : colors.text, fontWeight: '700' }}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Card style={[styles.linkCard, { marginTop: 12 }]}>
          <View style={{ paddingHorizontal: 4, paddingTop: 8, paddingBottom: 4 }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Week starts on</Text>
            <Text style={{ color: colors.textMuted, marginTop: 2, fontSize: 13, marginBottom: 10 }}>
              Used on Home and Stats for this week
            </Text>
            <View style={styles.chipRow}>
              {(
                [
                  { key: 1 as const, label: 'Monday' },
                  { key: 0 as const, label: 'Sunday' },
                ] as const
              ).map((opt) => {
                const selected = weekStartsOn === opt.key;
                return (
                  <Pressable
                    key={String(opt.key)}
                    onPress={() => void setWeekStartsOn(opt.key)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: selected ? colors.primary : colors.backgroundAlt,
                        borderColor: selected ? colors.primary : colors.border,
                      },
                    ]}>
                    <Text style={{ color: selected ? '#fff' : colors.text, fontWeight: '700' }}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Card>

        <Card style={[styles.linkCard, { marginTop: 12 }]}>
          <Pressable onPress={() => setCurrencyOpen(true)} style={styles.linkRow}>
            <View style={[styles.linkIcon, { backgroundColor: colors.primarySoft }]}>
              <FontAwesome name="money" size={14} color={colors.primary} />
            </View>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>Display currency</Text>
              <Text style={{ color: colors.textMuted, marginTop: 2, fontSize: 13 }}>
                {currency}
                {currencyInfo ? ` · ${currencyInfo.symbol}` : ''} — symbol only, no conversion
              </Text>
            </View>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>Money tools</Text>
        <Card style={styles.linkCard}>
          <LinkRow
            label="Categories"
            icon="tags"
            onPress={() => router.push('/categories')}
            colors={colors}
          />
          {!isGuest ? (
            <>
              <LinkRow
                label="Goals & savings"
                icon="flag"
                onPress={() => router.push('/goals')}
                colors={colors}
              />
              <LinkRow
                label="Reminders & tasks"
                icon="check-square-o"
                onPress={() => router.push('/tasks')}
                colors={colors}
              />
              <LinkRow
                label="Subscriptions"
                icon="refresh"
                onPress={() => router.push('/subscriptions')}
                colors={colors}
              />
            </>
          ) : null}
          <LinkRow
            label="Budgets"
            icon="pie-chart"
            onPress={() => router.push('/budget-form')}
            colors={colors}
          />
          {!isGuest ? (
            <LinkRow
              label="Recurring rules"
              icon="repeat"
              onPress={() => router.push('/recurring-form')}
              colors={colors}
            />
          ) : null}
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>Data</Text>
        <Card style={styles.linkCard}>
          <LinkRow
            label="Search transactions"
            icon="search"
            onPress={() => router.push('/search')}
            colors={colors}
          />
          {!isGuest ? (
            <LinkRow
              label={exporting ? 'Exporting…' : 'Export my data'}
              icon="download"
              onPress={onExport}
              colors={colors}
              muted={exporting}
            />
          ) : null}
        </Card>

        {!isGuest ? (
          <>
            <Text style={[styles.section, { color: colors.text }]}>Reminders</Text>
            <Card>
              <View style={styles.switchRow}>
                <Text style={{ color: colors.text, flex: 1 }}>Daily reminder</Text>
                <Switch
                  value={notifyDaily}
                  onValueChange={(v) => toggleNotify('notify_daily', v)}
                  trackColor={{ true: colors.primary }}
                />
              </View>
              <View style={styles.switchRow}>
                <Text style={{ color: colors.text, flex: 1 }}>Budget alerts</Text>
                <Switch
                  value={notifyBudget}
                  onValueChange={(v) => toggleNotify('notify_budget', v)}
                  trackColor={{ true: colors.primary }}
                />
              </View>
            </Card>
          </>
        ) : null}

        <Text style={[styles.section, { color: colors.text }]}>App</Text>
        <Card style={styles.linkCard}>
          <LinkRow
            label="View welcome slides"
            icon="info-circle"
            onPress={() => {
              beginOnboardingPreview();
              router.push('/onboarding?preview=1');
            }}
            colors={colors}
          />
        </Card>

        <View style={styles.logout}>
          <PrimaryButton
            label={isGuest ? 'Leave guest mode' : 'Log out'}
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
  inner: { padding: 16, paddingBottom: 40, marginTop: -8 },
  section: { marginTop: 20, marginBottom: 10, fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  chipRow: { flexDirection: 'row', gap: 8 },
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
    paddingVertical: 12,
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
    paddingVertical: 8,
  },
  logout: { marginTop: 28 },
});
