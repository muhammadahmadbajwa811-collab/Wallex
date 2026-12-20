import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { Link, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Image, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleAuthButton } from '@/components/GoogleAuthButton';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ErrorText, Field, Label, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import { useLanguage } from '@/lib/i18n';
import { validatePassword } from '@/lib/password';
import { useFocusedStatusBar } from '@/lib/statusBar';

export default function SignupScreen() {
  const scheme = useColorScheme();
  useFocusedStatusBar(scheme === 'dark' ? 'light' : 'dark');
  const colors = Colors[scheme];
  const { t } = useLanguage();
  const { signUp } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const busyRef = useRef(false);

  async function onSubmit() {
    if (busyRef.current) return;
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter an email and password.');
      return;
    }
    const passwordError = validatePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    Keyboard.dismiss();
    busyRef.current = true;
    setLoading(true);
    try {
      const result = await signUp(email, password);
      if (result.error) {
        setError(result.error);
        return;
      }

      if (result.needsEmailConfirmation) {
        router.replace({
          pathname: '/(auth)/verify-email',
          params: { email: email.trim() },
        });
        return;
      }

      router.replace('/onboarding');
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardScreen contentContainerStyle={styles.content}>
        <LinearGradient
          colors={['#FF6842', '#FF3B2F']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.hero}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Image
              source={require('../../assets/images/icon.png')}
              style={{
                width: 48,
                height: 48,
                borderRadius: 14,
                borderWidth: 1.5,
                borderColor: 'rgba(255,255,255,0.45)',
              }}
              resizeMode="cover"
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.heroTitle}>{t('auth.signup.heroTitle')}</Text>
              <Text style={styles.heroSub}>{t('auth.signup.heroSub')}</Text>
            </View>
          </View>
        </LinearGradient>

        <View style={styles.form}>
          <Title>{t('auth.signup.title')}</Title>
          <Subtitle>{t('auth.signup.subtitle')}</Subtitle>

          <Label>{t('auth.email')}</Label>
          <Field
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
            textContentType="emailAddress"
            value={email}
            onChangeText={setEmail}
            placeholder={t('auth.emailPlaceholder')}
            returnKeyType="next"
          />

          <Label>{t('auth.password')}</Label>
          <View style={styles.pwWrap}>
            <Field
              secureTextEntry={!showPw}
              autoComplete="new-password"
              textContentType="newPassword"
              value={password}
              onChangeText={setPassword}
              placeholder={t('auth.passwordHint')}
              returnKeyType="next"
              style={{ paddingRight: 46 }}
            />
            <Pressable
              accessibilityLabel={showPw ? 'Hide password' : 'Show password'}
              onPress={() => setShowPw((v) => !v)}
              hitSlop={10}
              style={styles.eyeBtn}>
              <FontAwesome name={showPw ? 'eye-slash' : 'eye'} size={17} color={colors.textMuted} />
            </Pressable>
          </View>

          <Label>{t('auth.confirmPassword')}</Label>
          <View style={styles.pwWrap}>
            <Field
              secureTextEntry={!showConfirm}
              autoComplete="new-password"
              textContentType="newPassword"
              value={confirm}
              onChangeText={setConfirm}
              placeholder={t('auth.repeatPassword')}
              returnKeyType="done"
              onSubmitEditing={onSubmit}
              style={{ paddingRight: 46 }}
            />
            <Pressable
              accessibilityLabel={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
              onPress={() => setShowConfirm((v) => !v)}
              hitSlop={10}
              style={styles.eyeBtn}>
              <FontAwesome
                name={showConfirm ? 'eye-slash' : 'eye'}
                size={17}
                color={colors.textMuted}
              />
            </Pressable>
          </View>

          <ErrorText message={error} />
          <PrimaryButton label={t('auth.signUp')} onPress={onSubmit} loading={loading} gradient />
          <GoogleAuthButton label={t('auth.signUpGoogle')} onError={setError} />

          <Text style={[styles.footer, { color: colors.textMuted }]}>
            {t('auth.alreadyHave')}{' '}
            <Link href="/(auth)/login?mode=login" style={{ color: colors.primary, fontWeight: '700' }}>
              {t('auth.logIn')}
            </Link>
          </Text>
        </View>
      </KeyboardScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 48 },
  hero: {
    marginHorizontal: 24,
    marginTop: 16,
    borderRadius: 20,
    padding: 24,
  },
  heroTitle: {
    color: '#fff',
    fontSize: 28,
    fontWeight: '800',
  },
  heroSub: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 15,
    marginTop: 8,
  },
  form: {
    paddingHorizontal: 24,
    paddingTop: 32,
  },
  pwWrap: { position: 'relative' },
  eyeBtn: { position: 'absolute', right: 14, top: 16, padding: 4 },
  footer: {
    marginTop: 24,
    textAlign: 'center',
    fontSize: 15,
    lineHeight: 22,
  },
});
