import { LinearGradient } from 'expo-linear-gradient';
import { Link, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorText, Field, Label, PrimaryButton, Subtitle, Title } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { ensureProfile } from '@/lib/profiles';
import { supabase } from '@/lib/supabase';

export default function SignupScreen() {
  const colors = Colors[useColorScheme()];
  const { signUp } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit() {
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter an email and password.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    const result = await signUp(email, password);
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    const { data } = await supabase.auth.getSession();
    if (data.session?.user) {
      try {
        await ensureProfile(data.session.user.id);
      } catch {
        // profile table may not exist yet
      }
    }

    Alert.alert(
      'Account created',
      'If email confirmation is enabled in Supabase, check your inbox. Otherwise you can log in now.',
      [{ text: 'OK', onPress: () => router.replace('/(auth)/login') }]
    );
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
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
            <Subtitle>Secure per-user data with Supabase Row Level Security.</Subtitle>

            <Label>Email</Label>
            <Field
              autoCapitalize="none"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
              placeholder="you@email.com"
            />

            <Label>Password</Label>
            <Field
              secureTextEntry
              value={password}
              onChangeText={setPassword}
              placeholder="At least 6 characters"
            />

            <Label>Confirm password</Label>
            <Field
              secureTextEntry
              value={confirm}
              onChangeText={setConfirm}
              placeholder="Repeat password"
            />

            <ErrorText message={error} />
            <PrimaryButton label="Sign up" onPress={onSubmit} loading={loading} gradient />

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
  content: { paddingBottom: 40 },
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
