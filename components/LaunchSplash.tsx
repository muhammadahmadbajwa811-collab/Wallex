import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import * as SplashScreen from 'expo-splash-screen';

import { useAuth } from '@/lib/auth';

const CORAL = '#FF6B5B';
const LOGO_SIZE = 200;

type Props = {
  onDone: () => void;
};

/** Cold-start overlay: the original splash mark, including its unique tick. */
export function LaunchSplash({ onDone }: Props) {
  const { loading: authLoading } = useAuth();
  const progress = useSharedValue(0);
  const fade = useSharedValue(1);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const dismissed = useRef(false);

  const finish = useCallback(() => {
    if (dismissed.current) return;
    dismissed.current = true;
    onDoneRef.current();
  }, []);

  useEffect(() => {
    try {
      SplashScreen.setOptions({ duration: 0, fade: false });
    } catch {
      // Options are unavailable in some environments.
    }
    SplashScreen.hideAsync().catch(() => undefined);
    progress.value = withTiming(1, { duration: 720, easing: Easing.out(Easing.cubic) });
  }, [progress]);

  useEffect(() => {
    if (authLoading) return;
    const hold = setTimeout(() => {
      fade.value = withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) }, (finished) => {
        if (finished) runOnJS(finish)();
      });
    }, 900);
    return () => clearTimeout(hold);
  }, [authLoading, fade, finish]);

  useEffect(() => {
    const bail = setTimeout(() => {
      fade.value = withTiming(0, { duration: 200 }, (finished) => {
        if (finished) runOnJS(finish)();
      });
    }, 10000);
    return () => clearTimeout(bail);
  }, [fade, finish]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: fade.value,
  }));

  const logoStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [0.15, 1]),
    transform: [{ scale: interpolate(progress.value, [0, 1], [0.9, 1]) }],
  }));

  return (
    <Animated.View
      pointerEvents="auto"
      accessibilityViewIsModal
      accessibilityLabel="Loading Expense Tracker"
      style={[styles.overlay, overlayStyle]}>
      <Animated.Image
        source={require('../assets/images/splash-icon.png')}
        style={[styles.wallet, logoStyle]}
        resizeMode="contain"
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: CORAL,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
    elevation: 100,
  },
  wallet: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
  },
});
