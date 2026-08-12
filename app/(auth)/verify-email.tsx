import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInput as TextInputType,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorText, PrimaryButton, Subtitle, Title } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { paramString, showMessage } from '@/lib/uiFeedback';

const OTP_LENGTH = 6;
const RESEND_SECONDS = 60;

export default function VerifyEmailScreen() {
  const colors = Colors[useColorScheme()];
  const { verifySignupOtp, resendSignupOtp } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string | string[] }>();
  const email = paramString(params.email);

  const [digits, setDigits] = useState<string[]>(() => Array(OTP_LENGTH).fill(''));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(RESEND_SECONDS);
  const scrollRef = useRef<ScrollView>(null);
  const inputRefs = useRef<(TextInputType | null)[]>([]);
  const submittingRef = useRef(false);

  const code = digits.join('');

  useEffect(() => {
    if (!email) {
      router.replace('/(auth)/signup');
    }
  }, [email, router]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (code.length === OTP_LENGTH && !submittingRef.current) {
      void onVerify(code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  function updateDigit(index: number, value: string) {
    const cleaned = value.replace(/[^\d]/g, '');

    // Paste / autofill of full code into one box
    if (cleaned.length > 1) {
      const next = cleaned.slice(0, OTP_LENGTH).split('');
      const filled = Array(OTP_LENGTH)
        .fill('')
        .map((_, i) => next[i] ?? '');
      setDigits(filled);
      const focusAt = Math.min(next.length, OTP_LENGTH - 1);
      inputRefs.current[focusAt]?.focus();
      return;
    }

    setDigits((prev) => {
      const copy = [...prev];
      copy[index] = cleaned.slice(-1);
      return copy;
    });

    if (cleaned && index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function onKeyPress(index: number, key: string) {
    if (key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
      setDigits((prev) => {
        const copy = [...prev];
        copy[index - 1] = '';
        return copy;
      });
    }
  }

  async function onVerify(token = code) {
    if (!email || token.length !== OTP_LENGTH || submittingRef.current) return;
    submittingRef.current = true;
    setError(null);
    setLoading(true);
    Keyboard.dismiss();
    const result = await verifySignupOtp(email, token);
    setLoading(false);
    submittingRef.current = false;
    if (result.error) {
      setError(result.error);
      setDigits(Array(OTP_LENGTH).fill(''));
      inputRefs.current[0]?.focus();
      return;
    }
    showMessage('Email confirmed', 'You’re signed in. Welcome!');
    router.replace('/(tabs)');
  }

  async function onResend() {
    if (!email || cooldown > 0 || resending) return;
    setError(null);
    setResending(true);
    const result = await resendSignupOtp(email);
    setResending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setCooldown(RESEND_SECONDS);
    setDigits(Array(OTP_LENGTH).fill(''));
    inputRefs.current[0]?.focus();
    showMessage('Code sent', 'Check your inbox and spam folder.');
  }

  const timerLabel = `0:${String(cooldown).padStart(2, '0')}`;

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
            <Text style={styles.heroTitle}>Verify email</Text>
            <Text style={styles.heroSub}>Enter the 6-digit code we sent you</Text>
          </LinearGradient>

          <View style={styles.form}>
            <Title>Check your inbox</Title>
            <Subtitle>
              We sent a confirmation code to{'\n'}
              <Text style={{ fontWeight: '700', color: colors.text }}>{email}</Text>
            </Subtitle>

            <Text style={[styles.label, { color: colors.text }]}>Confirmation code</Text>
            <View style={styles.otpRow}>
              {digits.map((digit, index) => {
                const focusedHint = digit || index === digits.findIndex((d) => !d);
                return (
                  <TextInput
                    key={index}
                    ref={(el) => {
                      inputRefs.current[index] = el;
                    }}
                    value={digit}
                    onChangeText={(t) => updateDigit(index, t)}
                    onKeyPress={({ nativeEvent }) => onKeyPress(index, nativeEvent.key)}
                    onFocus={() => {
                      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
                    }}
                    keyboardType="number-pad"
                    textContentType={index === 0 ? 'oneTimeCode' : 'none'}
                    autoComplete={index === 0 ? 'one-time-code' : 'off'}
                    maxLength={index === 0 ? OTP_LENGTH : 1}
                    selectTextOnFocus
                    style={[
                      styles.otpBox,
                      {
                        color: colors.text,
                        backgroundColor: colors.card,
                        borderColor: focusedHint ? colors.primary : colors.border,
                      },
                    ]}
                  />
                );
              })}
            </View>

            <ErrorText message={error} />
            <PrimaryButton
              label={loading ? 'Verifying…' : 'Confirm email'}
              onPress={() => onVerify()}
              loading={loading}
              gradient
            />

            <View style={styles.resendBlock}>
              {cooldown > 0 ? (
                <View
                  style={[
                    styles.timerChip,
                    { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                  ]}>
                  <Text style={[styles.timerText, { color: colors.primary }]}>{timerLabel}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 2 }}>
                    Resend available after timer
                  </Text>
                </View>
              ) : (
                <Pressable onPress={onResend} disabled={resending} style={styles.resend}>
                  <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 15 }}>
                    {resending ? 'Sending…' : 'Resend code'}
                  </Text>
                </Pressable>
              )}
            </View>

            <Text style={[styles.hint, { color: colors.textMuted }]}>
              No email? Check spam, wait for the timer, then resend. Gmail SMTP can delay a minute.
            </Text>

            <Pressable onPress={() => router.replace('/(auth)/login')} style={styles.back}>
              <Text style={{ color: colors.textMuted, fontWeight: '600' }}>Back to log in</Text>
            </Pressable>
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
  heroTitle: { color: '#fff', fontSize: 28, fontWeight: '800' },
  heroSub: { color: 'rgba(255,255,255,0.9)', fontSize: 15, marginTop: 8 },
  form: { paddingHorizontal: 24, paddingTop: 28 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 12, marginTop: 8 },
  otpRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 16,
  },
  otpBox: {
    flex: 1,
    maxWidth: 52,
    height: 56,
    borderWidth: 1.5,
    borderRadius: 14,
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '800',
  },
  resendBlock: { alignItems: 'center', marginTop: 18 },
  timerChip: {
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 16,
    borderWidth: 1,
    minWidth: 160,
  },
  timerText: {
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    letterSpacing: 1,
  },
  resend: { alignItems: 'center', padding: 10 },
  hint: {
    textAlign: 'center',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 14,
    paddingHorizontal: 8,
  },
  back: { alignItems: 'center', marginTop: 10, padding: 8 },
});
