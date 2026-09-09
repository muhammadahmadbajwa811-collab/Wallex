import { Text, type TextProps, StyleSheet } from 'react-native';

import { resolveAppTextStyle } from '@/constants/Typography';

/** Text that always applies the app typeface + correct Android weight variants. */
export function AppText({ style, ...props }: TextProps) {
  const flat = StyleSheet.flatten(style) ?? {};
  return <Text {...props} style={resolveAppTextStyle(flat)} />;
}
