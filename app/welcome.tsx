import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { SUPPORT_EMAIL, SUPPORT_SUBJECT } from '@/constants/Support';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { isOnboardingCompleteLocally } from '@/lib/onboarding';
import { markWelcomeSeen } from '@/lib/welcome';

export default function WelcomeScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const [leaving, setLeaving] = useState(false);

  async function onContinue() {
    if (!user || leaving) return;
    setLeaving(true);
    await markWelcomeSeen(user.id);
    const onboarded = await isOnboardingCompleteLocally(user.id);
    if (onboarded) router.replace('/(tabs)');
    else router.replace('/onboarding');
  }

  async function onContact() {
    const url = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(SUPPORT_SUBJECT)}`;
    try {
      await Linking.openURL(url);
    } catch {
      // mail app missing
    }
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingBottom: insets.bottom + 16 }]}>
      <LinearGradient
        colors={[colors.gradientFrom, colors.gradientTo]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.hero, { paddingTop: insets.top + 36 }]}>
        <View style={styles.mark}>
          <FontAwesome name="check" size={36} color={colors.primary} />
        </View>
        <Text style={styles.kicker}>You’re in</Text>
        <Text style={styles.title}>Welcome to Expense Tracker</Text>
        <Text style={styles.sub}>
          Your money, accounts, and budgets in one calm place. We’ll keep things simple from here.
        </Text>
      </LinearGradient>

      <View style={styles.body}>
        <Pressable
          onPress={onContact}
          accessibilityRole="button"
          accessibilityLabel="Contact support by email"
          style={[styles.supportCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.supportIcon, { backgroundColor: colors.primarySoft }]}>
            <FontAwesome name="envelope" size={22} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.supportTitle, { color: colors.text }]}>Need help anytime?</Text>
            <Text style={[styles.supportBody, { color: colors.textMuted }]}>
              Contact support from the app. We read every message — tap to email {SUPPORT_EMAIL}.
            </Text>
          </View>
          <FontAwesome name="angle-right" size={20} color={colors.textMuted} />
        </Pressable>

        <PrimaryButton label="Let’s go" onPress={onContinue} loading={leaving} gradient />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  hero: {
    paddingHorizontal: 28,
    paddingBottom: 40,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  mark: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
  },
  kicker: {
    color: 'rgba(255,255,255,0.9)',
    fontWeight: '700',
    fontSize: 13,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  title: {
    color: '#fff',
    fontSize: 32,
    fontWeight: '800',
    marginTop: 8,
    letterSpacing: -0.6,
  },
  sub: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 16,
    lineHeight: 24,
    marginTop: 12,
    fontWeight: '600',
  },
  body: {
    flex: 1,
    padding: 22,
    justifyContent: 'space-between',
    gap: 16,
  },
  supportCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    borderRadius: 20,
    padding: 16,
  },
  supportIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  supportTitle: { fontSize: 16, fontWeight: '800' },
  supportBody: { fontSize: 13, lineHeight: 19, marginTop: 4, fontWeight: '600' },
});
