import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G, Line, Path } from 'react-native-svg';

const TRACK_W = 70;
const TRACK_H = 36;
const PAD = 3;
const KNOB = TRACK_H - PAD * 2; // 30
const TRAVEL = TRACK_W - KNOB - PAD * 2; // 34

type Props = {
  isDark: boolean;
  onToggle: (nextDark: boolean) => void;
};

/**
 * Single animated pill theme switch matching the Wallex reference design:
 * - Light Mode: vibrant Wallex Orange (#FF5B3D), crisp white radiating Sun on the left,
 *   large white circular knob on the right.
 * - Dark Mode: pitch Black (#090A0E) with subtle edge ring, white circular knob slid smoothly
 *   to the left, crisp white crescent Moon + stars on the right.
 */
export function ThemeTogglePill({ isDark, onToggle }: Props) {
  const progress = useSharedValue(isDark ? 1 : 0);

  useEffect(() => {
    progress.value = withSpring(isDark ? 1 : 0, {
      damping: 18,
      stiffness: 220,
      mass: 0.75,
    });
  }, [isDark, progress]);

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], ['#FF5B3D', '#090A0E']),
    borderColor: interpolateColor(
      progress.value,
      [0, 1],
      ['rgba(255,91,61,0.0)', 'rgba(255,255,255,0.22)']
    ),
  }));

  // Light (0) -> knob on right (TRAVEL); Dark (1) -> knob slides smoothly to left (0).
  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - progress.value) * TRAVEL }],
  }));

  const sunStyle = useAnimatedStyle(() => ({
    opacity: withTiming(isDark ? 0 : 1, { duration: 150, easing: Easing.out(Easing.quad) }),
    transform: [{ scale: withTiming(isDark ? 0.65 : 1, { duration: 160 }) }],
  }));

  const moonStyle = useAnimatedStyle(() => ({
    opacity: withTiming(isDark ? 1 : 0, { duration: 150, easing: Easing.out(Easing.quad) }),
    transform: [{ scale: withTiming(isDark ? 1 : 0.65, { duration: 160 }) }],
  }));

  return (
    <Pressable
      onPress={() => onToggle(!isDark)}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: isDark }}
      accessibilityLabel={isDark ? 'Dark mode enabled. Tap for Light mode.' : 'Light mode enabled. Tap for Dark mode.'}>
      <Animated.View style={[styles.track, trackStyle]}>
        {/* Sun icon (visible on LEFT in Light mode) */}
        <Animated.View pointerEvents="none" style={[styles.iconSlotLeft, sunStyle]}>
          <Svg width={22} height={22} viewBox="0 0 24 24">
            <Circle cx="12" cy="12" r="5" fill="#FFFFFF" />
            <G stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round">
              <Line x1="12" y1="2.2" x2="12" y2="4.4" />
              <Line x1="12" y1="19.6" x2="12" y2="21.8" />
              <Line x1="2.2" y1="12" x2="4.4" y2="12" />
              <Line x1="19.6" y1="12" x2="21.8" y2="12" />
              <Line x1="5.07" y1="5.07" x2="6.63" y2="6.63" />
              <Line x1="17.37" y1="17.37" x2="18.93" y2="18.93" />
              <Line x1="18.93" y1="5.07" x2="17.37" y2="6.63" />
              <Line x1="6.63" y1="17.37" x2="5.07" y2="18.93" />
            </G>
          </Svg>
        </Animated.View>

        {/* Crescent Moon + Stars icon (visible on RIGHT in Dark mode) */}
        <Animated.View pointerEvents="none" style={[styles.iconSlotRight, moonStyle]}>
          <Svg width={22} height={22} viewBox="0 0 24 24">
            <Path
              d="M19.2 14.9A7.3 7.3 0 0 1 9.6 5.3a7.3 7.3 0 1 0 9.6 9.6Z"
              fill="#FFFFFF"
            />
            {/* Three tiny 4-point stars */}
            <Path
              d="M15.2 4.5 L15.7 5.9 L17.1 6.4 L15.7 6.9 L15.2 8.3 L14.7 6.9 L13.3 6.4 L14.7 5.9 Z"
              fill="#FFFFFF"
            />
            <Path
              d="M19.3 7.8 L19.65 8.75 L20.6 9.1 L19.65 9.45 L19.3 10.4 L18.95 9.45 L18 9.1 L18.95 8.75 Z"
              fill="#FFFFFF"
            />
            <Circle cx="13.2" cy="9.7" r="0.9" fill="#FFFFFF" />
          </Svg>
        </Animated.View>

        {/* Sliding white circular thumb */}
        <View pointerEvents="none" style={styles.knobLane}>
          <Animated.View style={[styles.knob, knobStyle]} />
        </View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    direction: 'ltr',
    width: TRACK_W,
    height: TRACK_H,
    borderRadius: TRACK_H / 2,
    borderWidth: 1,
    padding: PAD,
    justifyContent: 'center',
  },
  iconSlotLeft: {
    position: 'absolute',
    left: 8,
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconSlotRight: {
    position: 'absolute',
    right: 8,
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  knobLane: {
    width: TRACK_W - PAD * 2,
    height: KNOB,
    justifyContent: 'center',
  },
  knob: {
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
});
