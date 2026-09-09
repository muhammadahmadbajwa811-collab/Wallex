import { Platform, StyleSheet, Text, TextInput } from 'react-native';

import { APP_FONT_FAMILY, resolveAppTextStyle } from '@/constants/Typography';

type StyleMap = Record<string, Record<string, unknown>>;

let patched = false;

function looksLikeTextStyle(style: Record<string, unknown>) {
  if (!style || typeof style !== 'object') return false;
  // Script / custom faces keep their own family; still allow weight resolution
  // when they already set fontFamily to a non-app face.
  const family = style.fontFamily;
  if (
    family != null &&
    family !== APP_FONT_FAMILY &&
    family !== 'sans-serif' &&
    family !== 'System' &&
    !String(family).startsWith('sans-serif')
  ) {
    return false;
  }
  return (
    style.fontSize != null ||
    style.fontWeight != null ||
    style.letterSpacing != null ||
    style.lineHeight != null ||
    style.textAlign != null ||
    style.textTransform != null ||
    style.textDecorationLine != null ||
    family != null
  );
}

function injectWebCss() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const id = 'expense-tracker-app-font';
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = `
    html, body, #root {
      font-family: ${APP_FONT_FAMILY};
    }
    #root div, #root span, #root input, #root textarea, #root button, #root p {
      font-family: inherit;
    }
  `;
  document.head.appendChild(style);
}

function patchStyleSheetCreate() {
  if (patched) return;
  patched = true;
  const originalCreate = StyleSheet.create.bind(StyleSheet);
  StyleSheet.create = ((styles: StyleMap) => {
    const next: StyleMap = {};
    for (const key of Object.keys(styles)) {
      const value = styles[key];
      if (looksLikeTextStyle(value)) {
        next[key] = resolveAppTextStyle(value as Parameters<typeof resolveAppTextStyle>[0]) as Record<
          string,
          unknown
        >;
      } else {
        next[key] = value;
      }
    }
    return originalCreate(next as never);
  }) as typeof StyleSheet.create;
}

type WithDefaults = {
  defaultProps?: { style?: unknown };
};

function patchTextDefaults() {
  // Android: do not force `sans-serif` on every Text — that cancels fontWeight.
  // StyleSheet.create already maps weights via resolveAppTextStyle.
  if (Platform.OS === 'android') return;

  for (const Comp of [Text, TextInput] as WithDefaults[]) {
    const prev = Comp.defaultProps?.style;
    Comp.defaultProps = {
      ...Comp.defaultProps,
      style: prev
        ? [{ fontFamily: APP_FONT_FAMILY }, prev]
        : { fontFamily: APP_FONT_FAMILY },
    };
  }
}

/** Call once at app boot so every screen matches Home’s typeface. */
export function applyAppFont() {
  patchStyleSheetCreate();
  patchTextDefaults();
  injectWebCss();
}

// Also patch on import so early StyleSheet.create callers are covered
// when this module is pulled in from index.js before expo-router/entry.
applyAppFont();
