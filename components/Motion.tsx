import { type ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeInRight,
  ZoomIn,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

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
    <Animated.View entering={FadeIn.duration(380).delay(delay)} style={style}>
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
  const stagger = Math.min(index, 4) * 40;
  return (
    <Animated.View entering={FadeInDown.duration(420).delay(delay + stagger)} style={style}>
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
    <Animated.View entering={FadeInRight.duration(400).delay(delay)} style={style}>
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
    <Animated.View entering={ZoomIn.duration(280).delay(delay)} style={style}>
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
        scale.value = withSpring(0.97, { damping: 18, stiffness: 280 });
        rest.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = withSpring(1, { damping: 16, stiffness: 240 });
        rest.onPressOut?.(e);
      }}
      style={[style, animatedStyle]}>
      {children}
    </AnimatedPressable>
  );
}
