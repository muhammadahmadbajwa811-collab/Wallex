import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useColorScheme as useSystemScheme } from 'react-native';

import Colors, { type AppColors, type ThemeMode } from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import { isGuestUserId } from '@/lib/guest';
import { supabase } from '@/lib/supabase';

const THEME_KEY = 'expense_tracker_theme_mode';

type ThemeContextValue = {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  colors: AppColors;
  setMode: (mode: ThemeMode) => Promise<void>;
};

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function ThemeModeProvider({ children }: { children: React.ReactNode }) {
  const system = useSystemScheme();
  const { user } = useAuth();
  const [mode, setModeState] = useState<ThemeMode>('light');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const key = user?.id ? `${THEME_KEY}:${user.id}` : THEME_KEY;
    AsyncStorage.getItem(key)
      .then(async (value) => {
        if (value === 'light' || value === 'dark' || value === 'system') {
          setModeState(value);
          return;
        }
        if (user?.id && !isGuestUserId(user.id)) {
          const legacy = await AsyncStorage.getItem(THEME_KEY);
          if (legacy === 'light' || legacy === 'dark' || legacy === 'system') {
            setModeState(legacy);
            await AsyncStorage.setItem(key, legacy);
            return;
          }
        }
        setModeState('light');
      })
      .finally(() => setHydrated(true));
  }, [user?.id]);

  useEffect(() => {
    if (!user || !hydrated || isGuestUserId(user.id)) return;
    void (async () => {
      try {
        const { data } = await supabase
          .from('profiles')
          .select('theme')
          .eq('user_id', user.id)
          .maybeSingle();
        if (data?.theme === 'light' || data?.theme === 'dark' || data?.theme === 'system') {
          setModeState(data.theme);
          await AsyncStorage.setItem(`${THEME_KEY}:${user.id}`, data.theme);
        }
      } catch {
        // Keep the theme saved on this phone.
      }
    })();
  }, [user, hydrated]);

  const setMode = useCallback(
    async (next: ThemeMode) => {
      setModeState(next);
      await AsyncStorage.setItem(user?.id ? `${THEME_KEY}:${user.id}` : THEME_KEY, next);
      if (user && !isGuestUserId(user.id)) {
        try {
          await supabase.from('profiles').upsert({
            user_id: user.id,
            theme: next,
            updated_at: new Date().toISOString(),
          });
        } catch {
          // Theme is already saved on this phone.
        }
      }
    },
    [user]
  );

  const resolved: 'light' | 'dark' =
    mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;

  const value = useMemo(
    () => ({
      mode,
      resolved,
      colors: Colors[resolved],
      setMode,
    }),
    [mode, resolved, setMode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeModeProvider');
  return ctx;
}

/** Bridge for older components that used useColorScheme + Colors */
export function useAppColors() {
  return useTheme().colors;
}
