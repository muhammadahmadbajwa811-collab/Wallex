import FontAwesome from '@expo/vector-icons/FontAwesome';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { format, parseISO } from 'date-fns';
import { useCallback, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ButtonStack, Card, Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { exportAllUserData } from '@/lib/export';
import {
  deleteOwnAccount,
  ensureProfile,
  friendlyDbError,
  getAvatarSignedUrl,
  updateProfile,
  uploadAvatar,
} from '@/lib/profiles';
import { supabase } from '@/lib/supabase';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function initialsFrom(name: string, email?: string | null) {
  const source = name.trim() || email?.split('@')[0] || '?';
  return source.charAt(0).toUpperCase();
}

function authProviderLabel(user: { app_metadata?: { provider?: string }; identities?: { provider: string }[] } | null) {
  const provider =
    user?.app_metadata?.provider ||
    user?.identities?.[0]?.provider ||
    'email';
  if (provider === 'google') return 'Signed in with Google';
  return 'Signed in with Email';
}

export default function ProfileScreen() {
  const colors = Colors[useColorScheme()];
  const { user, signOut, isGuest } = useAuth();
  const { currency } = useCurrency();
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const isGoogle = (user?.app_metadata?.provider || user?.identities?.[0]?.provider) === 'google';

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const profile = await ensureProfile(user.id);
      setDisplayName(profile?.display_name?.trim() ?? '');
      setPhone(profile?.phone?.trim() ?? '');
      setAge(profile?.age != null ? String(profile.age) : '');
      const url = await getAvatarSignedUrl(profile?.avatar_path);
      setAvatarUrl(url);
    } catch {
      setDisplayName('');
      setAvatarUrl(null);
    }
    if (user.created_at) {
      try {
        setJoined(format(parseISO(user.created_at), 'MMM yyyy'));
      } catch {
        setJoined(null);
      }
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  async function onSaveProfile() {
    if (!user) return;
    setProfileError(null);
    const name = displayName.trim();
    const phoneVal = phone.trim();
    const digits = phoneVal.replace(/\D/g, '');
    if (!name) {
      setProfileError('Name is required.');
      return;
    }
    if (digits.length < 7 || digits.length > 15) {
      setProfileError('Enter a valid phone number (7–15 digits, any country).');
      return;
    }
    let ageVal: number | null = null;
    if (age.trim()) {
      const n = Number(age.trim());
      if (!Number.isInteger(n) || n < 13 || n > 120) {
        setProfileError('Age is optional. If you add it, use 13–120.');
        return;
      }
      ageVal = n;
    }
    setSavingProfile(true);
    try {
      await updateProfile(user.id, { display_name: name, phone: phoneVal, age: ageVal });
      showMessage('Saved', 'Your profile was updated.');
    } catch (err) {
      setProfileError(friendlyDbError(err));
    } finally {
      setSavingProfile(false);
    }
  }

  async function onPickPhoto() {
    if (!user) return;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showMessage('Permission needed', 'Allow photo access to set a profile picture.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.55,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled || !result.assets[0]?.uri) return;
    try {
      await uploadAvatar(user.id, result.assets[0].uri);
      await load();
      showMessage('Saved', 'Profile photo updated.');
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    }
  }

  async function onExport() {
    setExporting(true);
    try {
      await exportAllUserData({
        accountHolder: displayName || user?.email?.split('@')[0] || 'Account holder',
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

  async function onDeleteAccount() {
    const ok = await confirmAction(
      'Delete account',
      'This permanently deletes your account and all expenses, wallets, loans, and goals. This cannot be undone.'
    );
    if (!ok) return;
    const ok2 = await confirmAction('Final confirmation', 'Delete everything forever?');
    if (!ok2) return;
    setDeleting(true);
    try {
      await deleteOwnAccount();
      await signOut();
      showMessage('Account deleted', 'Your account and data were removed.');
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      setDeleting(false);
    }
  }

  const initials = initialsFrom(displayName, user?.email);

  return (
    <>
      <Stack.Screen options={{ title: 'Profile' }} />
      <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.inner}>
          <Card style={styles.heroCard}>
            <Pressable onPress={onPickPhoto} style={styles.avatarWrap} accessibilityLabel="Change photo">
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
              ) : (
                <View style={[styles.avatar, { backgroundColor: colors.primary }]}>
                  <Text style={styles.avatarText}>{initials}</Text>
                </View>
              )}
              <View style={[styles.cameraBadge, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <FontAwesome name="camera" size={12} color={colors.primary} />
              </View>
            </Pressable>
            <Text style={[styles.name, { color: colors.text }]}>
              {displayName || 'Your name'}
            </Text>
            <Text style={[styles.email, { color: colors.textMuted }]}>{user?.email ?? '—'}</Text>
            <Text style={[styles.meta, { color: colors.textMuted }]}>
              {authProviderLabel(user)}
              {joined ? ` · Joined ${joined}` : ''}
            </Text>
          </Card>

          {!isGuest ? (
            <>
          <Text style={[styles.section, { color: colors.text }]}>Your details</Text>
          <Card>
            <Label>Name</Label>
            <Field value={displayName} onChangeText={setDisplayName} placeholder="Your name" autoCapitalize="words" />
            <Label>Email</Label>
            <Field value={user?.email ?? ''} editable={false} />
            <Label>Phone</Label>
            <Field
              value={phone}
              onChangeText={setPhone}
              placeholder="+1 555 123 4567"
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
            />
            <Label>Age (optional)</Label>
            <Field
              value={age}
              onChangeText={setAge}
              placeholder="Optional"
              keyboardType="number-pad"
              style={{ marginBottom: 10 }}
            />
            {profileError ? (
              <Text style={{ color: colors.danger, marginBottom: 10 }}>{profileError}</Text>
            ) : null}
            <ButtonStack>
              <PrimaryButton label="Save profile" onPress={onSaveProfile} loading={savingProfile} gradient />
            </ButtonStack>
          </Card>
            </>
          ) : (
            <Card style={[styles.linkCard, { padding: 14, marginBottom: 8 }]}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>Guest profile</Text>
              <Text style={{ color: colors.textMuted, marginTop: 6, marginBottom: 12, lineHeight: 20 }}>
                Create an account to sync this phone’s data, add a name and photo, and unlock loans.
              </Text>
              <PrimaryButton label="Create account" onPress={() => router.push('/(auth)/signup')} gradient />
            </Card>
          )}

          <Text style={[styles.section, { color: colors.text }]}>Security</Text>
          <Card style={styles.linkCard}>
            <Pressable onPress={() => router.push('/app-lock')} style={styles.linkRow}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>App lock (PIN / fingerprint)</Text>
              <Text style={{ color: colors.primary }}>›</Text>
            </Pressable>
            {!isGuest && !isGoogle ? (
              <Pressable onPress={() => router.push('/change-password')} style={styles.linkRow}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>Change password</Text>
                <Text style={{ color: colors.primary }}>›</Text>
              </Pressable>
            ) : null}
            {!isGuest ? (
            <Pressable
              onPress={() => {
                setResetEmail(user?.email ?? '');
                setForgotOpen(true);
              }}
              style={styles.linkRow}>
              <Text style={{ color: colors.primary, fontWeight: '600' }}>Forgot password</Text>
              <Text style={{ color: colors.primary }}>›</Text>
            </Pressable>
            ) : null}
          </Card>

          {!isGuest ? (
          <>
          <Text style={[styles.section, { color: colors.text }]}>Data</Text>
          <Card style={styles.linkCard}>
            <Pressable onPress={onExport} style={styles.linkRow} disabled={exporting}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>
                {exporting ? 'Exporting…' : 'Export my data'}
              </Text>
              <Text style={{ color: colors.primary }}>›</Text>
            </Pressable>
          </Card>
          </>
          ) : null}

          <View style={styles.actions}>
            <ButtonStack>
            <PrimaryButton
              label={isGuest ? 'Leave guest mode' : 'Log out'}
              variant="danger"
              onPress={onLogout}
              loading={loggingOut}
            />
            {!isGuest ? (
              <PrimaryButton
                label="Delete account"
                variant="danger"
                onPress={onDeleteAccount}
                loading={deleting}
              />
            ) : null}
            </ButtonStack>
          </View>
        </View>
      </ScrollView>

      <Modal visible={forgotOpen} transparent animationType="fade" onRequestClose={() => setForgotOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setForgotOpen(false)}>
          <Pressable style={[styles.modalSheet, { backgroundColor: colors.card }]} onPress={() => undefined}>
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
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40 },
  heroCard: { alignItems: 'center', paddingVertical: 22 },
  avatarWrap: { position: 'relative', marginBottom: 12 },
  avatar: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: { width: 84, height: 84, borderRadius: 42 },
  avatarText: { color: '#fff', fontSize: 32, fontWeight: '800' },
  cameraBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 22, fontWeight: '800' },
  email: { marginTop: 4, fontSize: 14 },
  meta: { marginTop: 6, fontSize: 12, fontWeight: '600' },
  section: { marginTop: 22, marginBottom: 10, fontSize: 18, fontWeight: '800' },
  linkCard: { paddingVertical: 4, borderRadius: 18 },
  linkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
  },
  actions: { marginTop: 28 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheet: { borderRadius: 20, padding: 20 },
  modalTitle: { fontSize: 20, fontWeight: '800', marginBottom: 12 },
});
