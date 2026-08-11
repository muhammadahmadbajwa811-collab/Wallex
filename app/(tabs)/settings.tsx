import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { Card, Field, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import type { ThemeMode } from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { CURRENCIES, useCurrency, type CurrencyCode } from '@/lib/currency';
import { clearOnboardingComplete } from '@/lib/onboarding';
import { ensureProfile, updateProfile, friendlyDbError } from '@/lib/profiles';
import { scheduleDailyExpenseReminder } from '@/lib/notifications';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

export default function SettingsScreen() {
  const colors = Colors[useColorScheme()];
  const { mode, setMode } = useTheme();
  const { user, signOut } = useAuth();
  const router = useRouter();
  const { currency, setCurrency } = useCurrency();
  const [displayName, setDisplayName] = useState('');
  const [notifyDaily, setNotifyDaily] = useState(false);
  const [notifyBudget, setNotifyBudget] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);

  const loadProfile = useCallback(async () => {
    if (!user) return;
    try {
      const profile = await ensureProfile(user.id);
      if (profile) {
        setDisplayName(profile.display_name ?? '');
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
    await setCurrency(code);
    if (user) {
      try {
        await updateProfile(user.id, { currency: code });
      } catch {
        // ignore
      }
    }
  }

  async function saveDisplayName() {
    if (!user) return;
    setSavingName(true);
    try {
      await ensureProfile(user.id);
      await updateProfile(user.id, { display_name: displayName.trim() || null });
      const refreshed = await ensureProfile(user.id);
      setDisplayName(refreshed?.display_name ?? '');
      showMessage('Saved', 'Your display name was updated.');
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      setSavingName(false);
    }
  }

  async function toggleNotify(key: 'notify_daily' | 'notify_budget', value: boolean) {
    if (!user) return;
    if (key === 'notify_daily') setNotifyDaily(value);
    else setNotifyBudget(value);
    try {
      await updateProfile(user.id, { [key]: value });
      if (key === 'notify_daily') {
        await scheduleDailyExpenseReminder(value);
      }
    } catch (err) {
      if (key === 'notify_daily') setNotifyDaily(!value);
      else setNotifyBudget(!value);
      showMessage('Error', friendlyDbError(err));
    }
  }

  function onForgotPassword() {
    setResetEmail(user?.email ?? '');
    setForgotOpen(true);
  }

  async function sendResetEmail() {
    const target = resetEmail.trim();
    if (!target) {
      showMessage('Email required', 'Enter your email address.');
      return;
    }
    setResetLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(target);
    setResetLoading(false);
    if (error) showMessage('Error', error.message);
    else {
      setForgotOpen(false);
      showMessage('Check your email', 'Password reset link sent.');
    }
  }

  async function onResetOnboarding() {
    if (!user) return;
    const ok = await confirmAction(
      'Reset onboarding',
      'Show the welcome slides again on next launch?'
    );
    if (!ok) return;
    try {
      await clearOnboardingComplete(user.id);
      await updateProfile(user.id, { onboarding_done: false });
      router.push('/onboarding');
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    }
  }

  async function onLogout() {
    const ok = await confirmAction('Log out', 'Are you sure you want to log out?');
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

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title="Profile"
        subtitle={user?.email ?? 'Account preferences'}
        compact
      />

      <View style={styles.inner}>
        <Text style={[styles.section, { color: colors.text }]}>Theme</Text>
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

        <Text style={[styles.section, { color: colors.text }]}>Display name</Text>
        <Card>
          <Field
            value={displayName}
            onChangeText={setDisplayName}
            placeholder="Your name"
            style={{ marginBottom: 10 }}
          />
          <PrimaryButton label="Save name" onPress={saveDisplayName} loading={savingName} />
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>Currency</Text>
        <Card>
          <View style={styles.currencyWrap}>
            {CURRENCIES.map((item) => {
              const selected = currency === item.code;
              return (
                <Pressable
                  key={item.code}
                  onPress={() => onCurrencyChange(item.code)}
                  style={[
                    styles.currencyChip,
                    {
                      backgroundColor: selected ? colors.primary : colors.background,
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: selected ? '#fff' : colors.text, fontWeight: '700' }}>
                    {item.code}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>Manage</Text>
        <Card style={styles.linkCard}>
          <Pressable onPress={() => router.push('/goals')} style={styles.linkRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Goals & savings</Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/tasks')} style={styles.linkRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Reminders & tasks</Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/subscriptions')} style={styles.linkRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Subscriptions</Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/budget-form')} style={styles.linkRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Monthly budget</Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/recurring-form')} style={styles.linkRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Recurring rules</Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/search')} style={styles.linkRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Search transactions</Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>Notifications</Text>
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

        <Text style={[styles.section, { color: colors.text }]}>Account</Text>
        <Card>
          <Pressable onPress={onForgotPassword} style={styles.linkRow}>
            <Text style={{ color: colors.primary, fontWeight: '600' }}>Forgot password</Text>
          </Pressable>
          <Pressable onPress={onResetOnboarding} style={styles.linkRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Reset onboarding</Text>
          </Pressable>
        </Card>

        <Card style={[styles.backup, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
          <Text style={{ color: colors.primaryDark, fontWeight: '600', lineHeight: 20 }}>
            Backup reminder: Export CSV from Summary monthly and keep a copy of your Supabase project.
          </Text>
        </Card>

        <View style={styles.logout}>
          <PrimaryButton label="Log out" variant="danger" onPress={onLogout} loading={loggingOut} />
        </View>
      </View>

      <Modal visible={forgotOpen} transparent animationType="fade" onRequestClose={() => setForgotOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setForgotOpen(false)}>
          <Pressable
            style={[styles.modalSheet, { backgroundColor: colors.card }]}
            onPress={() => undefined}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Reset password</Text>
            <Field
              autoCapitalize="none"
              keyboardType="email-address"
              value={resetEmail}
              onChangeText={setResetEmail}
              placeholder="you@email.com"
              style={{ marginBottom: 12 }}
            />
            <PrimaryButton label="Send reset link" onPress={sendResetEmail} loading={resetLoading} gradient />
          </Pressable>
        </Pressable>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40, marginTop: -8 },
  section: { marginTop: 20, marginBottom: 10, fontSize: 18, fontWeight: '800' },
  chipRow: { flexDirection: 'row', gap: 8 },
  chip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  currencyWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  currencyChip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  linkCard: { paddingVertical: 4, borderRadius: 18 },
  linkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
  },
  backup: { marginTop: 20, borderRadius: 18 },
  logout: { marginTop: 28 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheet: {
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 12,
  },
});
