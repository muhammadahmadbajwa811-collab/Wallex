import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { GUEST_USER_ID, isGuest, isGuestUserId, subscribeGuestMode } from '@/lib/guest';
import { getSessionCacheUser } from '@/lib/sessionCache';

/** Where money lives. The phone always keeps a working copy so the app works offline. */
export type StorageMode = 'local' | 'cloud' | 'both';

const KEY = (userId: string) => `wallex_storage_mode:${userId}`;

const listeners = new Set<() => void>();
const memory = new Map<string, StorageMode>();

export const STORAGE_MODE_OPTIONS: {
  key: StorageMode;
  title: string;
  subtitle: string;
  recommended?: boolean;
}[] = [
  {
    key: 'local',
    title: 'This phone',
    subtitle:
      'Keep everything on this device (nothing uploaded to our servers). If Google Backup is on, Android can restore your data after reinstall.',
  },
  {
    key: 'cloud',
    title: 'Cloud',
    subtitle: 'Your account is the backup. This phone still keeps a copy so you can work offline.',
  },
  {
    key: 'both',
    title: 'This phone + cloud',
    subtitle: 'Save here instantly, then back up when you are online. Best for everyday use.',
    recommended: true,
  },
];

function notify() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  });
}

export function clearStorageModeMemory(userId?: string) {
  if (userId) memory.delete(userId);
  else memory.clear();
  notify();
}

export function subscribeStorageMode(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function cloudSyncEnabled(mode: StorageMode) {
  return mode === 'cloud' || mode === 'both';
}

export function preferCloudCanonical(mode: StorageMode) {
  return mode === 'cloud';
}

function ownerId(): string | null {
  if (isGuest()) return GUEST_USER_ID;
  return getSessionCacheUser();
}

export async function getStorageMode(explicitUserId?: string): Promise<StorageMode> {
  // When an explicit account userId is provided, do not let global guest flag override it.
  if (explicitUserId) {
    if (isGuestUserId(explicitUserId)) return 'local';
    const cached = memory.get(explicitUserId);
    if (cached) return cached;
    try {
      const raw = await AsyncStorage.getItem(KEY(explicitUserId));
      const mode: StorageMode = raw === 'local' || raw === 'cloud' || raw === 'both' ? raw : 'both';
      memory.set(explicitUserId, mode);
      return mode;
    } catch {
      return 'both';
    }
  }
  const id = ownerId();
  if (!id || isGuestUserId(id) || isGuest()) return 'local';
  const cached = memory.get(id);
  if (cached) return cached;
  try {
    const raw = await AsyncStorage.getItem(KEY(id));
    const mode: StorageMode = raw === 'local' || raw === 'cloud' || raw === 'both' ? raw : 'both';
    memory.set(id, mode);
    return mode;
  } catch {
    return 'both';
  }
}

export async function setStorageMode(mode: StorageMode, explicitUserId?: string): Promise<StorageMode> {
  const id = explicitUserId ?? ownerId();
  if (!id || isGuestUserId(id) || (!explicitUserId && isGuest())) return 'local';
  memory.set(id, mode);
  await AsyncStorage.setItem(KEY(id), mode);
  notify();
  return mode;
}

export function useStorageMode() {
  const [mode, setModeState] = useState<StorageMode>('both');
  const [ready, setReady] = useState(false);
  const [guestLocked, setGuestLocked] = useState(() => isGuest());

  const refresh = useCallback(async () => {
    const g = isGuest();
    setGuestLocked(g);
    const next = await getStorageMode();
    setModeState(next);
    setReady(true);
  }, []);

  useEffect(() => {
    void refresh();
    const unsubMode = subscribeStorageMode(() => {
      void refresh();
    });
    const unsubGuest = subscribeGuestMode(() => {
      void refresh();
    });
    return () => {
      unsubMode();
      unsubGuest();
    };
  }, [refresh]);

  const setMode = useCallback(async (next: StorageMode) => {
    const saved = await setStorageMode(next);
    setModeState(saved);
    return saved;
  }, []);

  return { mode, ready, setMode, isGuestLocked: guestLocked };
}
