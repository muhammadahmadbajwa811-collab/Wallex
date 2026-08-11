import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { createAccount, listAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { markOnboardingComplete } from '@/lib/onboarding';
import { updateProfile } from '@/lib/profiles';

const SLIDES = [
  {
    title: 'Track every rupee',
    body: 'Log expenses and income in seconds. See today, this week, and this month at a glance.',
    emoji: '💰',
  },
  {
    title: 'Accounts & transfers',
    body: 'Manage banks, wallets, and cash. Move money between accounts without losing track.',
    emoji: '🏦',
  },
  {
    title: 'Loans & budgets',
    body: 'Know who owes you and what you owe. Set monthly budgets and stay on target.',
    emoji: '📊',
  },
  {
    title: 'Ready to go',
    body: 'We will set up a Cash account if you need one. You can add more anytime.',
    emoji: '🚀',
  },
];

export default function OnboardingScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [finishing, setFinishing] = useState(false);

  async function finish() {
    if (!user || finishing) return;
    setFinishing(true);
    try {
      // Mark complete locally first so AuthGate does not bounce back to welcome.
      await markOnboardingComplete(user.id);

      const accounts = await listAccounts().catch(() => []);
      if (accounts.length === 0) {
        await createAccount({ userId: user.id, name: 'Cash', kind: 'cash', balance: 0 }).catch(
          () => undefined
        );
      }
      await updateProfile(user.id, { onboarding_done: true }).catch(() => undefined);
      router.replace('/(tabs)');
    } catch {
      await markOnboardingComplete(user.id);
      router.replace('/(tabs)');
    } finally {
      setFinishing(false);
    }
  }

  function onNext() {
    if (step < SLIDES.length - 1) {
      setStep(step + 1);
    } else {
      finish();
    }
  }

  const slide = SLIDES[step];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <LinearGradient
        colors={[colors.gradientFrom, colors.gradientTo]}
        style={styles.hero}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}>
        <Text style={styles.emoji}>{slide.emoji}</Text>
        <Text style={styles.heroTitle}>{slide.title}</Text>
      </LinearGradient>

      <View style={styles.body}>
        <Text style={[styles.bodyText, { color: colors.textMuted }]}>{slide.body}</Text>

        <View style={styles.dots}>
          {SLIDES.map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                {
                  backgroundColor: i === step ? colors.primary : colors.border,
                  width: i === step ? 24 : 8,
                },
              ]}
            />
          ))}
        </View>

        <PrimaryButton
          label={step < SLIDES.length - 1 ? 'Next' : 'Get started'}
          onPress={onNext}
          loading={finishing}
          gradient
        />

        {step > 0 ? (
          <Pressable onPress={() => setStep(step - 1)} style={styles.back}>
            <Text style={{ color: colors.primary, fontWeight: '600' }}>Back</Text>
          </Pressable>
        ) : (
          <Pressable onPress={finish} style={styles.back}>
            <Text style={{ color: colors.textMuted, fontWeight: '600' }}>Skip</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  hero: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    minHeight: 280,
  },
  emoji: { fontSize: 64, marginBottom: 16 },
  heroTitle: {
    color: '#fff',
    fontSize: 28,
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  body: {
    padding: 28,
    paddingBottom: 48,
  },
  bodyText: {
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
    marginBottom: 28,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 24,
  },
  dot: {
    height: 8,
    borderRadius: 4,
  },
  back: {
    alignItems: 'center',
    marginTop: 16,
    padding: 8,
  },
});
