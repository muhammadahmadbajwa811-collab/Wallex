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

/** Pre-baked parse inputs so notification hot path skips AsyncStorage + network. */
export type CaptureParseBundle = {
  prefs: CapturePrefs;
  categoryKeywords: Record<string, string[]>;
  transferKeywords: string[];
  atmKeywords: string[];
  blockedKeywords: string[];
};

const DEFAULT_PREFS: CapturePrefs = {
  enabled: false,
  mode: 'review',
  linkedBankIds: [],
};

let prefsCache: CapturePrefs | null = null;
let overridesCache: KeywordOverrides | null = null;
let blockedUserCache: string[] | null = null;
let parseBundleCache: CaptureParseBundle | null = null;
let parseBundleOwner: string | null = null;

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

export function invalidateCaptureCaches() {
  prefsCache = null;
  overridesCache = null;
  blockedUserCache = null;
  parseBundleCache = null;
  parseBundleOwner = null;
}

async function readScopedOrLegacy(base: string): Promise<string | null> {
  const key = scoped(base);
  if (!key) return null;
  const raw = await AsyncStorage.getItem(key);
  if (raw) return raw;
  if (isGuest()) return null;
  const legacy = await AsyncStorage.getItem(base);
  if (!legacy) return null;
  await AsyncStorage.setItem(key, legacy);
  await AsyncStorage.removeItem(base);
  return legacy;
}

export async function getCapturePrefs(): Promise<CapturePrefs> {
  if (prefsCache) return prefsCache;
  try {
    const raw = await readScopedOrLegacy(PREFS_BASE);
    if (!raw) {
      prefsCache = { ...DEFAULT_PREFS };
      return prefsCache;
    }
    const parsed = JSON.parse(raw) as Partial<CapturePrefs>;
    prefsCache = {
      enabled: Boolean(parsed.enabled),
      mode: parsed.mode === 'auto' ? 'auto' : 'review',
      linkedBankIds: Array.isArray(parsed.linkedBankIds)
        ? parsed.linkedBankIds.filter((x) => typeof x === 'string')
        : [],
    };
    return prefsCache;
  } catch {
    prefsCache = { ...DEFAULT_PREFS };
    return prefsCache;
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
  prefsCache = merged;
  parseBundleCache = null;
  return merged;
}

export async function getKeywordOverrides(): Promise<KeywordOverrides> {
  if (overridesCache) return overridesCache;
  try {
    const raw = await readScopedOrLegacy(KEYWORDS_BASE);
    if (!raw) {
      overridesCache = { category: {}, transfer: [], atm: [] };
      return overridesCache;
    }
    const parsed = JSON.parse(raw) as KeywordOverrides;
    overridesCache = {
      category: parsed.category ?? {},
      transfer: Array.isArray(parsed.transfer) ? parsed.transfer : [],
      atm: Array.isArray(parsed.atm) ? parsed.atm : [],
    };
    return overridesCache;
  } catch {
    overridesCache = { category: {}, transfer: [], atm: [] };
    return overridesCache;
  }
}

export async function setKeywordOverrides(next: KeywordOverrides): Promise<void> {
  const key = scoped(KEYWORDS_BASE);
  if (!key) return;
  await AsyncStorage.setItem(key, JSON.stringify(next));
  overridesCache = next;
  parseBundleCache = null;
}

function buildCategoryKeywords(
  overrides: KeywordOverrides,
  customs: { name: string }[]
): Record<string, string[]> {
  const out: Record<string, string[]> = {};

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
      ).map(normalizeKeyword);
    } else {
      out[key] = uniqueKeywords(override ?? DEFAULT_CATEGORY_KEYWORDS[key]).map(normalizeKeyword);
    }
  }

  for (const custom of customs) {
    out[custom.name] = uniqueKeywords(overrides.category[custom.name] ?? []).map(normalizeKeyword);
  }

  return out;
}

export async function getEffectiveCategoryKeywords(): Promise<Record<string, string[]>> {
  const overrides = await getKeywordOverrides();
  const { listCustomCategoriesLocal } = await import('@/lib/customCategories');
  const customs = await listCustomCategoriesLocal().catch(() => []);
  return buildCategoryKeywords(overrides, customs);
}

export async function getEffectiveTransferKeywords(): Promise<string[]> {
  const overrides = await getKeywordOverrides();
  return uniqueKeywords(
    overrides.transfer.length ? overrides.transfer : DEFAULT_TRANSFER_KEYWORDS
  ).map(normalizeKeyword);
}

export async function getEffectiveAtmKeywords(): Promise<string[]> {
  const overrides = await getKeywordOverrides();
  return uniqueKeywords(overrides.atm.length ? overrides.atm : DEFAULT_ATM_KEYWORDS).map(
    normalizeKeyword
  );
}

export async function getUserBlockedKeywords(): Promise<string[]> {
  if (blockedUserCache) return blockedUserCache;
  try {
    const raw = await readScopedOrLegacy(BLOCKED_BASE);
    if (!raw) {
      blockedUserCache = [];
      return blockedUserCache;
    }
    const parsed = JSON.parse(raw) as string[];
    blockedUserCache = uniqueKeywords(Array.isArray(parsed) ? parsed : []);
    return blockedUserCache;
  } catch {
    blockedUserCache = [];
    return blockedUserCache;
  }
}

export async function setUserBlockedKeywords(list: string[]): Promise<string[]> {
  const key = scoped(BLOCKED_BASE);
  const next = uniqueKeywords(list);
  if (key) await AsyncStorage.setItem(key, JSON.stringify(next));
  blockedUserCache = next;
  parseBundleCache = null;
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
  return uniqueKeywords([...ALWAYS_BLOCKED_KEYWORDS, ...user]).map(normalizeKeyword);
}

/** One shot for capture: prefs + all keyword sets (cached in memory after first load). */
export async function getCaptureParseBundle(): Promise<CaptureParseBundle> {
  const owner = ownerId();
  if (parseBundleCache && parseBundleOwner === owner) return parseBundleCache;

  const [prefs, overrides, blockedUser] = await Promise.all([
    getCapturePrefs(),
    getKeywordOverrides(),
    getUserBlockedKeywords(),
  ]);
  const { listCustomCategoriesLocal } = await import('@/lib/customCategories');
  const customs = await listCustomCategoriesLocal().catch(() => []);

  const bundle: CaptureParseBundle = {
    prefs,
    categoryKeywords: buildCategoryKeywords(overrides, customs),
    transferKeywords: uniqueKeywords(
      overrides.transfer.length ? overrides.transfer : DEFAULT_TRANSFER_KEYWORDS
    ).map(normalizeKeyword),
    atmKeywords: uniqueKeywords(
      overrides.atm.length ? overrides.atm : DEFAULT_ATM_KEYWORDS
    ).map(normalizeKeyword),
    blockedKeywords: uniqueKeywords([...ALWAYS_BLOCKED_KEYWORDS, ...blockedUser]).map(
      normalizeKeyword
    ),
  };
  parseBundleCache = bundle;
  parseBundleOwner = owner;
  return bundle;
}

/** Warm disk → memory so the first bank alert after launch is fast. */
export function warmCaptureParseBundle(): void {
  void getCaptureParseBundle().catch(() => undefined);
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
  keys.push(PREFS_BASE, KEYWORDS_BASE, BLOCKED_BASE);
  await AsyncStorage.multiRemove(keys);
  invalidateCaptureCaches();
}
