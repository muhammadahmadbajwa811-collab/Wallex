import { AppState, Platform } from 'react-native';

import { isSupabaseConfigured, supabaseUrl } from '@/lib/supabase';

const listeners = new Set<(online: boolean) => void>();

let lastOnline: boolean | null = null;
let probing = false;
let probeQueued = false;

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

function browserLooksOnline() {
  return Platform.OS !== 'web' || typeof navigator === 'undefined' || navigator.onLine !== false;
}

/**
 * Reachability without hitting authenticated Supabase REST routes.
 * GET/HEAD /rest/v1/ returns 401 in DevTools even with a valid anon key on some
 * projects — that flooded the console and looked like sync was broken.
 */
async function pingHost(base: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    // no-cors → opaque response when the host is reachable; no 401 console spam.
    await fetch(`${base}/`, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    return true;
  } finally {
    clearTimeout(timer);
  }
}

/** Cheap reachability check. Never throws. Never logs auth failures. */
export async function probeOnline(): Promise<boolean> {
  if (browserOffline()) {
    notify(false);
    return false;
  }
  if (!isSupabaseConfigured) {
    // Still allow the app to treat the device as online for local work.
    const online = browserLooksOnline();
    notify(online);
    return online;
  }
  if (probing) {
    probeQueued = true;
    return lastOnline !== false && browserLooksOnline();
  }
  probing = true;
  try {
    // Web: navigator.onLine is enough for “can we try sync?” — avoid cross-origin 401 noise.
    if (Platform.OS === 'web') {
      const online = browserLooksOnline();
      notify(online);
      return online;
    }

    const base = (supabaseUrl || process.env.EXPO_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
    if (!base) {
      notify(browserLooksOnline());
      return browserLooksOnline();
    }

    const reachable = await pingHost(base);
    notify(reachable);
    return reachable;
  } catch {
    if (browserLooksOnline()) {
      if (lastOnline === null) notify(true);
      return true;
    }
    notify(false);
    return false;
  } finally {
    probing = false;
    if (probeQueued) {
      probeQueued = false;
      void probeOnline();
    }
  }
}

/**
 * Prefer a live probe when forced or when we previously thought we were offline.
 * (`false ?? probe()` never probes — that was stranding the home Sync banner.)
 */
export async function ensureOnline(opts?: { force?: boolean }): Promise<boolean> {
  if (browserOffline()) {
    notify(false);
    return false;
  }
  if (!opts?.force && lastOnline === true) return true;
  return probeOnline();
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
