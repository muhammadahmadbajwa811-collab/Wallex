import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Keyboard,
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
 * Keyboard-safe screen: stays finger-scrollable WHILE the keyboard stays open.
 * Do not use keyboardDismissMode="on-drag" — that was dismissing the keyboard
 * on the first scroll attempt across the app.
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
  const [keyboardPad, setKeyboardPad] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, (e) => {
      // With Android resize, the window already shrinks — only add a small buffer.
      // With pan / iOS, pad so the focused field can scroll above the keys.
      const extra = Platform.OS === 'android' ? 24 : Math.max(0, e.endCoordinates.height * 0.15);
      setKeyboardPad(extra);
    });
    const onHide = Keyboard.addListener(hideEvent, () => setKeyboardPad(0));
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, []);

  const scrollFieldIntoView = useCallback(() => {
    // Keep empty: auto-jumping often hid fields under headers.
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
          contentContainerStyle={[
            styles.content,
            contentContainerStyle,
            keyboardPad > 0 ? { paddingBottom: 28 + keyboardPad } : null,
          ]}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="none"
          nestedScrollEnabled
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
