/**
 * In-memory session cache so tabs can paint instantly, then refresh from storage/network.
 * Cleared on sign-out / user switch and guarded by generation so stale fetches never leak across identities.
 */

const store = new Map<string, unknown>();
let ownerId: string | null = null;
let generation = 0;

export function setSessionCacheUser(userId: string | null) {
  if (ownerId !== userId) {
    store.clear();
    ownerId = userId;
    generation += 1;
  }
}

export function getSessionCacheUser() {
  return ownerId;
}

export function getSessionCacheGeneration() {
  return generation;
}

export function clearSessionCache() {
  store.clear();
  ownerId = null;
  generation += 1;
}

export function cacheGet<T>(key: string): T | undefined {
  if (!store.has(key)) return undefined;
  return store.get(key) as T;
}

export function cacheSet<T>(key: string, value: T, expectedOwner?: string | null): T {
  if (expectedOwner !== undefined && expectedOwner !== ownerId) {
    return value;
  }
  store.set(key, value);
  return value;
}

export function cacheInvalidate(...prefixes: string[]) {
  if (prefixes.length === 0) {
    store.clear();
    return;
  }
  for (const key of [...store.keys()]) {
    if (prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}:`))) {
      store.delete(key);
    }
  }
}

export function cacheFindByPrefix(prefix: string): [string, unknown][] {
  return [...store.entries()].filter(
    ([key]) => key === prefix || key.startsWith(`${prefix}:`)
  );
}
