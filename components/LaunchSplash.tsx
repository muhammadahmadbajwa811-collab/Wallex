import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useAuth } from '@/lib/auth';
import { markLaunchSplashPlayed } from '@/lib/launchSplash';
import { applySystemStatusBarStyle } from '@/lib/statusBar';

const TICK_WIDTH = 196;
const TICK_HEIGHT = Math.round((TICK_WIDTH * 424) / 512);
const DRAW_MS = 850;
const HOLD_MS = 320;
/** Exact match with app.json native splash background — seamless zero-flash transition. */
const SPLASH_BG = '#FF5B3D';

type Props = {
  onDone: () => void;
};

/**
 * Cold-start animated splash:
 * Solid Wallex orange (#FF5B3D) screen with crisp white designer tick drawing left → right once.
 * Waits for native splash hand-off + tick decode before starting the sweep so App Lock / Keystore
 * never causes the animation to skip or vanish.
 */
export function LaunchSplash({ onDone }: Props) {
  const { loading: authLoading } = useAuth();
  const reveal = useSharedValue(0);
  const fade = useSharedValue(1);
  const [imageReady, setImageReady] = useState(false);
  const [nativeHidden, setNativeHidden] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const startedRef = useRef(false);
  const dismissedRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const finish = useCallback(() => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    onDoneRef.current();
  }, []);

  const markDrawn = useCallback(() => {
    setDrawn(true);
  }, []);

  // Hide the native splash first, then allow the tick sweep to begin on the very next paint.
  useEffect(() => {
    markLaunchSplashPlayed();
    applySystemStatusBarStyle('light', false);
    try {
      SplashScreen.setOptions({ duration: 0, fade: false });
    } catch {
      // Options unavailable in some environments.
    }
    let alive = true;
    requestAnimationFrame(() => {
      void SplashScreen.hideAsync()
        .catch(() => undefined)
        .finally(() => {
          if (alive) setNativeHidden(true);
        });
    });
    // Fallback in case onLoad takes longer or is skipped on fast memory cache hit.
    const imgFallback = setTimeout(() => {
      if (alive) setImageReady(true);
    }, 120);
    return () => {
      alive = false;
      clearTimeout(imgFallback);
    };
  }, []);

  // Start the left → right white tick draw ONLY after native splash is gone and image decoded.
  useEffect(() => {
    if (!nativeHidden || !imageReady || startedRef.current) return;
    startedRef.current = true;
    requestAnimationFrame(() => {
      reveal.value = withTiming(
        1,
        { duration: DRAW_MS, easing: Easing.inOut(Easing.cubic) },
        (finished) => {
          if (finished) runOnJS(markDrawn)();
        }
      );
    });
  }, [nativeHidden, imageReady, markDrawn, reveal]);

  useEffect(() => {
    if (authLoading || !drawn) return;
    const hold = setTimeout(() => {
      fade.value = withTiming(
        0,
        { duration: 260, easing: Easing.out(Easing.cubic) },
        (finished) => {
          if (finished) runOnJS(finish)();
        }
      );
    }, HOLD_MS);
    return () => clearTimeout(hold);
  }, [authLoading, drawn, fade, finish]);

  // Hard failsafe: guarantee splash always dismisses even if reduced-motion stalls animations.
  useEffect(() => {
    const bail = setTimeout(() => {
      finish();
    }, 6500);
    return () => clearTimeout(bail);
  }, [finish]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: fade.value,
  }));

  const clipStyle = useAnimatedStyle(() => ({
    width: TICK_WIDTH * reveal.value,
  }));

  return (
    <Animated.View
      accessibilityViewIsModal
      accessibilityLabel="Loading Wallex"
      style={[styles.overlay, overlayStyle, { pointerEvents: 'auto' }]}>
      <StatusBar style="light" />
      <View style={styles.stage}>
        <Animated.View style={[styles.clip, clipStyle]}>
          <Image
            source={require('../assets/images/splash-tick.webp')}
            style={styles.tick}
            resizeMode="contain"
            tintColor="#FFFFFF"
            onLoad={() => setImageReady(true)}
            onError={() => setImageReady(true)}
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
    zIndex: 9999,
    elevation: 9999,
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
    tintColor: '#FFFFFF',
  },
});
