import { LinearGradient } from 'expo-linear-gradient';
import { Link } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorText, Field, Label, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { FadeInView, SlideUpView } from '@/components/Motion';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';

export default function LoginScreen() {
  const colors = Colors[useColorScheme()];
  const { signIn, configured } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);

  async function onSubmit() {
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setLoading(true);
    const result = await signIn(email, password);
    setLoading(false);
    if (result.error) setError(result.error);
  }

  async function onForgotPassword() {
    const target = resetEmail.trim() || email.trim();
    if (!target) {
      Alert.alert('Email required', 'Enter your email address.');
      return;
    }
    setResetLoading(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(target);
    setResetLoading(false);
    if (resetError) {
      Alert.alert('Error', resetError.message);
      return;
    }
    setForgotOpen(false);
    Alert.alert('Check your email', 'Password reset link sent if the account exists.');
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <FadeInView>
          <LinearGradient
            colors={[colors.gradientFrom, colors.gradientTo]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.hero}>
            <Text style={styles.brand}>Expense Tracker</Text>
            <Text style={styles.heroText}>Track spending, income, accounts, and loans — all in one place.</Text>
          </LinearGradient>
          </FadeInView>

          <SlideUpView delay={80}>
          <View style={styles.form}>
            <Title>Welcome back</Title>
            <Subtitle>Log in to sync your data securely in the cloud.</Subtitle>

            {!configured ? (
              <View
                style={[
                  styles.banner,
                  { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                ]}>
                <Text style={{ color: colors.primaryDark, fontWeight: '600' }}>
                  Add your Supabase URL and anon key to `.env` (see `.env.example`), then restart Expo.
                </Text>
              </View>
            ) : null}

            <Label>Email</Label>
            <Field
              autoCapitalize="none"
              autoComplete="email"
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
              placeholder="Your password"
            />

            <Pressable
              onPress={() => {
                setResetEmail(email);
                setForgotOpen(true);
              }}
              style={styles.forgot}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>Forgot password?</Text>
            </Pressable>

            <ErrorText message={error} />
            <PrimaryButton label="Log in" onPress={onSubmit} loading={loading} gradient />

            <Text style={[styles.footer, { color: colors.textMuted }]}>
              New here?{' '}
              <Link href="/(auth)/signup" style={{ color: colors.primary, fontWeight: '700' }}>
                Create an account
              </Link>
            </Text>
          </View>
          </SlideUpView>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal visible={forgotOpen} transparent animationType="fade" onRequestClose={() => setForgotOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setForgotOpen(false)}>
          <Pressable
            style={[styles.modalSheet, { backgroundColor: colors.card }]}
            onPress={() => undefined}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Reset password</Text>
            <Label>Email</Label>
            <Field
              autoCapitalize="none"
              keyboardType="email-address"
              value={resetEmail}
              onChangeText={setResetEmail}
              placeholder="you@email.com"
            />
            <PrimaryButton label="Send reset link" onPress={onForgotPassword} loading={resetLoading} gradient />
            <Pressable onPress={() => setForgotOpen(false)} style={styles.modalCancel}>
              <Text style={{ color: colors.textMuted, fontWeight: '600' }}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  content: { paddingBottom: 40 },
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
    paddingTop: 28,
  },
  banner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 16,
    marginBottom: 8,
  },
  forgot: {
    alignSelf: 'flex-end',
    marginTop: -8,
    marginBottom: 8,
    padding: 4,
  },
  footer: {
    marginTop: 18,
    textAlign: 'center',
    fontSize: 15,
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
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 8,
  },
  modalCancel: {
    alignItems: 'center',
    marginTop: 12,
    padding: 8,
  },
});
