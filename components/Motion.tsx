import { type ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeInRight,
  Layout,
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
    <Animated.View
      entering={FadeIn.duration(420).delay(delay).easing(ease)}
      layout={Layout.springify()}
      style={style}>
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
  return (
    <Animated.View
      entering={FadeInDown.duration(380)
        .delay(delay + index * 45)
        .easing(ease)
        .springify()
        .damping(16)}
      layout={Layout.springify()}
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
    <Animated.View entering={FadeInRight.duration(400).delay(delay).easing(ease)} style={style}>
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
    <Animated.View entering={ZoomIn.duration(320).delay(delay).springify()} style={style}>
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
        scale.value = withSpring(0.94, { damping: 14, stiffness: 220 });
        rest.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = withSpring(1, { damping: 12, stiffness: 200 });
        rest.onPressOut?.(e);
      }}
      style={[style, animatedStyle]}>
      {children}
    </AnimatedPressable>
  );
}
