import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/** Browser-only: Expo web SSR has no `window`. */
function canUseDom() {
  return typeof window !== 'undefined';
}

const memoryStore = new Map<string, string>();

/** SecureStore only allows [A-Za-z0-9._-] in keys. */
function toSecureKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '_');
}

const SECURE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/**
 * Hardware-backed encrypted storage for small secrets (< 2 KB, e.g. salted PIN hashes).
 * Uses Android Keystore / iOS Keychain on native (excluded from cloud backups),
 * falling back cleanly on web.
 */
export const secretStorage = {
  getItem: async (key: string): Promise<string | null> => {
    if (Platform.OS === 'web') {
      return authStorage.getItem(key);
    }
    try {
      const val = await SecureStore.getItemAsync(toSecureKey(key), SECURE_OPTS);
      if (val != null) return val;
    } catch {
      // Fall through to memory/legacy check
    }
    return memoryStore.get(key) ?? null;
  },
  setItem: async (key: string, value: string): Promise<void> => {
    if (Platform.OS === 'web') {
      await authStorage.setItem(key, value);
      return;
    }
    try {
      await SecureStore.setItemAsync(toSecureKey(key), value, SECURE_OPTS);
      memoryStore.delete(key);
    } catch {
      memoryStore.set(key, value);
      await AsyncStorage.setItem(key, value).catch(() => undefined);
    }
  },
  removeItem: async (key: string): Promise<void> => {
    memoryStore.delete(key);
    if (Platform.OS === 'web') {
      await authStorage.removeItem(key);
      return;
    }
    try {
      await SecureStore.deleteItemAsync(toSecureKey(key), SECURE_OPTS);
    } catch {
      // ignore if missing
    }
    await AsyncStorage.removeItem(key).catch(() => undefined);
  },
};

/**
 * Auth session storage (handles Supabase JWT payloads that can exceed SecureStore's 2 KB limit).
 */
export const authStorage = {
  getItem: async (key: string) => {
    if (Platform.OS === 'web') {
      if (!canUseDom()) return memoryStore.get(key) ?? null;
      try {
        return localStorage.getItem(key);
      } catch {
        try {
          return await AsyncStorage.getItem(key);
        } catch {
          return memoryStore.get(key) ?? null;
        }
      }
    }
    try {
      return await AsyncStorage.getItem(key);
    } catch {
      return memoryStore.get(key) ?? null;
    }
  },
  setItem: async (key: string, value: string) => {
    memoryStore.delete(key);
    if (Platform.OS === 'web') {
      if (!canUseDom()) {
        memoryStore.set(key, value);
        return;
      }
      try {
        localStorage.setItem(key, value);
        return;
      } catch {
        try {
          await AsyncStorage.setItem(key, value);
          return;
        } catch {
          memoryStore.set(key, value);
          return;
        }
      }
    }
    try {
      await AsyncStorage.setItem(key, value);
    } catch {
      memoryStore.set(key, value);
    }
  },
  removeItem: async (key: string) => {
    memoryStore.delete(key);
    if (Platform.OS === 'web') {
      if (!canUseDom()) return;
      try {
        localStorage.removeItem(key);
        return;
      } catch {
        await AsyncStorage.removeItem(key).catch(() => undefined);
        return;
      }
    }
    await AsyncStorage.removeItem(key).catch(() => undefined);
  },
};

/** @deprecated Prefer authStorage — kept for any remaining imports. */
export const largeSecureStore = authStorage;
