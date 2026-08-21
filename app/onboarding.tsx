import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { createAccount, listAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { endOnboardingPreview, markOnboardingComplete } from '@/lib/onboarding';
import { updateProfile } from '@/lib/profiles';
import { paramString } from '@/lib/uiFeedback';

const SLIDES: {
  title: string;
  body: string;
  step: string;
  icon: ComponentProps<typeof FontAwesome>['name'];
  accent: string;
}[] = [
  {
    title: 'See every amount',
    body: 'Log spend and income in seconds. Home shows this month at a glance — what came in, what went out, and what’s left.',
    step: '01',
    icon: 'pie-chart',
    accent: 'rgba(255, 214, 170, 0.95)',
  },
  {
    title: 'One wallet, every account',
    body: 'Banks, cards, mobile wallets, and cash — keep them together. Move money between them without losing the trail.',
    step: '02',
    icon: 'credit-card',
    accent: 'rgba(186, 230, 253, 0.95)',
  },
  {
    title: 'Loans, budgets, bills',
    body: 'Track what you lent or borrowed, stay inside budget, and never miss a recurring payment.',
    step: '03',
    icon: 'handshake-o',
    accent: 'rgba(187, 247, 208, 0.95)',
  },
  {
    title: 'You’re ready',
    body: 'We’ll add a Cash Wallet to start. Add your bank or wallet anytime from the Wallet tab.',
    step: '04',
    icon: 'check-circle',
    accent: 'rgba(254, 215, 226, 0.95)',
  },
];

export default function OnboardingScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ preview?: string | string[] }>();
  const preview = paramString(params.preview) === '1';
  const [step, setStep] = useState(0);
  const [finishing, setFinishing] = useState(false);

  function closePreview() {
    endOnboardingPreview();
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }

  async function finish() {
    if (preview) {
      closePreview();
      return;
    }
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
      void finish();
    }
  }

  const slide = SLIDES[step];
  const isLast = step === SLIDES.length - 1;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <LinearGradient
        colors={[colors.gradientFrom, colors.gradientTo]}
        style={[styles.hero, { paddingTop: Math.max(insets.top, 16) + 8 }]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}>
        <View style={styles.orbLarge} />
        <View style={styles.orbSmall} />
        <View style={styles.heroTop}>
          <Text style={styles.brand}>Expense Tracker</Text>
          {preview ? (
            <Pressable onPress={closePreview} hitSlop={12} style={styles.closeBtn}>
              <FontAwesome name="times" size={16} color="#fff" />
            </Pressable>
          ) : (
            <Text style={styles.step}>{slide.step} / 04</Text>
          )}
        </View>

        <View style={[styles.iconWrap, { backgroundColor: slide.accent }]}>
          <FontAwesome name={slide.icon} size={40} color={colors.gradientFrom} />
        </View>
        <Text style={styles.heroTitle}>{slide.title}</Text>
      </LinearGradient>

      <View style={[styles.body, { paddingBottom: Math.max(insets.bottom, 16) + 16 }]}>
        <Text style={[styles.bodyText, { color: colors.textMuted }]}>{slide.body}</Text>

        <View style={styles.dots}>
          {SLIDES.map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                {
                  backgroundColor: i === step ? colors.primary : colors.border,
                  width: i === step ? 26 : 8,
                },
              ]}
            />
          ))}
        </View>

        <PrimaryButton
          label={
            finishing
              ? 'Setting up…'
              : isLast
                ? preview
                  ? 'Done'
                  : 'Go to Home'
                : 'Continue'
          }
          onPress={onNext}
          loading={finishing}
          gradient
        />

        {!isLast ? (
          <Pressable
            onPress={() => void finish()}
            style={styles.skip}
            disabled={finishing}>
            <Text style={{ color: colors.textMuted, fontWeight: '600' }}>
              {preview ? 'Close' : 'Skip for now'}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  hero: {
    paddingHorizontal: 28,
    paddingBottom: 40,
    minHeight: 340,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  orbLarge: {
    position: 'absolute',
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(255,255,255,0.14)',
    top: -60,
    right: -70,
  },
  orbSmall: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(255,255,255,0.1)',
    bottom: 40,
    left: -40,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 28,
    zIndex: 2,
  },
  brand: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  step: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  iconWrap: {
    width: 88,
    height: 88,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    zIndex: 2,
  },
  heroTitle: {
    color: '#fff',
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.7,
    lineHeight: 40,
    zIndex: 2,
  },
  body: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 28,
  },
  bodyText: {
    fontSize: 16,
    lineHeight: 25,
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
