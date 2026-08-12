import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Pressable, StyleSheet, Text } from 'react-native';

import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { safeGoBack } from '@/lib/uiFeedback';

/** Stack header back control for modal feature screens. */
export function ModalHeaderBack() {
  const colors = Colors[useColorScheme()];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Go back"
      onPress={() => safeGoBack()}
      hitSlop={10}
      style={({ pressed }) => [styles.btn, { opacity: pressed ? 0.7 : 1 }]}>
      <FontAwesome name="chevron-left" size={14} color={colors.primary} />
      <Text style={[styles.label, { color: colors.primary }]}>Back</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
  },
});
