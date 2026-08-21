import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { subscribeToast } from '@/lib/toast';

const SHOW_MS = 2800;

export function ToastHost() {
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<{ title: string; message?: string } | null>(null);
  const opacity = useSharedValue(0);
  const translate = useSharedValue(12);

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    const unsub = subscribeToast((payload) => {
      if (hideTimer) clearTimeout(hideTimer);
      setToast(payload);
      opacity.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) });
      translate.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.cubic) });
      hideTimer = setTimeout(() => {
        opacity.value = withTiming(0, { duration: 220 });
        translate.value = withTiming(8, { duration: 220 });
        setTimeout(() => setToast(null), 240);
      }, SHOW_MS);
    });
    return () => {
      unsub();
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, [opacity, translate]);

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translate.value }],
  }));

  if (!toast) return null;

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={[styles.wrap, { bottom: Math.max(insets.bottom, 12) + 72 }, style]}>
      <Text style={styles.title} numberOfLines={2}>
        {toast.title}
      </Text>
      {toast.message ? (
        <Text style={styles.body} numberOfLines={3}>
          {toast.message}
        </Text>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 200,
    elevation: 20,
    backgroundColor: '#1A1D26',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  title: { color: '#fff', fontWeight: '800', fontSize: 15 },
  body: { color: 'rgba(255,255,255,0.82)', fontSize: 13, marginTop: 4, lineHeight: 18 },
});
