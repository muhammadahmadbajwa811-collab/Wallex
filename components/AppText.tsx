import { Text, type TextProps, StyleSheet } from 'react-native';

import { resolveAppTextStyle } from '@/constants/Typography';

/** Text that always applies the app typeface + correct Android weight variants. */
export function AppText({ style, maxFontSizeMultiplier = 1.35, ...props }: TextProps) {
  const flat = StyleSheet.flatten(style) ?? {};
  return (
    <Text {...props} maxFontSizeMultiplier={maxFontSizeMultiplier} style={resolveAppTextStyle(flat)} />
  );
}
