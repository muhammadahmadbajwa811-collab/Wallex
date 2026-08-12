import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

/** Browser-only: Expo web SSR has no `window`. */
function canUseDom() {
  return typeof window !== 'undefined';
}

const memoryStore = new Map<string, string>();

/**
 * Auth session storage.
 * AsyncStorage on native is the Supabase-recommended approach and survives app
 * restarts reliably. SecureStore size/lock issues previously caused logouts.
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
    if (Platform.OS === 'web') {
      if (!canUseDom()) {
        memoryStore.delete(key);
        return;
      }
      try {
        localStorage.removeItem(key);
        return;
      } catch {
        try {
          await AsyncStorage.removeItem(key);
          return;
        } catch {
          memoryStore.delete(key);
          return;
        }
      }
    }
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      memoryStore.delete(key);
    }
  },
};

/** @deprecated Prefer authStorage — kept for any remaining imports. */
export const largeSecureStore = authStorage;
