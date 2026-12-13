import { AppState, Platform } from 'react-native';

import { isSupabaseConfigured, supabaseUrl } from '@/lib/supabase';

const listeners = new Set<(online: boolean) => void>();

let lastOnline: boolean | null = null;
let inFlightProbe: Promise<boolean> | null = null;

function notify(online: boolean) {
  if (lastOnline === online) return;
  lastOnline = online;
  listeners.forEach((listener) => {
    try {
      listener(online);
    } catch {
      // ignore subscriber errors
    }
  });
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

function browserOnline() {
  return Platform.OS === 'web' && (typeof navigator === 'undefined' || navigator.onLine !== false);
}

/**
 * Reachability probe without hitting authenticated Supabase REST routes.
 */
async function pingHost(base: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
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

/** Cheap reachability check. Never throws. Accurately detects offline on Android/iOS. */
export async function probeOnline(): Promise<boolean> {
  if (browserOffline()) {
    notify(false);
    return false;
  }
  if (Platform.OS === 'web') {
    const online = browserOnline();
    notify(online);
    return online;
  }
  if (!isSupabaseConfigured) {
    notify(true);
    return true;
  }
  if (inFlightProbe) return inFlightProbe;

  inFlightProbe = (async () => {
    try {
      const base = (supabaseUrl || process.env.EXPO_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
      if (!base) {
        notify(false);
        return false;
      }
      const reachable = await pingHost(base);
      notify(reachable);
      return reachable;
    } catch {
      // On native, a failed/timed-out host fetch means we are genuinely offline/unreachable.
      notify(false);
      return false;
    } finally {
      inFlightProbe = null;
    }
  })();

  return inFlightProbe;
}

/**
 * Prefer a live probe when forced or when we previously thought we were offline.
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
