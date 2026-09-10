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

type FocusLike = {
  nativeEvent?: {
    target?: number | unknown;
  };
};

type ScrollToFocused = (event?: FocusLike) => void;

const KeyboardScrollContext = createContext<ScrollToFocused>(() => undefined);

/** Call from focused inputs (Field uses this automatically when wrapped). */
export function useScrollOnFocus() {
  return useContext(KeyboardScrollContext);
}

type ScrollResponderLike = {
  scrollResponderScrollNativeHandleToKeyboard?: (
    nodeHandle: number | null,
    additionalOffset?: number,
    preventNegativeScrollOffset?: boolean
  ) => void;
  getScrollResponder?: () => ScrollResponderLike | null;
};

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
  const lastFocusEvent = useRef<FocusLike | null>(null);

  const scrollNativeHandleIntoView = useCallback((event?: FocusLike | null) => {
    const target = event?.nativeEvent?.target;
    const nodeHandle = typeof target === 'number' ? target : null;
    if (nodeHandle == null) {
      // Last-resort: bottom fields (note) — nudge content up.
      scrollRef.current?.scrollToEnd({ animated: true });
      return;
    }

    const scrollView = scrollRef.current as (ScrollView & ScrollResponderLike) | null;
    const responder =
      scrollView?.getScrollResponder?.() ?? (scrollView as unknown as ScrollResponderLike | null);
    const scrollToKeyboard = responder?.scrollResponderScrollNativeHandleToKeyboard;

    // Keep the caret/field a bit above the keyboard; multiline note needs more room.
    const offset = Platform.OS === 'android' ? 120 : 64;
    if (typeof scrollToKeyboard === 'function') {
      scrollToKeyboard(nodeHandle, offset, true);
      return;
    }
    scrollRef.current?.scrollToEnd({ animated: true });
  }, []);

  const scrollFieldIntoView = useCallback(
    (event?: FocusLike) => {
      if (event) lastFocusEvent.current = event;
      // Wait for keyboard + layout (Android resize) before measuring.
      const delay = Platform.OS === 'android' ? 280 : 120;
      setTimeout(() => {
        scrollNativeHandleIntoView(event ?? lastFocusEvent.current);
      }, delay);
      // Second pass after pad settles — note fields often need it.
      setTimeout(() => {
        scrollNativeHandleIntoView(event ?? lastFocusEvent.current);
      }, delay + 180);
    },
    [scrollNativeHandleIntoView]
  );

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, (e) => {
      // Android resize already shrinks the window — add buffer so bottom fields
      // (Note) can scroll fully above the keys. iOS needs a lighter pad.
      const h = e.endCoordinates?.height ?? 0;
      const extra =
        Platform.OS === 'android'
          ? Math.max(140, Math.round(h * 0.22))
          : Math.max(28, Math.round(h * 0.12));
      setKeyboardPad(extra);
      // Re-scroll the focused field after padding is applied.
      setTimeout(() => {
        scrollNativeHandleIntoView(lastFocusEvent.current);
      }, Platform.OS === 'android' ? 120 : 60);
    });
    const onHide = Keyboard.addListener(hideEvent, () => {
      setKeyboardPad(0);
      lastFocusEvent.current = null;
    });
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, [scrollNativeHandleIntoView]);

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
            keyboardPad > 0 ? { paddingBottom: 36 + keyboardPad } : null,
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
