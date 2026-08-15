import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { createAccount, listAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { markOnboardingComplete } from '@/lib/onboarding';
import { updateProfile } from '@/lib/profiles';

const SLIDES = [
  {
    title: 'Know where your money goes',
    body: 'Log expenses and income in seconds. Home shows this month’s balance at a glance.',
    step: '01',
  },
  {
    title: 'One wallet for every account',
    body: 'Add banks, mobile wallets, and cash. Transfer between them without losing the trail.',
    step: '02',
  },
  {
    title: 'Loans, budgets, subscriptions',
    body: 'Track what you owe, stay within budget, and never miss a recurring bill.',
    step: '03',
  },
  {
    title: 'You’re ready',
    body: 'We’ll create a Cash Wallet to start. Add your bank or JazzCash anytime from Wallet.',
    step: '04',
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
      await markOnboardingComplete(user.id);

      const accounts = await listAccounts(true);
      if (accounts.length === 0) {
        await createAccount({
          userId: user.id,
          name: 'Cash Wallet',
          kind: 'cash',
          balance: 0,
          holderName:
            user.user_metadata?.full_name?.trim?.() ||
            user.user_metadata?.name?.trim?.() ||
            user.email?.split('@')[0] ||
            null,
        }).catch(() => undefined);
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
  const isLast = step === SLIDES.length - 1;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <LinearGradient
        colors={[colors.gradientFrom, colors.gradientTo]}
        style={styles.hero}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}>
        <Text style={styles.step}>{slide.step}</Text>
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
                  width: i === step ? 22 : 8,
                },
              ]}
            />
          ))}
        </View>

        <PrimaryButton
          label={finishing ? 'Setting up…' : isLast ? 'Go to Home' : 'Continue'}
          onPress={onNext}
          loading={finishing}
          gradient
        />

        {!isLast ? (
          <Pressable onPress={finish} style={styles.skip} disabled={finishing}>
            <Text style={{ color: colors.textMuted, fontWeight: '600' }}>Skip for now</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  hero: {
    paddingTop: 72,
    paddingHorizontal: 28,
    paddingBottom: 48,
    minHeight: 280,
    justifyContent: 'flex-end',
  },
  step: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 12,
  },
  heroTitle: {
    color: '#fff',
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.6,
    lineHeight: 38,
  },
  body: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 40,
  },
  bodyText: {
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '500',
  },
  dots: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 28,
    marginBottom: 28,
    alignItems: 'center',
  },
  dot: {
    height: 8,
    borderRadius: 999,
  },
  skip: {
    alignItems: 'center',
    marginTop: 16,
    padding: 8,
  },
});
