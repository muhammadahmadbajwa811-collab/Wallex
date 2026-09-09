import { AppState, Platform } from 'react-native';

import { isSupabaseConfigured } from '@/lib/supabase';

const listeners = new Set<(online: boolean) => void>();

let lastOnline: boolean | null = null;
let probing = false;

function notify(online: boolean) {
  if (lastOnline === online) return;
  lastOnline = online;
  listeners.forEach((listener) => listener(online));
}

export function subscribeConnectivity(listener: (online: boolean) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLastOnline(): boolean | null {
  return lastOnline;
}

function browserOffline() {
  return Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Cheap reachability check. Never throws. */
export async function probeOnline(): Promise<boolean> {
  if (browserOffline()) {
    notify(false);
    return false;
  }
  if (!isSupabaseConfigured) {
    notify(false);
    return false;
  }
  if (probing) return lastOnline !== false;
  probing = true;
  try {
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
    if (!url) {
      notify(false);
      return false;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timer);
    const online = res.ok || (res.status >= 200 && res.status < 500);
    notify(online);
    return online;
  } catch {
    notify(false);
    return false;
  } finally {
    probing = false;
  }
}

let started = false;

export function startConnectivityWatcher() {
  if (started) return;
  started = true;
  void probeOnline();
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void probeOnline();
  });
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      notify(true);
      void probeOnline();
    });
    window.addEventListener('offline', () => notify(false));
  }
}
