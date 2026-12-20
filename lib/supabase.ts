import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { authStorage } from '@/lib/secureStore';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export { supabaseUrl, supabaseAnonKey };

export const isSupabaseConfigured =
  Boolean(supabaseUrl) &&
  Boolean(supabaseAnonKey) &&
  !supabaseUrl.includes('YOUR_PROJECT_REF') &&
  !supabaseAnonKey.includes('YOUR_ANON');

/** Exact default GoTrue storage key (`sb-<projectRef>-auth-token`) so existing sessions persist seamlessly. */
export function getSupabaseSessionStorageKey(): string {
  try {
    const host = new URL(supabaseUrl || 'https://placeholder.supabase.co').hostname;
    const projectRef = host.split('.')[0] || 'placeholder';
    return `sb-${projectRef}-auth-token`;
  } catch {
    return 'sb-placeholder-auth-token';
  }
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key',
  {
    auth: {
      storage: authStorage,
      storageKey: getSupabaseSessionStorageKey(),
      autoRefreshToken: true,
      persistSession: true,
      // Web OAuth returns tokens in the URL; native uses openAuthSessionAsync.
      detectSessionInUrl: Platform.OS === 'web',
    },
  }
);

// Official Supabase + React Native lifecycle hook:
// Pause auto-refresh while backgrounded (prevents Doze socket errors & refresh-token races),
// and resume cleanly whenever the app returns to the foreground.
if (Platform.OS !== 'web' && isSupabaseConfigured) {
  if (AppState.currentState === 'active') {
    supabase.auth.startAutoRefresh();
  }
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}
