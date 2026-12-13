import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleAuthButton } from '@/components/GoogleAuthButton';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { FadeInView, SlideUpView } from '@/components/Motion';
import { ButtonStack, ErrorText, Field, Label, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { getAuthRedirectUri, useAuth } from '@/lib/auth';
import { GUEST_USER_ID } from '@/lib/guest';
import { useLanguage } from '@/lib/i18n';
import { isOnboardingCompleteLocally } from '@/lib/onboarding';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { supabase } from '@/lib/supabase';
import { showMessage } from '@/lib/uiFeedback';

export default function LoginScreen() {
  const scheme = useColorScheme();
  useFocusedStatusBar(scheme === 'dark' ? 'light' : 'dark');
  const colors = Colors[scheme];
  const { t } = useLanguage();
  const { signIn, configured, enterGuestMode } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string | string[] }>();
  const modeParam = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const [pane, setPane] = useState<'entry' | 'login'>(modeParam === 'login' ? 'login' : 'entry');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);

  async function onSubmit() {
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    Keyboard.dismiss();
    setLoading(true);
    const result = await signIn(email, password);
    setLoading(false);
    if (result.error) {
      setError(result.error);
      const lower = result.error.toLowerCase();
      if (lower.includes('not confirmed') || lower.includes('confirm')) {
        showMessage('Confirm your email', 'Enter the code we sent to your inbox.');
        router.push({
          pathname: '/(auth)/verify-email',
          params: { email: email.trim() },
        });
      }
    }
  }

  async function onGuest() {
    setError(null);
    setGuestLoading(true);
    try {
      await enterGuestMode();
      const onboarded = await isOnboardingCompleteLocally(GUEST_USER_ID);
      router.replace(onboarded ? '/(tabs)' : '/onboarding');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start guest mode.');
    } finally {
      setGuestLoading(false);
    }
  }

  async function onForgotPassword() {
    const target = (resetEmail.trim() || email.trim()).toLowerCase();
    if (!target || !target.includes('@')) {
      showMessage('Email required', 'Enter a valid email address.');
      return;
    }
    setResetLoading(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(target, {
      redirectTo: getAuthRedirectUri(),
    });
    setResetLoading(false);
    if (resetError) {
      showMessage('Error', resetError.message);
      return;
    }
    setForgotOpen(false);
    showMessage('Check your email', 'Password reset link sent if an account exists.');
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardScreen contentContainerStyle={styles.content}>
        <FadeInView>
          <LinearGradient
            colors={[colors.gradientFrom, colors.gradientTo]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.hero}>
            <Text style={styles.brand}>{t('auth.brand')}</Text>
            <Text style={styles.heroText}>{t('auth.hero')}</Text>
          </LinearGradient>
        </FadeInView>

        <SlideUpView delay={80}>
          {pane === 'entry' ? (
            <View style={styles.form}>
              <Title>{t('auth.entry.title')}</Title>
              <Subtitle>{t('auth.entry.subtitle')}</Subtitle>

              {!configured ? (
                <View
                  style={[
                    styles.banner,
                    { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                  ]}>
                  <Text style={{ color: colors.primaryDark, fontWeight: '600' }}>
                    Cloud authentication is not configured in this build. Continue as guest.
                  </Text>
                </View>
              ) : null}

              <ErrorText message={error} />
              <ButtonStack>
                <PrimaryButton
                  label={t('auth.continueGuest')}
                  onPress={onGuest}
                  loading={guestLoading}
                  gradient
                />
                <PrimaryButton
                  label={t('auth.haveAccount')}
                  onPress={() => setPane('login')}
                  variant="ghost"
                />
                <PrimaryButton
                  label={t('auth.createAccount')}
                  onPress={() => router.push('/(auth)/signup')}
                  variant="ghost"
                />
              </ButtonStack>
              <Text style={[styles.guestHint, { color: colors.textMuted }]}>
                {t('auth.guestHint')}
              </Text>
            </View>
          ) : (
            <View style={styles.form}>
              <Pressable onPress={() => setPane('entry')} hitSlop={10} style={styles.back}>
                <Text style={{ color: colors.primary, fontWeight: '700' }}>{t('auth.back')}</Text>
              </Pressable>
              <Title>{t('auth.login.title')}</Title>
              <Subtitle>{t('auth.login.subtitle')}</Subtitle>

              <Label>{t('auth.email')}</Label>
              <Field
                autoCapitalize="none"
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
                value={email}
                onChangeText={setEmail}
                placeholder={t('auth.emailPlaceholder')}
                returnKeyType="next"
              />

              <Label>{t('auth.password')}</Label>
              <View style={styles.pwWrap}>
                <Field
                  secureTextEntry={!showPassword}
                  autoComplete="password"
                  textContentType="password"
                  value={password}
                  onChangeText={setPassword}
                  placeholder={t('auth.passwordPlaceholder')}
                  returnKeyType="done"
                  onSubmitEditing={onSubmit}
                  style={{ paddingRight: 46 }}
                />
                <Pressable
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                  onPress={() => setShowPassword((v) => !v)}
                  hitSlop={10}
                  style={styles.eyeBtn}>
                  <FontAwesome
                    name={showPassword ? 'eye-slash' : 'eye'}
                    size={17}
                    color={colors.textMuted}
                  />
                </Pressable>
              </View>

              <Pressable
                onPress={() => {
                  setResetEmail(email);
                  setForgotOpen(true);
                }}
                style={styles.forgot}>
                <Text style={{ color: colors.primary, fontWeight: '700' }}>
                  {t('auth.forgotPassword')}
                </Text>
              </Pressable>

              <ErrorText message={error} />
              <ButtonStack>
                <PrimaryButton
                  label={t('auth.logIn')}
                  onPress={onSubmit}
                  loading={loading}
                  gradient
                />
              </ButtonStack>
              <GoogleAuthButton onError={setError} />

              <Text style={[styles.footer, { color: colors.textMuted }]}>
                {t('auth.newHere')}{' '}
                <Link href="/(auth)/signup" style={{ color: colors.primary, fontWeight: '700' }}>
                  {t('auth.createAccount')}
                </Link>
              </Text>
            </View>
          )}
        </SlideUpView>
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
            <Label>Email</Label>
            <Field
              autoCapitalize="none"
              keyboardType="email-address"
              value={resetEmail}
              onChangeText={setResetEmail}
              placeholder="you@email.com"
            />
            <PrimaryButton
              label="Send reset link"
              onPress={onForgotPassword}
              loading={resetLoading}
              gradient
            />
            <Pressable onPress={() => setForgotOpen(false)} style={styles.modalCancel}>
              <Text style={{ color: colors.textMuted, fontWeight: '600' }}>Cancel</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 48 },
  hero: {
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 36,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  brand: {
    color: '#fff',
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.8,
  },
  heroText: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 16,
    marginTop: 10,
    lineHeight: 22,
    maxWidth: 320,
  },
  form: {
    paddingHorizontal: 24,
    paddingTop: 32,
  },
  back: {
    alignSelf: 'flex-start',
    marginBottom: 12,
    paddingVertical: 4,
  },
  banner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 16,
    marginBottom: 8,
  },
  pwWrap: {
    position: 'relative',
  },
  eyeBtn: {
    position: 'absolute',
    right: 14,
    top: 16,
    padding: 4,
  },
  forgot: {
    alignSelf: 'flex-end',
    marginTop: 4,
    marginBottom: 12,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  footer: {
    marginTop: 22,
    textAlign: 'center',
    fontSize: 15,
    lineHeight: 22,
  },
  guestHint: {
    marginTop: 20,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheet: {
    borderRadius: 20,
    padding: 20,
    zIndex: 2,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 8,
  },
  modalCancel: {
    alignItems: 'center',
    marginTop: 8,
    paddingVertical: 14,
  },
});
