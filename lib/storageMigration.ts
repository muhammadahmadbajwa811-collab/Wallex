import AsyncStorage from '@react-native-async-storage/async-storage';

const MIGRATED_FLAG = 'wallex_storage_migrated_v1';
const LEGACY_PREFIX = 'expense' + '_tracker_';
const NEW_PREFIX = 'wallex_';

let migrationPromise: Promise<void> | null = null;

/**
 * One-time idempotent migration that preserves existing local ledgers, PINs,
 * theme/currency/language prefs, and outbox queues when upgrading from the old
 * storage key prefix to `wallex_*`. Migrates one key at a time to keep SQLite
 * peak footprint minimal on Android.
 */
export function ensureStorageMigrated(): Promise<void> {
  if (migrationPromise) return migrationPromise;
  migrationPromise = (async () => {
    try {
      const already = await AsyncStorage.getItem(MIGRATED_FLAG);
      if (already === '1') return;

      const allKeys = await AsyncStorage.getAllKeys();
      const existingSet = new Set(allKeys);
      const legacyKeys = allKeys.filter((k) => k.startsWith(LEGACY_PREFIX));

      for (const oldKey of legacyKeys) {
        try {
          const value = await AsyncStorage.getItem(oldKey);
          const nextKey = `${NEW_PREFIX}${oldKey.slice(LEGACY_PREFIX.length)}`;
          if (value != null && !existingSet.has(nextKey)) {
            await AsyncStorage.setItem(nextKey, value);
          }
          await AsyncStorage.removeItem(oldKey);
        } catch {
          // Continue migrating remaining keys even if one fails.
        }
      }

      await AsyncStorage.setItem(MIGRATED_FLAG, '1');
    } catch {
      migrationPromise = null;
    }
  })();
  return migrationPromise;
}
