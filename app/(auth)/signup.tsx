import { LinearGradient } from 'expo-linear-gradient';
import { Link, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorText, Field, Label, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { GoogleAuthButton } from '@/components/GoogleAuthButton';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { PASSWORD_HINT, validatePassword } from '@/lib/password';
import { showMessage } from '@/lib/uiFeedback';

export default function SignupScreen() {
  const colors = Colors[useColorScheme()];
  const { signUp } = useAuth();
  const router = useRouter();
  const scrollRef = useRef<ScrollView>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function scrollFieldIntoView() {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
  }

  async function onSubmit() {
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
    setLoading(true);
    const result = await signUp(email, password);
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    if (result.needsEmailConfirmation) {
      showMessage(
        'Confirm your email',
        'We sent a verification code to your inbox. Enter it on the next screen.'
      );
      router.replace({
        pathname: '/(auth)/verify-email',
        params: { email: email.trim() },
      });
      return;
    }

    showMessage('Account created', 'You’re signed in.');
    router.replace('/(tabs)');
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}>
          <LinearGradient
            colors={[colors.gradientFrom, colors.accent]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.hero}>
            <Text style={styles.heroTitle}>Join free</Text>
            <Text style={styles.heroSub}>Cloud sync · budgets · accounts · loans</Text>
          </LinearGradient>

          <View style={styles.form}>
            <Title>Create account</Title>
            <Subtitle>Track spending, income, and budgets in one place.</Subtitle>

            <Label>Email</Label>
            <Field
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              value={email}
              onChangeText={setEmail}
              onFocus={scrollFieldIntoView}
              placeholder="you@email.com"
              returnKeyType="next"
            />

            <Label>Password</Label>
            <Field
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              value={password}
              onChangeText={setPassword}
              onFocus={scrollFieldIntoView}
              placeholder={PASSWORD_HINT}
              returnKeyType="next"
            />

            <Label>Confirm password</Label>
            <Field
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              value={confirm}
              onChangeText={setConfirm}
              onFocus={scrollFieldIntoView}
              placeholder="Repeat password"
              returnKeyType="done"
              onSubmitEditing={onSubmit}
            />

            <ErrorText message={error} />
            <PrimaryButton label="Sign up" onPress={onSubmit} loading={loading} gradient />
            <GoogleAuthButton label="Sign up with Google" onError={setError} />

            <Text style={[styles.footer, { color: colors.textMuted }]}>
              Already have an account?{' '}
              <Link href="/(auth)/login" style={{ color: colors.primary, fontWeight: '700' }}>
                Log in
              </Link>
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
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
    paddingTop: 28,
  },
  footer: {
    marginTop: 18,
    textAlign: 'center',
    fontSize: 15,
  },
});
