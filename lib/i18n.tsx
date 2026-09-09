import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { I18nManager } from 'react-native';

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

export async function loadSavedLanguage(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem(LANG_KEY);
    if (raw && APP_LANGUAGES.some((l) => l.code === raw)) {
      currentCode = raw;
      notifyLanguage();
      return raw;
    }
    if (raw) {
      // Drop unsupported legacy codes (ar, zh, …).
      await AsyncStorage.setItem(LANG_KEY, 'en');
    }
  } catch {
    // ignore
  }
  return currentCode;
}

export function getLanguageCode() {
  return currentCode;
}

export async function setLanguageCode(code: string) {
  const lang = APP_LANGUAGES.find((l) => l.code === code) ?? APP_LANGUAGES[0]!;
  currentCode = lang.code;
  await AsyncStorage.setItem(LANG_KEY, lang.code);
  if (I18nManager.isRTL !== Boolean(lang.rtl)) {
    try {
      I18nManager.allowRTL(Boolean(lang.rtl));
      I18nManager.forceRTL(Boolean(lang.rtl));
    } catch {
      // ignore
    }
  }
  notifyLanguage();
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
