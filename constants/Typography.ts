import { Platform, StyleSheet, type StyleProp, type TextStyle } from 'react-native';

/**
 * Same typeface Home already renders with.
 * Web: system UI stack · iOS: SF · Android: Roboto (sans-serif*)
 */
export const APP_FONT_FAMILY = Platform.select({
  web: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  ios: 'System',
  android: 'sans-serif',
  default: 'sans-serif',
}) as string;

/** Handwriting script for Wallet tagline (local asset — no new npm package). */
export const SCRIPT_FONT_FAMILY = 'Pacifico';

/**
 * On Android, `fontFamily: 'sans-serif'` + `fontWeight: '700'|'800'` often falls back to regular
 * unless we map explicit weights cleanly.
 */
export function androidFamilyForWeight(fontWeight?: TextStyle['fontWeight']): {
  fontFamily: string;
  fontWeight?: TextStyle['fontWeight'];
} {
  const w = fontWeight == null ? '400' : String(fontWeight);
  if (w === '100' || w === '200' || w === '300' || w === 'light') {
    return { fontFamily: 'sans-serif-light' };
  }
  if (w === '500' || w === '600' || w === 'medium') {
    return { fontFamily: 'sans-serif-medium' };
  }
  if (w === '700' || w === 'bold') {
    return { fontFamily: 'sans-serif', fontWeight: 'bold' };
  }
  if (w === '800' || w === '900' || w === 'black') {
    return { fontFamily: 'sans-serif-black' };
  }
  return { fontFamily: 'sans-serif' };
}

/** Apply the app typeface so bold/medium/black weights actually render (esp. Android). */
export function resolveAppTextStyle(style: TextStyle = {}): TextStyle {
  if (!style || typeof style !== 'object') return {};
  if (Platform.OS === 'android') {
    const hasCustomFamily =
      style.fontFamily &&
      style.fontFamily !== APP_FONT_FAMILY &&
      style.fontFamily !== 'sans-serif' &&
      !String(style.fontFamily).startsWith('sans-serif');
    if (hasCustomFamily) {
      return { ...style };
    }
    const { fontWeight, ...rest } = style;
    const mapped = androidFamilyForWeight(fontWeight);
    return mapped.fontWeight
      ? { ...rest, fontFamily: mapped.fontFamily, fontWeight: mapped.fontWeight }
      : { ...rest, fontFamily: mapped.fontFamily };
  }
  return { fontFamily: style.fontFamily ?? APP_FONT_FAMILY, ...style };
}

export function withAppFont(style?: StyleProp<TextStyle>): TextStyle {
  const flat = StyleSheet.flatten(style) ?? {};
  return resolveAppTextStyle(flat);
}
