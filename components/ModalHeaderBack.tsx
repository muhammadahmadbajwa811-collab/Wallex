import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Pressable, StyleSheet } from 'react-native';

import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { safeGoBack } from '@/lib/uiFeedback';

/** Stack header back control — icon only so the screen title stays separate. */
export function ModalHeaderBack() {
  const colors = Colors[useColorScheme()];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Go back"
      onPress={() => safeGoBack()}
      hitSlop={12}
      style={({ pressed }) => [styles.btn, { opacity: pressed ? 0.7 : 1 }]}>
      <FontAwesome name="chevron-left" size={16} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
});
