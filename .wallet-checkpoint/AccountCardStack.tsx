import { useEffect } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

import { AccountAtmCard } from '@/components/AccountAtmCard';
import type { Account } from '@/constants/Banks';

const SCREEN_W = Dimensions.get('window').width;
const SWIPE_THRESHOLD = 56;

type Props = {
  accounts: Account[];
  symbol: string;
  holderName: string;
  activeIndex: number;
  onIndexChange: (index: number) => void;
  onPressMenu: (account: Account) => void;
  onLongPress?: (account: Account) => void;
};

/**
 * Deck stack matching the mock: front card slightly tilted,
 * next cards peek behind on the right. Swipe to cycle.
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
  const cardWidth = Math.min(SCREEN_W - 64, 320);
  const cardHeight = Math.round(cardWidth * 0.58);
  const dragX = useSharedValue(0);
  const indexSv = useSharedValue(activeIndex);

  useEffect(() => {
    indexSv.value = activeIndex;
    dragX.value = 0;
  }, [activeIndex, accounts.length, dragX, indexSv]);

  function goTo(next: number) {
    const clamped = Math.max(0, Math.min(accounts.length - 1, next));
    if (clamped !== activeIndex) onIndexChange(clamped);
  }

  const pan = Gesture.Pan()
    .activeOffsetX([-18, 18])
    .failOffsetY([-24, 24])
    .onUpdate((e) => {
      dragX.value = e.translationX;
    })
    .onEnd((e) => {
      const dx = e.translationX;
      const vx = e.velocityX;
      if ((dx < -SWIPE_THRESHOLD || vx < -500) && activeIndex < accounts.length - 1) {
        dragX.value = withSpring(0, { damping: 18, stiffness: 180 });
        runOnJS(goTo)(activeIndex + 1);
        return;
      }
      if ((dx > SWIPE_THRESHOLD || vx > 500) && activeIndex > 0) {
        dragX.value = withSpring(0, { damping: 18, stiffness: 180 });
        runOnJS(goTo)(activeIndex - 1);
        return;
      }
      dragX.value = withSpring(0, { damping: 16, stiffness: 200 });
    });

  // Render order: furthest behind first, active on top
  const depthOrder = [2, 1, 0].filter((depth) => activeIndex + depth < accounts.length);

  return (
    <GestureHandlerRootView style={styles.root}>
      <GestureDetector gesture={pan}>
        <View style={[styles.wrap, { height: cardHeight + 36 }]}>
          {depthOrder.map((depth) => {
            const index = activeIndex + depth;
            const account = accounts[index];
            if (!account) return null;
            return (
              <DeckCard
                key={`${account.id}-${depth}`}
                account={account}
                depth={depth}
                dragX={dragX}
                cardWidth={cardWidth}
                symbol={symbol}
                holderName={account.holder_name?.trim() || holderName}
                onPressMenu={() => onPressMenu(account)}
                onLongPress={onLongPress ? () => onLongPress(account) : undefined}
                onPress={() => {
                  if (depth === 0) return;
                  goTo(index);
                }}
              />
            );
          })}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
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
    const progress = interpolate(dragX.value, [-140, 0, 140], [1, 0, -1], Extrapolation.CLAMP);

    // Base deck offsets (mock: behind cards peek right + rotate more)
    const baseX = depth * 28;
    const baseY = depth * 12;
    const baseRotate = depth === 0 ? -4 : depth === 1 ? 9 : 15;
    const baseScale = depth === 0 ? 1 : depth === 1 ? 0.93 : 0.86;

    // Front card follows drag; behind cards ease toward front on swipe-left
    const x =
      depth === 0
        ? dragX.value * 0.85
        : baseX + interpolate(progress, [0, 1], [0, -baseX * 0.7], Extrapolation.CLAMP);
    const y =
      depth === 0
        ? Math.abs(dragX.value) * 0.04
        : baseY + interpolate(progress, [0, 1], [0, -baseY * 0.6], Extrapolation.CLAMP);
    const rotate =
      depth === 0
        ? baseRotate + dragX.value * 0.04
        : baseRotate + interpolate(progress, [0, 1], [0, -baseRotate + -3.5], Extrapolation.CLAMP);
    const scale =
      depth === 0
        ? baseScale
        : baseScale + interpolate(progress, [0, 1], [0, 1 - baseScale], Extrapolation.CLAMP);
    const opacity = depth === 0 ? 1 : depth === 1 ? 0.95 : 0.85;

    return {
      transform: [
        { translateX: x },
        { translateY: y },
        { scale },
        { rotate: `${rotate}deg` },
      ],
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
