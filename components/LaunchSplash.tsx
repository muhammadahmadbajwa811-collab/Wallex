import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import * as SplashScreen from 'expo-splash-screen';

import { useAuth } from '@/lib/auth';

const TICK_WIDTH = 196;
const TICK_HEIGHT = Math.round((TICK_WIDTH * 424) / 512);
const DRAW_MS = 900;
const HOLD_MS = 380;
/** Match home wash so we never flash a solid orange rectangle. */
const SPLASH_BG = '#F5F6FA';

type Props = {
  onDone: () => void;
};

/** Cold-start overlay: orange tick drawn left → right on a light canvas (no orange box). */
export function LaunchSplash({ onDone }: Props) {
  const { loading: authLoading } = useAuth();
  const reveal = useSharedValue(0.08);
  const fade = useSharedValue(1);
  const [drawn, setDrawn] = useState(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const dismissed = useRef(false);

  const finish = useCallback(() => {
    if (dismissed.current) return;
    dismissed.current = true;
    onDoneRef.current();
  }, []);

  const markDrawn = useCallback(() => {
    setDrawn(true);
  }, []);

  useEffect(() => {
    try {
      SplashScreen.setOptions({ duration: 0, fade: false });
    } catch {
      // Options are unavailable in some environments.
    }
    // Hide native splash only after this view is up — avoids orange-box → arrow flash.
    requestAnimationFrame(() => {
      SplashScreen.hideAsync().catch(() => undefined);
    });
    reveal.value = withTiming(1, { duration: DRAW_MS, easing: Easing.inOut(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(markDrawn)();
    });
  }, [markDrawn, reveal]);

  useEffect(() => {
    if (authLoading || !drawn) return;
    const hold = setTimeout(() => {
      fade.value = withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) }, (finished) => {
        if (finished) runOnJS(finish)();
      });
    }, HOLD_MS);
    return () => clearTimeout(hold);
  }, [authLoading, drawn, fade, finish]);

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

  const clipStyle = useAnimatedStyle(() => ({
    width: TICK_WIDTH * reveal.value,
  }));

  return (
    <Animated.View
      accessibilityViewIsModal
      accessibilityLabel="Loading Expense Tracker"
      style={[styles.overlay, overlayStyle, { pointerEvents: 'auto' }]}>
      <View style={styles.stage}>
        <Animated.View style={[styles.clip, clipStyle]}>
          <Image
            source={require('../assets/images/splash-tick.webp')}
            style={styles.tick}
            resizeMode="contain"
          />
        </Animated.View>
      </View>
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
    backgroundColor: SPLASH_BG,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
    elevation: 100,
  },
  stage: {
    width: TICK_WIDTH,
    height: TICK_HEIGHT,
  },
  clip: {
    height: TICK_HEIGHT,
    overflow: 'hidden',
  },
  tick: {
    width: TICK_WIDTH,
    height: TICK_HEIGHT,
  },
});
