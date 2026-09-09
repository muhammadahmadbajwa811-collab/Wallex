import { FlatList, SectionList, ScrollView } from 'react-native';

type WithDefaults = {
  defaultProps?: Record<string, unknown>;
};

let patched = false;

/**
 * App-wide: keep the keyboard open while scrolling / tapping form chrome.
 * Fixes the “first drag dismisses keyboard, second drag scrolls” feel.
 */
export function applyKeyboardScrollDefaults() {
  if (patched) return;
  patched = true;

  for (const Comp of [ScrollView, FlatList, SectionList] as WithDefaults[]) {
    Comp.defaultProps = {
      ...Comp.defaultProps,
      keyboardShouldPersistTaps: 'always',
      keyboardDismissMode: 'none',
      nestedScrollEnabled: true,
    };
  }
}

applyKeyboardScrollDefaults();
