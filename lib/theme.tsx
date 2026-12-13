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
import { hasPendingOutbox } from '@/lib/offline';
import { cloudSyncEnabled, getStorageMode } from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';

const THEME_KEY = 'wallex_theme_mode';

type ThemeContextValue = {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  colors: AppColors;
  setMode: (mode: ThemeMode) => Promise<void>;
};

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function ThemeModeProvider({ children }: { children: React.ReactNode }) {
  const system = useSystemScheme();
  const { user } = useAuth();
  const [mode, setModeState] = useState<ThemeMode>('light');

  useEffect(() => {
    let alive = true;
    const id = user?.id ?? null;
    const key = id ? `${THEME_KEY}:${id}` : THEME_KEY;

    void (async () => {
      try {
        const value = await AsyncStorage.getItem(key);
        if (!alive) return;
        if (isThemeMode(value)) {
          setModeState(value);
        } else if (id && !isGuestUserId(id)) {
          const legacy = await AsyncStorage.getItem(THEME_KEY);
          if (!alive) return;
          if (isThemeMode(legacy)) {
            setModeState(legacy);
            await AsyncStorage.setItem(key, legacy);
          } else {
            setModeState('light');
          }
        } else {
          setModeState('light');
        }

        if (!id || isGuestUserId(id)) return;
        const storageMode = await getStorageMode(id);
        if (!alive || !cloudSyncEnabled(storageMode)) return;
        if (await hasPendingOutbox(id, 'profiles')) return;
        if (!alive) return;

        const { data } = await supabase
          .from('profiles')
          .select('theme')
          .eq('user_id', id)
          .maybeSingle();
        if (!alive) return;
        if (isThemeMode(data?.theme)) {
          setModeState(data.theme);
          await AsyncStorage.setItem(key, data.theme);
        }
      } catch {
        // Keep the theme saved on this phone.
      }
    })();

    return () => {
      alive = false;
    };
  }, [user?.id]);

  const setMode = useCallback(
    async (next: ThemeMode) => {
      const id = user?.id ?? null;
      setModeState(next);
      await AsyncStorage.setItem(id ? `${THEME_KEY}:${id}` : THEME_KEY, next);
      if (id && !isGuestUserId(id)) {
        try {
          const storageMode = await getStorageMode(id);
          if (!cloudSyncEnabled(storageMode)) return;
          await supabase.from('profiles').upsert({
            user_id: id,
            theme: next,
            updated_at: new Date().toISOString(),
          });
        } catch {
          // Theme is already saved on this phone.
        }
      }
    },
    [user?.id]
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
