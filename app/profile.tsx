import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format, parseISO } from 'date-fns';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ButtonStack, Card, Field, Label, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { getAuthRedirectUri, useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { eraseUserData } from '@/lib/eraseData';
import { exportAllExpensesCsv, exportFullStatementPdf } from '@/lib/export';
import { useLanguage } from '@/lib/i18n';
import {
  authPictureUrl,
  ensureProfile,
  friendlyDbError,
  peekCachedAvatarUrl,
  resolveAvatarDisplayUrl,
  updateProfile,
  uploadAvatar,
} from '@/lib/profiles';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { supabase } from '@/lib/supabase';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function initialsFrom(name: string, email?: string | null) {
  const source = name.trim() || email?.split('@')[0] || '?';
  return source.charAt(0).toUpperCase();
}

export default function ProfileScreen() {
  const scheme = useColorScheme();
  useFocusedStatusBar(scheme === 'dark' ? 'light' : 'dark');
  const colors = Colors[scheme];
  const { t } = useLanguage();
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
  const [exportingKind, setExportingKind] = useState<'pdf' | 'csv' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);

  const busyDeleteRef = useRef(false);
  const busyLogoutRef = useRef(false);
  const busyExportRef = useRef(false);

  const isGoogle =
    !isGuest && (user?.app_metadata?.provider || user?.identities?.[0]?.provider) === 'google';

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const profile = await ensureProfile(user.id);
      setDisplayName(profile?.display_name?.trim() ?? '');
      setPhone(profile?.phone?.trim() ?? '');
      setAge(profile?.age != null ? String(profile.age) : '');
      const avatarPath = profile?.avatar_path ?? null;
      const oauthPic = authPictureUrl(user.user_metadata as Record<string, unknown>);
      if (avatarPath) {
        const cached = peekCachedAvatarUrl(avatarPath);
        if (cached) setAvatarUrl(cached);
      } else if (oauthPic) {
        setAvatarUrl(oauthPic);
      }
      const url = await resolveAvatarDisplayUrl({
        avatarPath,
        authMeta: user.user_metadata as Record<string, unknown>,
        userId: user.id,
      });
      if (url) setAvatarUrl(url);
      else if (!avatarPath && !oauthPic) setAvatarUrl(null);
    } catch {
      setDisplayName('');
    }
    if (user.created_at && !isGuest) {
      try {
        setJoined(format(parseISO(user.created_at), 'MMM yyyy'));
      } catch {
        setJoined(null);
      }
    } else {
      setJoined(null);
    }
  }, [user, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  async function onSaveProfile() {
    if (!user || isGuest || savingProfile) return;
    setProfileError(null);
    const name = displayName.trim();
    const phoneVal = phone.trim();
    const digits = phoneVal.replace(/\D/g, '');
    if (!name) {
      setProfileError('Name is required.');
      return;
    }
    if (phoneVal.length > 0 && (digits.length < 7 || digits.length > 15)) {
      setProfileError('Phone is optional. If entered, use 7–15 digits.');
      return;
    }
    let ageVal: number | null = null;
    if (age.trim()) {
      const n = Number(age.trim());
      if (!Number.isInteger(n) || n < 13 || n > 120) {
        setProfileError('Age is optional. If entered, use 13–120.');
        return;
      }
      ageVal = n;
    }
    setSavingProfile(true);
    try {
      await updateProfile(user.id, {
        display_name: name,
        phone: phoneVal || null,
        age: ageVal,
      });
      showMessage('Saved', 'Your profile was updated.');
    } catch (err) {
      setProfileError(friendlyDbError(err));
    } finally {
      setSavingProfile(false);
    }
  }

  async function onPickPhoto() {
    if (!user || isGuest) return;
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
    const picked = result.assets[0].uri;
    setAvatarUrl(picked);
    try {
      const path = await uploadAvatar(user.id, picked);
      const url = await resolveAvatarDisplayUrl({
        avatarPath: path,
        authMeta: user.user_metadata as Record<string, unknown>,
      });
      if (url) setAvatarUrl(url);
      showMessage('Saved', 'Profile photo updated.');
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
      await load();
    }
  }

  async function onExportPdf() {
    if (busyExportRef.current) return;
    busyExportRef.current = true;
    setExportingKind('pdf');
    try {
      await exportFullStatementPdf({
        accountHolder: displayName || user?.email?.split('@')[0] || 'Account holder',
        email: user?.email,
        currencyCode: currency,
      });
      showMessage('Exported', 'Your PDF statement is ready.');
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      busyExportRef.current = false;
      setExportingKind(null);
    }
  }

  async function onExportCsv() {
    if (busyExportRef.current) return;
    busyExportRef.current = true;
    setExportingKind('csv');
    try {
      await exportAllExpensesCsv();
      showMessage('Exported', 'Your CSV transaction backup is ready.');
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      busyExportRef.current = false;
      setExportingKind(null);
    }
  }

  async function onLogout() {
    if (busyLogoutRef.current) return;
    busyLogoutRef.current = true;
    try {
      const ok = await confirmAction(
        isGuest ? 'Leave guest mode' : 'Log out',
        isGuest
          ? 'You’ll go back to the login screen. Guest data stays on this phone until you uninstall the app.'
          : 'Are you sure you want to log out?',
        { confirmLabel: isGuest ? 'Leave' : 'Log out', destructive: true }
      );
      if (!ok) return;
      setLoggingOut(true);
      await signOut();
    } finally {
      busyLogoutRef.current = false;
      setLoggingOut(false);
    }
  }

  async function sendResetEmail() {
    const target = resetEmail.trim().toLowerCase();
    if (!target || !target.includes('@')) {
      showMessage('Email required', 'Enter a valid email address.');
      return;
    }
    setResetLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(target, {
      redirectTo: getAuthRedirectUri(),
    });
    setResetLoading(false);
    if (error) showMessage('Error', error.message);
    else {
      setForgotOpen(false);
      showMessage('Check your email', 'Password reset link sent.');
    }
  }

  async function onDeleteAccount() {
    if (!user || isGuest || busyDeleteRef.current) return;
    busyDeleteRef.current = true;
    try {
      const ok = await confirmAction(
        'Delete account',
        'This permanently deletes your account and all transactions, wallets, loans, and goals on this phone and in the cloud. This cannot be undone.',
        { confirmLabel: 'Delete', destructive: true }
      );
      if (!ok) return;
      const ok2 = await confirmAction(
        'Final confirmation',
        'Delete everything forever?',
        { confirmLabel: 'Delete forever', destructive: true }
      );
      if (!ok2) return;

      setDeleting(true);
      await eraseUserData({
        scope: 'both',
        userId: user.id,
        isGuest: false,
        deleteAuthAccount: true,
      });
      await signOut();
      showMessage(
        'Account deleted',
        'Your account and data were removed. That email cannot sign in again.'
      );
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    } finally {
      busyDeleteRef.current = false;
      setDeleting(false);
    }
  }

  const initials = initialsFrom(displayName, user?.email);

  return (
    <>
      <Stack.Screen options={{ title: t('profile.title') }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.inner}>
        <Card style={styles.heroCard}>
          <Pressable
            onPress={() => void onPickPhoto()}
            disabled={isGuest}
            style={styles.avatarWrap}
            accessibilityLabel={isGuest ? 'Guest avatar' : t('onboarding.changePhoto')}>
            {avatarUrl ? (
              <Image
                source={{ uri: avatarUrl }}
                style={styles.avatarImage}
                onError={() => {
                  const fallback = authPictureUrl(user?.user_metadata as Record<string, unknown>);
                  if (fallback && fallback !== avatarUrl) setAvatarUrl(fallback);
                  else setAvatarUrl(null);
                }}
              />
            ) : (
              <View style={[styles.avatar, { backgroundColor: colors.primary }]}>
                <Text style={styles.avatarText}>{initials}</Text>
              </View>
            )}
            {!isGuest ? (
              <View
                style={[
                  styles.cameraBadge,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}>
                <FontAwesome name="camera" size={12} color={colors.primary} />
              </View>
            ) : null}
          </Pressable>
          <Text style={[styles.name, { color: colors.text }]}>
            {displayName || (isGuest ? 'Guest' : t('profile.yourName'))}
          </Text>
          {!isGuest ? (
            <Text style={[styles.email, { color: colors.textMuted }]}>{user?.email ?? '—'}</Text>
          ) : null}
          <Text style={[styles.meta, { color: colors.textMuted }]}>
            {isGuest
              ? 'Guest mode · stored on this phone'
              : isGoogle
                ? t('profile.signedInGoogle')
                : t('profile.signedInEmail')}
            {joined ? ` · ${t('profile.joined')} ${joined}` : ''}
          </Text>
        </Card>

        {!isGuest ? (
          <>
            <Text style={[styles.section, { color: colors.text }]}>
              {t('profile.section.details')}
            </Text>
            <Card>
              <Label>{t('profile.name')}</Label>
              <Field
                value={displayName}
                onChangeText={setDisplayName}
                placeholder={t('onboarding.namePlaceholder')}
                autoCapitalize="words"
              />
              <Label>{t('profile.email')}</Label>
              <Field value={user?.email ?? ''} editable={false} />
              <Label>{t('profile.phone')} (optional)</Label>
              <Field
                value={phone}
                onChangeText={setPhone}
                placeholder="+92 300 1234567"
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
              />
              <Label>{t('profile.age')} (optional)</Label>
              <Field
                value={age}
                onChangeText={setAge}
                placeholder={t('onboarding.optionalPlaceholder')}
                keyboardType="number-pad"
                style={{ marginBottom: 10 }}
              />
              {profileError ? (
                <Text style={{ color: colors.danger, marginBottom: 10 }}>{profileError}</Text>
              ) : null}
              <ButtonStack>
                <PrimaryButton
                  label={t('profile.save')}
                  onPress={() => void onSaveProfile()}
                  loading={savingProfile}
                  gradient
                />
              </ButtonStack>
            </Card>
          </>
        ) : (
          <Card style={[styles.linkCard, { padding: 14, marginTop: 14, marginBottom: 8 }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>
              {t('profile.guestTitle')}
            </Text>
            <Text style={{ color: colors.textMuted, marginTop: 6, marginBottom: 12, lineHeight: 20 }}>
              {t('profile.guestBody')}
            </Text>
            <PrimaryButton
              label={t('guest.createAccount')}
              onPress={() => router.push('/(auth)/signup')}
              gradient
            />
          </Card>
        )}

        <Text style={[styles.section, { color: colors.text }]}>
          {t('profile.section.security')}
        </Text>
        <Card style={styles.linkCard}>
          <Pressable onPress={() => router.push('/app-lock')} style={styles.linkRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{t('profile.appLock')}</Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
          {!isGuest && !isGoogle ? (
            <>
              <Pressable
                onPress={() => router.push('/change-password')}
                style={[styles.linkRow, styles.linkDivider, { borderTopColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>
                  {t('profile.changePassword')}
                </Text>
                <Text style={{ color: colors.primary }}>›</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setResetEmail(user?.email ?? '');
                  setForgotOpen(true);
                }}
                style={[styles.linkRow, styles.linkDivider, { borderTopColor: colors.border }]}>
                <Text style={{ color: colors.primary, fontWeight: '600' }}>
                  {t('profile.forgotPassword')}
                </Text>
                <Text style={{ color: colors.primary }}>›</Text>
              </Pressable>
            </>
          ) : null}
        </Card>

        {!isGuest ? (
          <>
            <Text style={[styles.section, { color: colors.text }]}>
              {t('profile.section.data')}
            </Text>
            <Card style={styles.linkCard}>
              <Pressable
                onPress={() => void onExportPdf()}
                style={styles.linkRow}
                disabled={exportingKind != null}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>
                  {exportingKind === 'pdf' ? 'Preparing PDF…' : 'Export full PDF statement'}
                </Text>
                <Text style={{ color: colors.primary }}>›</Text>
              </Pressable>
              <Pressable
                onPress={() => void onExportCsv()}
                style={[styles.linkRow, styles.linkDivider, { borderTopColor: colors.border }]}
                disabled={exportingKind != null}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>
                  {exportingKind === 'csv' ? 'Preparing CSV…' : 'Export all transactions (CSV)'}
                </Text>
                <Text style={{ color: colors.primary }}>›</Text>
              </Pressable>
            </Card>
          </>
        ) : null}

        <View style={styles.actions}>
          <ButtonStack>
            <PrimaryButton
              label={isGuest ? t('profile.leaveGuest') : t('profile.logOut')}
              variant="danger"
              onPress={() => void onLogout()}
              loading={loggingOut}
            />
            {!isGuest ? (
              <PrimaryButton
                label={t('profile.deleteAccount')}
                variant="danger"
                onPress={() => void onDeleteAccount()}
                loading={deleting}
              />
            ) : null}
          </ButtonStack>
        </View>
      </KeyboardScreen>

      <Modal
        visible={forgotOpen}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setForgotOpen(false)}>
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setForgotOpen(false)} />
          <View style={[styles.modalSheet, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Reset password</Text>
            <Field
              autoCapitalize="none"
              keyboardType="email-address"
              value={resetEmail}
              onChangeText={setResetEmail}
              placeholder="you@email.com"
              style={{ marginBottom: 12 }}
            />
            <PrimaryButton
              label="Send reset link"
              onPress={() => void sendResetEmail()}
              loading={resetLoading}
              gradient
            />
            <Pressable onPress={() => setForgotOpen(false)} style={styles.modalCancel}>
              <Text style={{ color: colors.textMuted, fontWeight: '600' }}>Cancel</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  inner: { padding: 20, paddingBottom: 48 },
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
  name: { fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  email: { marginTop: 4, fontSize: 14, fontWeight: '500' },
  meta: { marginTop: 6, fontSize: 12, fontWeight: '600' },
  section: { marginTop: 22, marginBottom: 10, fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  linkCard: { paddingVertical: 4, borderRadius: 18 },
  linkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
  },
  linkDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  actions: { marginTop: 28 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheet: { borderRadius: 20, padding: 20, zIndex: 2 },
  modalTitle: { fontSize: 20, fontWeight: '800', marginBottom: 12, letterSpacing: -0.2 },
  modalCancel: { alignItems: 'center', marginTop: 8, paddingVertical: 12 },
});
