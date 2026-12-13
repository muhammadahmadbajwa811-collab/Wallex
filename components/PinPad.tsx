import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'] as const;

type Props = {
  value: string;
  onChange: (next: string) => void;
  maxLength?: number;
  /** Called when value reaches maxLength after a digit press. */
  onFilled?: (pin: string) => void;
  disabled?: boolean;
  hint?: string | null;
};

/** In-app PIN keypad — responsive 3-column grid across compact & large screens. */
export function PinPad({
  value,
  onChange,
  maxLength = 6,
  onFilled,
  disabled,
  hint = '4–6 digits',
}: Props) {
  const colors = Colors[useColorScheme()];
  const { width } = useWindowDimensions();

  // Always fit 3 keys + 2 gaps comfortably even on narrow 320px screens.
  const gridWidth = Math.min(308, Math.max(240, width - 48));
  const gap = 12;
  const keyWidth = Math.floor((gridWidth - gap * 2) / 3);
  const keyHeight = Math.min(64, Math.max(54, Math.round(keyWidth * 0.72)));

  function press(key: (typeof KEYS)[number]) {
    if (disabled) return;
    if (key === '') return;
    if (key === 'back') {
      onChange(value.slice(0, -1));
      return;
    }
    if (value.length >= maxLength) return;
    const next = value + key;
    onChange(next);
    if (next.length === maxLength) {
      onFilled?.(next);
    }
  }

  const slots = Math.max(4, Math.min(maxLength, Math.max(value.length, Math.min(4, maxLength))));

  return (
    <View style={styles.wrap}>
      <View
        style={styles.dots}
        accessible
        accessibilityLabel={`${value.length} of ${slots} PIN digits entered`}>
        {Array.from({ length: slots }).map((_, i) => (
          <View
            key={i}
            style={[
              styles.dot,
              {
                backgroundColor: i < value.length ? colors.primary : colors.border,
                borderColor: colors.border,
              },
            ]}
          />
        ))}
      </View>

      <View style={[styles.grid, { width: gridWidth, gap }]}>
        {KEYS.map((key, index) => {
          if (key === '') {
            return (
              <View
                key={`empty-${index}`}
                style={{ width: keyWidth, height: keyHeight }}
              />
            );
          }
          const isBack = key === 'back';
          return (
            <Pressable
              key={isBack ? 'back' : key}
              disabled={disabled}
              onPress={() => press(key)}
              accessibilityRole="button"
              accessibilityLabel={isBack ? 'Delete digit' : `Digit ${key}`}
              style={({ pressed }) => [
                styles.key,
                {
                  width: keyWidth,
                  height: keyHeight,
                  backgroundColor: pressed ? colors.primarySoft : colors.card,
                  borderColor: colors.border,
                  opacity: disabled ? 0.5 : 1,
                },
              ]}>
              {isBack ? (
                <FontAwesome name="long-arrow-left" size={20} color={colors.text} />
              ) : (
                <Text
                  style={resolveAppTextStyle({
                    color: colors.text,
                    fontSize: 26,
                    fontWeight: '700',
                  })}>
                  {key}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>

      {hint ? (
        <Text
          style={resolveAppTextStyle({
            color: colors.textMuted,
            fontSize: 12,
            fontWeight: '500',
            textAlign: 'center',
            marginTop: 14,
          })}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', alignItems: 'center' },
  dots: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 28,
    minHeight: 16,
    alignItems: 'center',
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  grid: {
    direction: 'ltr',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  key: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
