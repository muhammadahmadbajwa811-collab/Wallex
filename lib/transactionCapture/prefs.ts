import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  ALWAYS_BLOCKED_KEYWORDS,
  DEFAULT_ATM_KEYWORDS,
  DEFAULT_CATEGORY_KEYWORDS,
  DEFAULT_TRANSFER_KEYWORDS,
  type KeywordCategory,
  normalizeKeyword,
  uniqueKeywords,
} from '@/constants/notificationKeywords';
import { GUEST_USER_ID, isGuest, isGuestUserId } from '@/lib/guest';
import { getSessionCacheUser } from '@/lib/sessionCache';

const PREFS_BASE = 'tx_capture_prefs_v1';
const KEYWORDS_BASE = 'tx_capture_keywords_v1';
const BLOCKED_BASE = 'tx_capture_blocked_user_v1';

export type CaptureMode = 'review' | 'auto';

export type CapturePrefs = {
  /** Master switch — user must also grant notification access on Android. */
  enabled: boolean;
  /** review = balance check queue; auto = save when parse confidence is high */
  mode: CaptureMode;
  /** Capture bank ids the user linked (see CAPTURE_BANKS). Empty = all known packs. */
  linkedBankIds: string[];
};

export type KeywordOverrides = {
  /** Built-in and custom category → keyword lists. */
  category: Record<string, string[]>;
  transfer: string[];
  atm: string[];
};

const DEFAULT_PREFS: CapturePrefs = {
  enabled: false,
  mode: 'review',
  linkedBankIds: [],
};

function ownerId(): string | null {
  if (isGuest()) return GUEST_USER_ID;
  const id = getSessionCacheUser();
  if (!id || isGuestUserId(id)) return null;
  return id;
}

function scoped(base: string): string | null {
  const id = ownerId();
  return id ? `${base}:${id}` : null;
}

async function readScopedOrLegacy(base: string): Promise<string | null> {
  const key = scoped(base);
  if (!key) return null;
  const raw = await AsyncStorage.getItem(key);
  if (raw) return raw;
  // One-time claim of unscoped prefs for accounts only (never guest).
  if (isGuest()) return null;
  const legacy = await AsyncStorage.getItem(base);
  if (!legacy) return null;
  await AsyncStorage.setItem(key, legacy);
  await AsyncStorage.removeItem(base);
  return legacy;
}

export async function getCapturePrefs(): Promise<CapturePrefs> {
  try {
    const raw = await readScopedOrLegacy(PREFS_BASE);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<CapturePrefs>;
    return {
      enabled: Boolean(parsed.enabled),
      mode: parsed.mode === 'auto' ? 'auto' : 'review',
      linkedBankIds: Array.isArray(parsed.linkedBankIds)
        ? parsed.linkedBankIds.filter((x) => typeof x === 'string')
        : [],
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export async function setCapturePrefs(next: Partial<CapturePrefs>): Promise<CapturePrefs> {
  const key = scoped(PREFS_BASE);
  const cur = await getCapturePrefs();
  const merged: CapturePrefs = {
    enabled: next.enabled ?? cur.enabled,
    mode: next.mode ?? cur.mode,
    linkedBankIds: next.linkedBankIds ?? cur.linkedBankIds,
  };
  if (key) await AsyncStorage.setItem(key, JSON.stringify(merged));
  return merged;
}

export async function getKeywordOverrides(): Promise<KeywordOverrides> {
  try {
    const raw = await readScopedOrLegacy(KEYWORDS_BASE);
    if (!raw) return { category: {}, transfer: [], atm: [] };
    const parsed = JSON.parse(raw) as KeywordOverrides;
    return {
      category: parsed.category ?? {},
      transfer: Array.isArray(parsed.transfer) ? parsed.transfer : [],
      atm: Array.isArray(parsed.atm) ? parsed.atm : [],
    };
  } catch {
    return { category: {}, transfer: [], atm: [] };
  }
}

export async function setKeywordOverrides(next: KeywordOverrides): Promise<void> {
  const key = scoped(KEYWORDS_BASE);
  if (!key) return;
  await AsyncStorage.setItem(key, JSON.stringify(next));
}

export async function getEffectiveCategoryKeywords(): Promise<Record<string, string[]>> {
  const overrides = await getKeywordOverrides();
  const { listCustomCategories } = await import('@/lib/customCategories');
  const customs = await listCustomCategories().catch(() => []);

  const out: Record<string, string[]> = {};

  // Keywords that now belong to a real category should not linger in a saved Other override.
  const claimedByNamed = new Set<string>();
  for (const key of Object.keys(DEFAULT_CATEGORY_KEYWORDS) as KeywordCategory[]) {
    if (key === 'Other') continue;
    for (const k of DEFAULT_CATEGORY_KEYWORDS[key]) claimedByNamed.add(k);
  }

  for (const key of Object.keys(DEFAULT_CATEGORY_KEYWORDS) as KeywordCategory[]) {
    const override = overrides.category[key];
    if (key === 'Other' && override) {
      out[key] = uniqueKeywords(
        override.filter((k) => !claimedByNamed.has(normalizeKeyword(k)))
      );
    } else {
      out[key] = uniqueKeywords(override ?? DEFAULT_CATEGORY_KEYWORDS[key]);
    }
  }

  for (const custom of customs) {
    out[custom.name] = uniqueKeywords(overrides.category[custom.name] ?? []);
  }

  return out;
}

export async function getEffectiveTransferKeywords(): Promise<string[]> {
  const overrides = await getKeywordOverrides();
  return uniqueKeywords(
    overrides.transfer.length ? overrides.transfer : DEFAULT_TRANSFER_KEYWORDS
  );
}

export async function getEffectiveAtmKeywords(): Promise<string[]> {
  const overrides = await getKeywordOverrides();
  return uniqueKeywords(overrides.atm.length ? overrides.atm : DEFAULT_ATM_KEYWORDS);
}

export async function getUserBlockedKeywords(): Promise<string[]> {
  try {
    const raw = await readScopedOrLegacy(BLOCKED_BASE);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as string[];
    return uniqueKeywords(Array.isArray(parsed) ? parsed : []);
  } catch {
    return [];
  }
}

export async function setUserBlockedKeywords(list: string[]): Promise<string[]> {
  const key = scoped(BLOCKED_BASE);
  const next = uniqueKeywords(list);
  if (key) await AsyncStorage.setItem(key, JSON.stringify(next));
  return next;
}

export async function addUserBlockedKeyword(word: string): Promise<string[]> {
  const cur = await getUserBlockedKeywords();
  return setUserBlockedKeywords([...cur, word]);
}

export async function removeUserBlockedKeyword(word: string): Promise<string[]> {
  const n = normalizeKeyword(word);
  const cur = await getUserBlockedKeywords();
  return setUserBlockedKeywords(cur.filter((k) => k !== n));
}

export function getAlwaysBlockedKeywords(): string[] {
  return [...ALWAYS_BLOCKED_KEYWORDS];
}

export async function getAllBlockedKeywords(): Promise<string[]> {
  const user = await getUserBlockedKeywords();
  return uniqueKeywords([...ALWAYS_BLOCKED_KEYWORDS, ...user]);
}

export async function addCategoryKeyword(category: string, word: string): Promise<string[]> {
  const overrides = await getKeywordOverrides();
  const key = category.trim();
  const defaults =
    (DEFAULT_CATEGORY_KEYWORDS as Record<string, string[]>)[key] ?? [];
  const base = overrides.category[key] ?? defaults;
  const next = uniqueKeywords([...base, word]);
  overrides.category[key] = next;
  await setKeywordOverrides(overrides);
  return next;
}

export async function removeCategoryKeyword(category: string, word: string): Promise<string[]> {
  const overrides = await getKeywordOverrides();
  const key = category.trim();
  const n = normalizeKeyword(word);
  const defaults =
    (DEFAULT_CATEGORY_KEYWORDS as Record<string, string[]>)[key] ?? [];
  const base = overrides.category[key] ?? defaults;
  const next = base.filter((k) => normalizeKeyword(k) !== n);
  overrides.category[key] = next;
  await setKeywordOverrides(overrides);
  return next;
}

/** Clear keyword overrides for a removed custom category. */
export async function clearCategoryKeywords(category: string): Promise<void> {
  const overrides = await getKeywordOverrides();
  const key = category.trim();
  if (!(key in overrides.category)) return;
  delete overrides.category[key];
  await setKeywordOverrides(overrides);
}

export async function resetCaptureKeywordData(): Promise<void> {
  const keys = [scoped(PREFS_BASE), scoped(KEYWORDS_BASE), scoped(BLOCKED_BASE)].filter(
    (k): k is string => Boolean(k)
  );
  // Also drop legacy unscoped keys when wiping the active identity.
  keys.push(PREFS_BASE, KEYWORDS_BASE, BLOCKED_BASE);
  await AsyncStorage.multiRemove(keys);
}
