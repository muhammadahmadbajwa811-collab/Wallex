import { Platform, type TextStyle } from 'react-native';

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
 * On Android, `fontFamily: 'sans-serif'` + `fontWeight: '700'|'800'` often ignores
 * the weight (looks like old regular text). Map weights to Roboto family variants.
 */
export function androidFamilyForWeight(fontWeight?: TextStyle['fontWeight']): string {
  const w = fontWeight == null ? '400' : String(fontWeight);
  if (w === '100' || w === '200' || w === '300' || w === 'light') return 'sans-serif-light';
  if (w === '500' || w === '600' || w === 'medium') return 'sans-serif-medium';
  if (w === '700' || w === 'bold') return 'sans-serif-medium';
  if (w === '800' || w === '900' || w === 'black') return 'sans-serif-black';
  return 'sans-serif';
}

/** Apply the app typeface so bold/medium weights actually render (esp. Android). */
export function resolveAppTextStyle(style: TextStyle = {}): TextStyle {
  if (Platform.OS === 'android') {
    const family =
      style.fontFamily &&
      style.fontFamily !== APP_FONT_FAMILY &&
      style.fontFamily !== 'sans-serif' &&
      !String(style.fontFamily).startsWith('sans-serif')
        ? style.fontFamily
        : androidFamilyForWeight(style.fontWeight);
    // Named Roboto families already encode weight — keep fontWeight out so RN
    // doesn't fall back to regular sans-serif.
    const { fontWeight: _ignored, ...rest } = style;
    return { ...rest, fontFamily: family };
  }
  return { fontFamily: style.fontFamily ?? APP_FONT_FAMILY, ...style };
}

export function withAppFont(style?: TextStyle | TextStyle[]): TextStyle[] {
  const list = Array.isArray(style) ? style : style ? [style] : [];
  return list.map((s) => resolveAppTextStyle(s));
}
