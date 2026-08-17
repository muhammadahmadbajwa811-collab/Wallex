/**
 * In-memory session cache so tabs can paint instantly, then refresh from the network.
 * Cleared on sign-out / user switch. Does not replace live fetches.
 */

const store = new Map<string, unknown>();
let ownerId: string | null = null;

export function setSessionCacheUser(userId: string | null) {
  if (ownerId !== userId) {
    store.clear();
    ownerId = userId;
  }
}

export function getSessionCacheUser() {
  return ownerId;
}

export function clearSessionCache() {
  store.clear();
  ownerId = null;
}

export function cacheGet<T>(key: string): T | undefined {
  if (!store.has(key)) return undefined;
  return store.get(key) as T;
}

export function cacheSet<T>(key: string, value: T): T {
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
