import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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

const LANDING_HIGHLIGHTS: {
  icon: ComponentProps<typeof FontAwesome>['name'];
  label: string;
}[] = [
  { icon: 'bell', label: 'Auto bank, SMS & Gmail capture' },
  { icon: 'credit-card', label: 'Wallets & loan tracking' },
  { icon: 'cloud', label: 'Private offline + cloud sync' },
];

export default function LoginScreen() {
  const scheme = useColorScheme();
  useFocusedStatusBar('light');
  const colors = Colors[scheme];
  const insets = useSafeAreaInsets();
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

  const topPad = Math.max(insets.top, 16);

  return (
    <View style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardScreen
        backgroundColor={colors.background}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, 20) + 28 },
        ]}>
        <FadeInView>
          <LinearGradient
            colors={['#FF6842', '#FF4D35', '#FF3B2F']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              styles.hero,
              pane === 'entry' ? styles.heroEntry : styles.heroLogin,
              { paddingTop: topPad + (pane === 'entry' ? 28 : 18) },
            ]}>
            {/* Soft geometric backdrop rings */}
            <View pointerEvents="none" style={styles.heroBubbleA} />
            <View pointerEvents="none" style={styles.heroBubbleB} />

            {pane === 'entry' ? (
              <View style={styles.brandCenter}>
                <View style={styles.logoFrame}>
                  <Image
                    source={require('../../assets/images/icon.png')}
                    style={styles.logoImg}
                    resizeMode="cover"
                  />
                </View>
                <Text style={styles.brand}>Wallex</Text>
                <Text style={styles.heroTagline}>
                  Track spending, wallets &amp; loans effortlessly
                </Text>
              </View>
            ) : (
              <View style={styles.loginHeroRow}>
                <View style={styles.logoMiniFrame}>
                  <Image
                    source={require('../../assets/images/icon.png')}
                    style={styles.logoMiniImg}
                    resizeMode="cover"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.loginBrand}>Wallex</Text>
                  <Text style={styles.loginHeroSub}>{t('auth.hero')}</Text>
                </View>
              </View>
            )}
          </LinearGradient>
        </FadeInView>

        <SlideUpView delay={70}>
          {pane === 'entry' ? (
            <View style={[styles.entrySheet, { backgroundColor: colors.background }]}>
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

              {/* 3 Feature Highlight Cards */}
              <View style={styles.featureList}>
                {LANDING_HIGHLIGHTS.map((item) => (
                  <View
                    key={item.label}
                    style={[
                      styles.featureCard,
                      { backgroundColor: colors.card, borderColor: colors.border },
                    ]}>
                    <View style={[styles.featureIcon, { backgroundColor: colors.primarySoft }]}>
                      <FontAwesome name={item.icon} size={15} color={colors.primary} />
                    </View>
                    <Text style={[styles.featureText, { color: colors.text }]}>
                      {item.label}
                    </Text>
                  </View>
                ))}
              </View>

              <ErrorText message={error} />

              <View style={styles.entryCtas}>
                <PrimaryButton
                  label={t('auth.createAccount')}
                  onPress={() => router.push('/(auth)/signup')}
                  gradient
                />
                <Pressable
                  onPress={() => setPane('login')}
                  style={({ pressed }) => [
                    styles.outlinedBtn,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}>
                  <Text style={[styles.outlinedBtnText, { color: colors.text }]}>
                    {t('auth.logIn')}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void onGuest()}
                  disabled={guestLoading}
                  hitSlop={10}
                  style={styles.guestLinkBtn}>
                  <Text style={[styles.guestLinkText, { color: colors.textMuted }]}>
                    {guestLoading ? 'Starting guest mode…' : 'Try as Guest'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.form}>
              <Pressable onPress={() => setPane('entry')} hitSlop={10} style={styles.back}>
                <FontAwesome name="chevron-left" size={12} color={colors.primary} />
                <Text style={{ color: colors.primary, fontWeight: '700', marginLeft: 6 }}>
                  {t('auth.back')}
                </Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1 },
  hero: {
    overflow: 'hidden',
    paddingHorizontal: 24,
  },
  heroEntry: {
    paddingBottom: 52,
    borderBottomLeftRadius: 30,
    borderBottomRightRadius: 30,
  },
  heroLogin: {
    paddingBottom: 28,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  heroBubbleA: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(255,255,255,0.1)',
    top: -60,
    right: -50,
  },
  heroBubbleB: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255,255,255,0.08)',
    bottom: -70,
    left: -40,
  },
  brandCenter: {
    alignItems: 'center',
  },
  logoFrame: {
    width: 84,
    height: 84,
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.45)',
    backgroundColor: '#FF5B3D',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  logoImg: {
    width: '100%',
    height: '100%',
  },
  brand: {
    color: '#FFFFFF',
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.7,
    marginTop: 14,
  },
  heroTagline: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 15,
    fontWeight: '500',
    marginTop: 6,
    textAlign: 'center',
    lineHeight: 22,
    maxWidth: 290,
  },
  loginHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  logoMiniFrame: {
    width: 52,
    height: 52,
    borderRadius: 15,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.45)',
  },
  logoMiniImg: {
    width: '100%',
    height: '100%',
  },
  loginBrand: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  loginHeroSub: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 13,
    marginTop: 3,
    lineHeight: 18,
  },
  entrySheet: {
    paddingHorizontal: 22,
    paddingTop: 22,
  },
  featureList: {
    gap: 12,
    marginBottom: 24,
  },
  featureCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 15,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  featureIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureText: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.15,
    flex: 1,
  },
  entryCtas: {
    gap: 12,
  },
  outlinedBtn: {
    borderRadius: 16,
    borderWidth: 1.2,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlinedBtnText: {
    fontSize: 16,
    fontWeight: '700',
  },
  guestLinkBtn: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  guestLinkText: {
    fontSize: 14,
    fontWeight: '700',
  },
  form: {
    paddingHorizontal: 24,
    paddingTop: 24,
  },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginBottom: 12,
    paddingVertical: 4,
  },
  banner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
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
