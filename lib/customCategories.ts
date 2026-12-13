import AsyncStorage from '@react-native-async-storage/async-storage';

import { CATEGORIES, isReservedSystemCategory } from '@/constants/Categories';
import { GUEST_USER_ID, isGuest, isGuestUserId } from '@/lib/guest';
import { newUuid } from '@/lib/ids';
import { getSessionCacheUser } from '@/lib/sessionCache';
import { cloudSyncEnabled, getStorageMode } from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';

export type CategoryScope = 'expense' | 'income' | 'both';

export type CustomCategory = {
  id: string;
  name: string;
  scope: CategoryScope;
  color: string;
};

const STORAGE_KEY = 'wallex_custom_categories';
const listeners = new Set<() => void>();

const CUSTOM_COLORS = [
  '#7C3AED',
  '#EA580C',
  '#0891B2',
  '#BE185D',
  '#4F46E5',
  '#CA8A04',
  '#0F766E',
  '#9333EA',
];

function notify() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeCustomCategories(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function colorForCustomCategory(name: string, index = 0): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash + name.charCodeAt(i) * (i + 1)) % 997;
  }
  return CUSTOM_COLORS[(hash + index) % CUSTOM_COLORS.length];
}

function normalize(list: unknown, fallbackIndex = 0): CustomCategory[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((c) => c && typeof c === 'object' && typeof (c as CustomCategory).name === 'string')
    .map((c, index) => {
      const row = c as CustomCategory;
      return {
        id: String(row.id || `${row.name}-${index + fallbackIndex}`),
        name: row.name.trim(),
        scope:
          row.scope === 'expense' || row.scope === 'income' || row.scope === 'both'
            ? row.scope
            : 'both',
        color: row.color || colorForCustomCategory(row.name, index),
      };
    })
    .filter((c) => c.name && !isReservedSystemCategory(c.name));
}

function scopedKey(userId: string) {
  return `${STORAGE_KEY}:${userId}`;
}

async function resolveOwnerId(): Promise<string> {
  if (isGuest()) return GUEST_USER_ID;
  const cached = getSessionCacheUser();
  if (cached && !isGuestUserId(cached)) return cached;
  try {
    const { data } = await supabase.auth.getSession();
    const id = data.session?.user?.id;
    if (id && !isGuestUserId(id)) return id;
  } catch {
    // fall through
  }
  return GUEST_USER_ID;
}

/** Disk-only customs — never hits Supabase. Safe for notification capture. */
export async function listCustomCategoriesLocal(): Promise<CustomCategory[]> {
  return readLocal();
}

async function readLocal(): Promise<CustomCategory[]> {
  try {
    const owner = await resolveOwnerId();
    const key = scopedKey(owner);
    let raw = await AsyncStorage.getItem(key);
    if (!raw && !isGuestUserId(owner)) {
      raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        await AsyncStorage.setItem(key, raw);
        // Remove legacy unscoped key after 1-time migration so other users on this device never inherit it.
        await AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
      }
    }
    if (!raw) return [];
    return normalize(JSON.parse(raw));
  } catch {
    return [];
  }
}

async function persist(list: CustomCategory[]) {
  const owner = await resolveOwnerId();
  await AsyncStorage.setItem(scopedKey(owner), JSON.stringify(list));
  notify();
  try {
    const { invalidateCaptureCaches } = await import('@/lib/transactionCapture/prefs');
    invalidateCaptureCaches();
  } catch {
    // optional
  }
  if (isGuest() || isGuestUserId(owner)) return;
  const mode = await getStorageMode(owner).catch(() => 'local' as const);
  if (!cloudSyncEnabled(mode)) return;
  try {
    await supabase
      .from('profiles')
      .update({ custom_categories: list, updated_at: new Date().toISOString() })
      .eq('user_id', owner);
  } catch {
    // Keep local copy offline or when custom_categories column isn't present.
  }
}

export async function listCustomCategories(): Promise<CustomCategory[]> {
  const local = await readLocal();
  if (isGuest()) return local;
  const owner = await resolveOwnerId();
  if (isGuestUserId(owner)) return local;
  const mode = await getStorageMode(owner).catch(() => 'local' as const);
  if (!cloudSyncEnabled(mode)) return local;

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('custom_categories')
      .eq('user_id', owner)
      .maybeSingle();
    if (error || !data) return local;

    const cloud = normalize(data.custom_categories);
    if (cloud.length) {
      const same = JSON.stringify(cloud) === JSON.stringify(local);
      if (!same) await AsyncStorage.setItem(scopedKey(owner), JSON.stringify(cloud));
      return cloud;
    }
    if (local.length) {
      await supabase
        .from('profiles')
        .update({ custom_categories: local, updated_at: new Date().toISOString() })
        .eq('user_id', owner);
    }
  } catch {
    // Offline — keep local copy cleanly.
  }
  return local;
}

export async function addCustomCategory(input: {
  name: string;
  scope?: CategoryScope;
}): Promise<CustomCategory> {
  const name = input.name.trim();
  if (!name) throw new Error('Enter a category name.');
  if (name.length > 32) throw new Error('Keep category names under 32 characters.');
  if (isReservedSystemCategory(name)) {
    throw new Error('That category name is reserved by Wallex.');
  }
  if (CATEGORIES.some((c) => c.toLowerCase() === name.toLowerCase())) {
    throw new Error('That built-in category already exists.');
  }

  const existing = await listCustomCategories();
  if (existing.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('That category already exists.');
  }

  const row: CustomCategory = {
    id: newUuid(),
    name,
    scope: input.scope ?? 'both',
    color: colorForCustomCategory(name, existing.length),
  };
  await persist([row, ...existing]);
  return row;
}

export async function removeCustomCategory(id: string): Promise<void> {
  const existing = await listCustomCategories();
  const row = existing.find((c) => c.id === id);
  await persist(existing.filter((c) => c.id !== id));
  if (row) {
    const { clearCategoryKeywords } = await import('@/lib/transactionCapture/prefs');
    await clearCategoryKeywords(row.name).catch(() => {});
  }
}

export function customCategoryColorMap(list: CustomCategory[]): Record<string, string> {
  return Object.fromEntries(list.map((c) => [c.name, c.color]));
}
