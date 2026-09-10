import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { GUEST_USER_ID, isGuest, isGuestUserId } from '@/lib/guest';
import { getSessionCacheUser } from '@/lib/sessionCache';

/** Where money lives. The phone always keeps a working copy so the app works offline. */
export type StorageMode = 'local' | 'cloud' | 'both';

const KEY = (userId: string) => `expense_tracker_storage_mode:${userId}`;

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
  listeners.forEach((listener) => listener());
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

export async function getStorageMode(userId?: string): Promise<StorageMode> {
  const id = userId ?? ownerId();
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

export async function setStorageMode(mode: StorageMode, userId?: string): Promise<StorageMode> {
  const id = userId ?? ownerId();
  if (!id || isGuestUserId(id) || isGuest()) return 'local';
  memory.set(id, mode);
  await AsyncStorage.setItem(KEY(id), mode);
  notify();
  return mode;
}

export function useStorageMode() {
  const [mode, setModeState] = useState<StorageMode>('both');
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    const next = await getStorageMode();
    setModeState(next);
    setReady(true);
  }, []);

  useEffect(() => {
    void refresh();
    return subscribeStorageMode(() => {
      void refresh();
    });
  }, [refresh]);

  const setMode = useCallback(async (next: StorageMode) => {
    const saved = await setStorageMode(next);
    setModeState(saved);
    return saved;
  }, []);

  return { mode, ready, setMode, isGuestLocked: isGuest() };
}
