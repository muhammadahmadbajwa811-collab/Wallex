import { Platform, StyleSheet } from 'react-native';

import { APP_FONT_FAMILY, resolveAppTextStyle } from '@/constants/Typography';

type StyleMap = Record<string, Record<string, unknown>>;

let patched = false;

const RESOLVED_ANDROID_FAMILIES = new Set([
  'sans-serif-light',
  'sans-serif-medium',
  'sans-serif-black',
  'sans-serif-thin',
  'sans-serif-condensed',
]);

function looksLikeTextStyle(style: Record<string, unknown>) {
  if (!style || typeof style !== 'object') return false;
  const family = style.fontFamily;
  // Already resolved to a concrete Android Roboto weight face — never overwrite back to regular.
  if (typeof family === 'string' && RESOLVED_ANDROID_FAMILIES.has(family)) {
    return false;
  }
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
  const id = 'wallex-app-font';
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
        next[key] = resolveAppTextStyle(
          value as Parameters<typeof resolveAppTextStyle>[0]
        ) as Record<string, unknown>;
      } else {
        next[key] = value;
      }
    }
    return originalCreate(next as never);
  }) as typeof StyleSheet.create;
}

/** Call once at app boot so every screen matches Home’s typeface cleanly. */
export function applyAppFont() {
  patchStyleSheetCreate();
  injectWebCss();
}

applyAppFont();
