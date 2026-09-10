import AsyncStorage from '@react-native-async-storage/async-storage';

import { CATEGORIES } from '@/constants/Categories';
import { GUEST_USER_ID, isGuest, isGuestUserId } from '@/lib/guest';
import { getSessionCacheUser } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';

export type CategoryScope = 'expense' | 'income' | 'both';

export type CustomCategory = {
  id: string;
  name: string;
  scope: CategoryScope;
  color: string;
};

const STORAGE_KEY = 'expense_tracker_custom_categories';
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
  listeners.forEach((listener) => listener());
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
        scope: row.scope === 'expense' || row.scope === 'income' || row.scope === 'both' ? row.scope : 'both',
        color: row.color || colorForCustomCategory(row.name, index),
      };
    })
    .filter((c) => c.name);
}

function scopedKey(userId: string) {
  return `${STORAGE_KEY}:${userId}`;
}

async function localKey(): Promise<string> {
  if (isGuest()) return scopedKey(GUEST_USER_ID);
  // Prefer session cache — avoid supabase.auth.getUser() on the capture hot path.
  const cached = getSessionCacheUser();
  if (cached && !isGuestUserId(cached)) return scopedKey(cached);
  try {
    const { data } = await supabase.auth.getUser();
    const id = data.user?.id;
    if (id && !isGuestUserId(id)) return scopedKey(id);
  } catch {
    // fall through
  }
  return scopedKey(GUEST_USER_ID);
}

/** Disk-only customs — never hits Supabase. Safe for notification capture. */
export async function listCustomCategoriesLocal(): Promise<CustomCategory[]> {
  return readLocal();
}

async function readLocal(): Promise<CustomCategory[]> {
  try {
    const key = await localKey();
    let raw = await AsyncStorage.getItem(key);
    if (!raw && key !== STORAGE_KEY && !isGuest()) {
      raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) await AsyncStorage.setItem(key, raw);
    }
    if (!raw) return [];
    return normalize(JSON.parse(raw));
  } catch {
    return [];
  }
}

async function persist(list: CustomCategory[]) {
  const key = await localKey();
  await AsyncStorage.setItem(key, JSON.stringify(list));
  notify();
  try {
    const { invalidateCaptureCaches } = await import('@/lib/transactionCapture/prefs');
    invalidateCaptureCaches();
  } catch {
    // optional
  }
  if (isGuest()) return;
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id;
  if (!userId || isGuestUserId(userId)) return;
  const { error } = await supabase
    .from('profiles')
    .update({ custom_categories: list, updated_at: new Date().toISOString() })
    .eq('user_id', userId);
  if (error && !/custom_categories/i.test(error.message)) {
    // Column missing until schema_v22; keep local copy.
  }
}

export async function listCustomCategories(): Promise<CustomCategory[]> {
  const local = await readLocal();
  if (isGuest()) return local;
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId || isGuestUserId(userId)) return local;

  const { data, error } = await supabase
    .from('profiles')
    .select('custom_categories')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return local;

  const cloud = normalize(data.custom_categories);
  if (cloud.length) {
    const same = JSON.stringify(cloud) === JSON.stringify(local);
    if (!same) await AsyncStorage.setItem(scopedKey(userId), JSON.stringify(cloud));
    return cloud;
  }
  if (local.length) {
    await supabase
      .from('profiles')
      .update({ custom_categories: local, updated_at: new Date().toISOString() })
      .eq('user_id', userId);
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
  if (CATEGORIES.some((c) => c.toLowerCase() === name.toLowerCase())) {
    throw new Error('That built-in category already exists.');
  }

  const existing = await listCustomCategories();
  if (existing.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('That category already exists.');
  }

  const row: CustomCategory = {
    id: `${Date.now()}`,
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
