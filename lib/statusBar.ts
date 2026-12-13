import { useFocusEffect } from 'expo-router';
import { setStatusBarStyle, type StatusBarStyle } from 'expo-status-bar';
import { useCallback, useEffect } from 'react';
import { AppState, Platform, StatusBar as RNStatusBar } from 'react-native';

/**
 * Applies the native status bar icon/text style reliably on Android & iOS.
 * Re-applies on focus, theme changes, and AppState 'active' so Android never
 * reverts white icons back to black after a Modal closes or when Wallex Dark
 * Mode runs on a Light Mode OS.
 */
export function applySystemStatusBarStyle(style: StatusBarStyle, animated = false) {
  if (Platform.OS === 'web') return;
  try {
    setStatusBarStyle(style, animated);
  } catch {
    // Fallback to RN StatusBar below
  }
  try {
    const barStyle =
      style === 'light' ? 'light-content' : style === 'dark' ? 'dark-content' : 'default';
    RNStatusBar.setBarStyle(barStyle, animated);
  } catch {
    // ignore on unsupported environments
  }
}

export function useFocusedStatusBar(style: StatusBarStyle) {
  useFocusEffect(
    useCallback(() => {
      applySystemStatusBarStyle(style, false);
      const timer = setTimeout(() => applySystemStatusBarStyle(style, false), 60);
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          applySystemStatusBarStyle(style, false);
        }
      });
      return () => {
        clearTimeout(timer);
        sub.remove();
      };
    }, [style])
  );

  useEffect(() => {
    applySystemStatusBarStyle(style, false);
  }, [style]);
}
