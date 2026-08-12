import AsyncStorage from '@react-native-async-storage/async-storage';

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

export async function listCustomCategories(): Promise<CustomCategory[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CustomCategory[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c) => c && typeof c.name === 'string' && c.name.trim())
      .map((c, index) => ({
        id: String(c.id || `${c.name}-${index}`),
        name: c.name.trim(),
        scope: c.scope === 'expense' || c.scope === 'income' || c.scope === 'both' ? c.scope : 'both',
        color: c.color || colorForCustomCategory(c.name, index),
      }));
  } catch {
    return [];
  }
}

async function persist(list: CustomCategory[]) {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  notify();
}

export async function addCustomCategory(input: {
  name: string;
  scope?: CategoryScope;
}): Promise<CustomCategory> {
  const name = input.name.trim();
  if (!name) throw new Error('Enter a category name.');
  if (name.length > 32) throw new Error('Keep category names under 32 characters.');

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
  await persist(existing.filter((c) => c.id !== id));
}

export function customCategoryColorMap(list: CustomCategory[]): Record<string, string> {
  return Object.fromEntries(list.map((c) => [c.name, c.color]));
}
