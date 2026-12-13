import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type RefreshControlProps,
  type StyleProp,
  type TextInput,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type FocusArg = RefObject<TextInput | null> | TextInput | unknown;
type ScrollToFocused = (inputOrEvent?: FocusArg) => void;

const KeyboardScrollContext = createContext<ScrollToFocused>(() => undefined);

/** Call from focused inputs (Field uses this automatically when wrapped). */
export function useScrollOnFocus() {
  return useContext(KeyboardScrollContext);
}

function unwrapTextInput(arg?: FocusArg): TextInput | null {
  if (!arg || typeof arg !== 'object') return null;
  if ('current' in arg) {
    const cur = (arg as RefObject<TextInput | null>).current;
    return cur && typeof cur.measureInWindow === 'function' ? cur : null;
  }
  if ('measureInWindow' in arg && typeof (arg as TextInput).measureInWindow === 'function') {
    return arg as TextInput;
  }
  return null;
}

/**
 * Fabric-safe keyboard screen:
 * - Preserves full finger scrolling while the keyboard stays open (`keyboardDismissMode="none"`).
 * - Measures the actual focused TextInput via `measureInWindow` and scrolls ONLY the minimal
 *   delta needed to uncover it if hidden behind the keyboard — NEVER jumps to the bottom when
 *   tapping upper or middle fields!
 * - Gives ample bottom padding while the keyboard is open so bottom fields (like starting amount
 *   in Account creation or Notes) scroll cleanly above the keys.
 */
export function KeyboardScreen({
  children,
  style,
  contentContainerStyle,
  backgroundColor,
  refreshControl,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  backgroundColor?: string;
  refreshControl?: ReactElement<RefreshControlProps>;
}) {
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const scrollYRef = useRef(0);
  const keyboardHeightRef = useRef(0);
  const keyboardTopYRef = useRef(0);
  const focusedInputRef = useRef<TextInput | null>(null);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
  }, []);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  const ensureFocusedVisible = useCallback(() => {
    const input = focusedInputRef.current;
    const kbH = keyboardHeightRef.current;
    if (!input || kbH <= 0 || typeof input.measureInWindow !== 'function') return;

    try {
      input.measureInWindow((_x, y, _w, h) => {
        if (!Number.isFinite(y) || !Number.isFinite(h) || h <= 0) return;
        const winH = Dimensions.get('window').height;
        const kbTop =
          keyboardTopYRef.current > 0 && keyboardTopYRef.current < winH
            ? keyboardTopYRef.current
            : winH - kbH;
        const safeMarginBottom = 32;
        const visibleBottom = kbTop - safeMarginBottom;
        const visibleTop = insets.top + 60;
        const fieldBottom = y + h;

        if (fieldBottom > visibleBottom) {
          const delta = fieldBottom - visibleBottom;
          scrollRef.current?.scrollTo({
            y: Math.max(0, scrollYRef.current + delta),
            animated: true,
          });
        } else if (y < visibleTop && scrollYRef.current > 0) {
          const deltaUp = visibleTop - y;
          scrollRef.current?.scrollTo({
            y: Math.max(0, scrollYRef.current - deltaUp),
            animated: true,
          });
        }
      });
    } catch {
      // Input may have unmounted mid-frame.
    }
  }, [insets.top]);

  const scrollFieldIntoView = useCallback(
    (inputOrEvent?: FocusArg) => {
      const node = unwrapTextInput(inputOrEvent);
      if (node) {
        focusedInputRef.current = node;
      }
      // If keyboard is already open (switching between inputs), uncover immediately if needed.
      if (keyboardHeightRef.current > 0) {
        schedule(ensureFocusedVisible, 50);
      }
    },
    [ensureFocusedVisible, schedule]
  );

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const onShow = Keyboard.addListener(showEvent, (e) => {
      const h = e.endCoordinates?.height ?? 0;
      const screenY = e.endCoordinates?.screenY ?? 0;
      keyboardHeightRef.current = h;
      keyboardTopYRef.current = screenY;
      setKeyboardHeight(h);
      // Wait one layout pass for the dynamic bottom padding, then uncover if hidden.
      schedule(ensureFocusedVisible, Platform.OS === 'android' ? 80 : 60);
      schedule(ensureFocusedVisible, Platform.OS === 'android' ? 220 : 180);
    });

    const onHide = Keyboard.addListener(hideEvent, () => {
      keyboardHeightRef.current = 0;
      keyboardTopYRef.current = 0;
      focusedInputRef.current = null;
      clearTimers();
      setKeyboardHeight(0);
    });

    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, [ensureFocusedVisible, schedule, clearTimers]);

  const handleScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollYRef.current = e.nativeEvent.contentOffset.y;
  }, []);

  // On Android edge-to-edge, the IME can overlay the ScrollView, so reserve full keyboardHeight + cushion
  // in contentContainerStyle so bottom fields can always scroll well above the keys.
  const dynamicBottomPad =
    keyboardHeight > 0
      ? Platform.OS === 'android'
        ? keyboardHeight + insets.bottom + 56
        : 48
      : Math.max(insets.bottom, 16) + 24;

  return (
    <KeyboardScrollContext.Provider value={scrollFieldIntoView}>
      <KeyboardAvoidingView
        style={[styles.flex, backgroundColor ? { backgroundColor } : null, style]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={Platform.OS === 'ios'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}>
        <ScrollView
          ref={scrollRef}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          refreshControl={refreshControl}
          contentContainerStyle={[
            styles.content,
            contentContainerStyle,
            { paddingBottom: dynamicBottomPad },
          ]}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="none"
          nestedScrollEnabled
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
