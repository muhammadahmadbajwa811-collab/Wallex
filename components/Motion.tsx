import { type ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeInRight,
  ZoomIn,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

const ease = Easing.out(Easing.cubic);

export function FadeInView({
  children,
  delay = 0,
  style,
}: {
  children: ReactNode;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Animated.View entering={FadeIn.duration(280).delay(delay).easing(ease)} style={style}>
      {children}
    </Animated.View>
  );
}

export function SlideUpView({
  children,
  delay = 0,
  style,
  index = 0,
}: {
  children: ReactNode;
  delay?: number;
  style?: StyleProp<ViewStyle>;
  index?: number;
}) {
  // Cap stagger so long lists don’t schedule dozens of animations.
  const stagger = Math.min(index, 4) * 28;
  return (
    <Animated.View
      entering={FadeInDown.duration(260).delay(delay + stagger).easing(ease)}
      style={style}>
      {children}
    </Animated.View>
  );
}

export function SlideRightView({
  children,
  delay = 0,
  style,
}: {
  children: ReactNode;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Animated.View entering={FadeInRight.duration(280).delay(delay).easing(ease)} style={style}>
      {children}
    </Animated.View>
  );
}

export function PopInView({
  children,
  delay = 0,
  style,
}: {
  children: ReactNode;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Animated.View entering={ZoomIn.duration(240).delay(delay)} style={style}>
      {children}
    </Animated.View>
  );
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function BouncePressable({
  children,
  style,
  ...rest
}: PressableProps & { style?: StyleProp<ViewStyle> }) {
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(e) => {
        scale.value = withSpring(0.96, { damping: 16, stiffness: 260 });
        rest.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = withSpring(1, { damping: 14, stiffness: 240 });
        rest.onPressOut?.(e);
      }}
      style={[style, animatedStyle]}>
      {children}
    </AnimatedPressable>
  );
}
