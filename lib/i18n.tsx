import AsyncStorage from '@react-native-async-storage/async-storage';
import { reloadAppAsync } from 'expo';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { I18nManager, Platform } from 'react-native';

import { en, hi, ur, type Dict } from '@/lib/i18nMessages';

/** Supported app languages. Strings fall back to English when missing. */
export type AppLanguage = {
  code: string;
  label: string;
  nativeLabel: string;
  rtl?: boolean;
};

export const APP_LANGUAGES: AppLanguage[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', rtl: true },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी' },
];

const LANG_KEY = 'expense_tracker_language_v1';
/** Guard against reload loops if native RTL still mismatches after one restart. */
const RTL_RELOAD_GUARD_KEY = 'expense_tracker_rtl_reload_guard_v1';

const TABLES: Record<string, Dict> = { en, ur, hi };

let currentCode = 'en';
const listeners = new Set<() => void>();

function notifyLanguage() {
  listeners.forEach((listener) => listener());
}

export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function interpolate(template: string, vars?: Record<string, string | number>) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    vars[key] != null ? String(vars[key]) : `{${key}}`
  );
}

export function t(
  key: string,
  fallback?: string,
  vars?: Record<string, string | number>
): string {
  const table = TABLES[currentCode] ?? en;
  const raw = table[key] ?? en[key] ?? fallback ?? key;
  return interpolate(raw, vars);
}

function languageByCode(code: string): AppLanguage {
  return APP_LANGUAGES.find((l) => l.code === code) ?? APP_LANGUAGES[0]!;
}

function applyWebDirection(wantRtl: boolean) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  document.documentElement.dir = wantRtl ? 'rtl' : 'ltr';
  document.documentElement.lang = currentCode;
}

/**
 * Native RTL only takes effect after a full JS reload. Without that restart,
 * switching Urdu → English leaves the whole UI mirrored until reinstall.
 * Returns true when a reload was started (caller should stop further work).
 */
async function syncLayoutDirection(wantRtl: boolean, opts?: { allowReload?: boolean }): Promise<boolean> {
  applyWebDirection(wantRtl);
  if (Platform.OS === 'web') return false;

  try {
    I18nManager.allowRTL(wantRtl);
    I18nManager.forceRTL(wantRtl);
  } catch {
    // ignore
  }

  if (I18nManager.isRTL === wantRtl) {
    await AsyncStorage.removeItem(RTL_RELOAD_GUARD_KEY).catch(() => undefined);
    return false;
  }

  if (opts?.allowReload === false) return false;

  const guard = await AsyncStorage.getItem(RTL_RELOAD_GUARD_KEY).catch(() => null);
  const stamp = wantRtl ? 'rtl' : 'ltr';
  if (guard === stamp) {
    // Already tried once this session preference — avoid infinite reload.
    return false;
  }
  await AsyncStorage.setItem(RTL_RELOAD_GUARD_KEY, stamp).catch(() => undefined);
  try {
    await reloadAppAsync('layout-direction');
  } catch {
    return false;
  }
  return true;
}

export async function loadSavedLanguage(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem(LANG_KEY);
    if (raw && APP_LANGUAGES.some((l) => l.code === raw)) {
      currentCode = raw;
      notifyLanguage();
      const lang = languageByCode(raw);
      // Heal stuck RTL/LTR from a previous language switch without reinstall.
      await syncLayoutDirection(Boolean(lang.rtl));
      return raw;
    }
    if (raw) {
      // Drop unsupported legacy codes (ar, zh, …).
      await AsyncStorage.setItem(LANG_KEY, 'en');
    }
  } catch {
    // ignore
  }
  await syncLayoutDirection(false);
  return currentCode;
}

export function getLanguageCode() {
  return currentCode;
}

export function languageWantsRtl(code: string = currentCode) {
  return Boolean(languageByCode(code).rtl);
}

export async function setLanguageCode(code: string) {
  const lang = languageByCode(code);
  currentCode = lang.code;
  await AsyncStorage.setItem(LANG_KEY, lang.code);
  // Clear prior guard so a deliberate language change can reload again.
  await AsyncStorage.removeItem(RTL_RELOAD_GUARD_KEY).catch(() => undefined);
  const reloading = await syncLayoutDirection(Boolean(lang.rtl));
  if (!reloading) notifyLanguage();
  return lang;
}

type LanguageContextValue = {
  code: string;
  ready: boolean;
  t: typeof t;
  setLanguage: (code: string) => Promise<AppLanguage>;
};

const LanguageContext = createContext<LanguageContextValue>({
  code: 'en',
  ready: false,
  t,
  setLanguage: setLanguageCode,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [code, setCode] = useState(currentCode);
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    void loadSavedLanguage().then((next) => {
      setCode(next);
      setReady(true);
    });
    return subscribeLanguage(() => {
      setCode(currentCode);
      setRevision((n) => n + 1);
    });
  }, []);

  const setLanguage = useCallback(async (next: string) => {
    const lang = await setLanguageCode(next);
    setCode(lang.code);
    setRevision((n) => n + 1);
    return lang;
  }, []);

  const translate = useCallback(
    (key: string, fallback?: string, vars?: Record<string, string | number>) => {
      void revision;
      return t(key, fallback, vars);
    },
    [revision]
  );

  const value = useMemo(
    () => ({ code, ready, t: translate, setLanguage }),
    [code, ready, translate, setLanguage]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}
