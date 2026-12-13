import { useCallback, useEffect, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { AccountAtmCard } from '@/components/AccountAtmCard';
import type { Account } from '@/constants/Banks';

type Props = {
  accounts: Account[];
  symbol: string;
  holderName: string;
  activeIndex: number;
  onIndexChange: (index: number) => void;
  onPressMenu: (account: Account) => void;
  onLongPress?: (account: Account) => void;
};

const SPRING = { damping: 22, stiffness: 260, mass: 0.72, overshootClamping: false };
const SNAP_MS = 220;

/**
 * Deck stack: front card slightly tilted, next cards peek behind.
 * Uses the root GestureHandlerRootView (no nested root view) and waits for React
 * to commit the next activeIndex before resetting dragX so there is zero 1-frame snap-back flicker.
 */
export function AccountCardStack({
  accounts,
  symbol,
  holderName,
  activeIndex,
  onIndexChange,
  onPressMenu,
  onLongPress,
}: Props) {
  const { width: screenW } = useWindowDimensions();
  const cardWidth = Math.min(screenW - 64, 320);
  const cardHeight = Math.round(cardWidth * 0.58);
  const dragX = useSharedValue(0);
  const locking = useSharedValue(0);
  const count = accounts.length;
  const threshold = Math.min(72, cardWidth * 0.22);

  // Reset shared values right AFTER React commits the new activeIndex (eliminates 1-frame flicker).
  useEffect(() => {
    dragX.value = 0;
    locking.value = 0;
  }, [activeIndex, count, dragX, locking]);

  const commitIndex = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(count - 1, next));
      onIndexChange(clamped);
    },
    [count, onIndexChange]
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-12, 12])
        .failOffsetY([-28, 28])
        .onUpdate((e) => {
          if (locking.value === 1) return;
          const atStart = activeIndex <= 0;
          const atEnd = activeIndex >= count - 1;
          let x = e.translationX;
          if ((atStart && x > 0) || (atEnd && x < 0)) {
            x *= 0.28;
          }
          dragX.value = x;
        })
        .onEnd((e) => {
          if (locking.value === 1) return;
          const dx = e.translationX;
          const vx = e.velocityX;
          const goNext = (dx < -threshold || vx < -650) && activeIndex < count - 1;
          const goPrev = (dx > threshold || vx > 650) && activeIndex > 0;

          if (goNext) {
            locking.value = 1;
            const target = -cardWidth * 1.15;
            dragX.value = withTiming(
              target,
              { duration: SNAP_MS, easing: Easing.out(Easing.cubic) },
              (finished) => {
                if (!finished) {
                  locking.value = 0;
                  dragX.value = 0;
                  return;
                }
                runOnJS(commitIndex)(activeIndex + 1);
              }
            );
            return;
          }

          if (goPrev) {
            locking.value = 1;
            const target = cardWidth * 1.15;
            dragX.value = withTiming(
              target,
              { duration: SNAP_MS, easing: Easing.out(Easing.cubic) },
              (finished) => {
                if (!finished) {
                  locking.value = 0;
                  dragX.value = 0;
                  return;
                }
                runOnJS(commitIndex)(activeIndex - 1);
              }
            );
            return;
          }

          dragX.value = withSpring(0, SPRING);
        })
        .onFinalize((_e, success) => {
          if (!success && locking.value === 0) {
            dragX.value = withSpring(0, SPRING);
          }
        }),
    [activeIndex, count, cardWidth, threshold, dragX, locking, commitIndex]
  );

  const depthOrder = [2, 1, 0].filter((depth) => activeIndex + depth < count);

  return (
    <View style={styles.root}>
      <GestureDetector gesture={pan}>
        <View style={[styles.wrap, { height: cardHeight + 36 }]}>
          {depthOrder.map((depth) => {
            const index = activeIndex + depth;
            const account = accounts[index];
            if (!account) return null;
            return (
              <DeckCard
                key={account.id}
                account={account}
                depth={depth}
                dragX={dragX}
                cardWidth={cardWidth}
                symbol={symbol}
                holderName={account.holder_name?.trim() || holderName}
                onPressMenu={() => onPressMenu(account)}
                onLongPress={onLongPress ? () => onLongPress(account) : undefined}
                onPress={() => {
                  if (depth === 0 || locking.value === 1) return;
                  commitIndex(index);
                }}
              />
            );
          })}
        </View>
      </GestureDetector>
    </View>
  );
}

function DeckCard({
  account,
  depth,
  dragX,
  cardWidth,
  symbol,
  holderName,
  onPressMenu,
  onLongPress,
  onPress,
}: {
  account: Account;
  depth: number;
  dragX: SharedValue<number>;
  cardWidth: number;
  symbol: string;
  holderName: string;
  onPressMenu: () => void;
  onLongPress?: () => void;
  onPress: () => void;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      dragX.value,
      [-cardWidth * 0.9, 0, cardWidth * 0.9],
      [1, 0, -1],
      Extrapolation.CLAMP
    );

    const baseX = depth * 28;
    const baseY = depth * 12;
    const baseRotate = depth === 0 ? -4 : depth === 1 ? 9 : 15;
    const baseScale = depth === 0 ? 1 : depth === 1 ? 0.93 : 0.86;

    const x =
      depth === 0
        ? dragX.value
        : baseX + interpolate(progress, [0, 1], [0, -baseX], Extrapolation.CLAMP);
    const y =
      depth === 0
        ? Math.abs(dragX.value) * 0.035
        : baseY + interpolate(progress, [0, 1], [0, -baseY * 0.85], Extrapolation.CLAMP);
    const rotate =
      depth === 0
        ? baseRotate + dragX.value * 0.035
        : baseRotate + interpolate(progress, [0, 1], [0, -baseRotate - 2], Extrapolation.CLAMP);
    const scale =
      depth === 0
        ? baseScale - Math.min(Math.abs(dragX.value) / (cardWidth * 8), 0.04)
        : baseScale + interpolate(progress, [0, 1], [0, 1 - baseScale], Extrapolation.CLAMP);
    const opacity =
      depth === 0
        ? interpolate(Math.abs(dragX.value), [0, cardWidth], [1, 0.55], Extrapolation.CLAMP)
        : depth === 1
          ? 0.96
          : 0.88;

    return {
      transform: [{ translateX: x }, { translateY: y }, { scale }, { rotate: `${rotate}deg` }],
      opacity,
      zIndex: 30 - depth,
    };
  });

  return (
    <Animated.View
      pointerEvents={depth === 0 ? 'auto' : 'box-none'}
      style={[styles.cardSlot, { width: cardWidth }, animatedStyle]}>
      <AccountAtmCard
        account={account}
        width={cardWidth}
        symbol={symbol}
        holderName={holderName}
        onPress={onPress}
        onPressMenu={onPressMenu}
        onLongPress={onLongPress}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { width: '100%' },
  wrap: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    marginBottom: 8,
  },
  cardSlot: {
    position: 'absolute',
  },
});
