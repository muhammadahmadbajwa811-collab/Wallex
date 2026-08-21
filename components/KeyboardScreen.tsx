import {
  createContext,
  useCallback,
  useContext,
  useRef,
  type ReactNode,
} from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

const KeyboardScrollContext = createContext<() => void>(() => undefined);

/** Call from focused inputs (Field uses this automatically when wrapped). */
export function useScrollOnFocus() {
  return useContext(KeyboardScrollContext);
}

/**
 * Keyboard-safe screen: stays finger-scrollable.
 * Android uses window pan (app.json) so we do not also resize/jump the layout.
 */
export function KeyboardScreen({
  children,
  style,
  contentContainerStyle,
  backgroundColor,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  backgroundColor?: string;
}) {
  const scrollRef = useRef<ScrollView>(null);

  const scrollFieldIntoView = useCallback(() => {
    // Intentionally empty: jumping to the end hid fields under the header.
  }, []);

  return (
    <KeyboardScrollContext.Provider value={scrollFieldIntoView}>
      <KeyboardAvoidingView
        style={[styles.flex, backgroundColor ? { backgroundColor } : null, style]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={Platform.OS === 'ios'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[styles.content, contentContainerStyle]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          showsVerticalScrollIndicator={false}
          bounces
          alwaysBounceVertical={false}>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </KeyboardScrollContext.Provider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 28 },
});
