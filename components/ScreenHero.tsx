import FontAwesome from '@expo/vector-icons/FontAwesome';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { useColorScheme } from '@/components/useColorScheme';
import { safeGoBack } from '@/lib/uiFeedback';

type Props = {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  children?: ReactNode;
  compact?: boolean;
  /** Show a back control (for modal feature screens that hide the stack header). */
  showBack?: boolean;
};

/** Coral gradient header used across Budge-style screens. */
export function ScreenHero({ title, subtitle, right, children, compact, showBack }: Props) {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const topPad = Math.max(insets.top, 12) + (showBack ? 8 : compact ? 12 : 14);

  return (
    <LinearGradient
      colors={[colors.gradientFrom, colors.gradientTo]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.hero, compact && styles.heroCompact, { paddingTop: topPad }]}>
      {showBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => safeGoBack()}
          hitSlop={10}
          style={({ pressed }) => [styles.backBtn, { opacity: pressed ? 0.75 : 1 }]}>
          <FontAwesome name="chevron-left" size={14} color="#fff" />
          <Text style={styles.backText}>Back</Text>
        </Pressable>
      ) : null}

      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  hero: {
    paddingHorizontal: 22,
    paddingBottom: 36,
  },
  heroCompact: {
    paddingBottom: 28,
  },
  backBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.18)',
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 14,
  },
  backText: resolveAppTextStyle({
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  }),
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  title: resolveAppTextStyle({
    color: '#fff',
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.3,
  }),
  subtitle: resolveAppTextStyle({
    color: 'rgba(255,255,255,0.85)',
    marginTop: 10,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  }),
});
