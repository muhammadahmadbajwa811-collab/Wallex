import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  ALL_KNOWN_BANK_PACKAGES,
  CAPTURE_BANKS,
  GMAIL_APP_PACKAGES,
  SMS_APP_PACKAGES,
} from '@/constants/bankPackages';
import {
  ALWAYS_BLOCKED_KEYWORDS,
  DEFAULT_ATM_KEYWORDS,
  DEFAULT_CATEGORY_KEYWORDS,
  DEFAULT_TRANSFER_KEYWORDS,
  type KeywordCategory,
  normalizeKeyword,
  uniqueKeywords,
} from '@/constants/notificationKeywords';
import { isGuest, isGuestUserId } from '@/lib/guest';
import { getSessionCacheUser } from '@/lib/sessionCache';
import { getBankCaptureModule } from '../../modules/bank-capture';
import type {
  CaptureMode,
  CaptureParseBundle,
  CapturePrefs,
  CustomCapturePackage,
  KeywordOverrides,
} from './types';

export type {
  CaptureMode,
  CaptureParseBundle,
  CapturePrefs,
  CustomCapturePackage,
  KeywordOverrides,
};

const PREFS_BASE = 'wallex_capture_prefs_v2';
const KEYWORDS_BASE = 'wallex_capture_keywords_v2';
const BLOCKED_BASE = 'wallex_capture_blocked_v2';

// Legacy v1 keys migrated once per signed-in user so existing custom keywords survive upgrade.
const LEGACY_PREFS_BASE = 'tx_capture_prefs_v1';
const LEGACY_KEYWORDS_BASE = 'tx_capture_keywords_v1';
const LEGACY_BLOCKED_BASE = 'tx_capture_blocked_user_v1';

const DEFAULT_PREFS: CapturePrefs = {
  enabled: false,
  mode: 'review',
  useAllBuiltInBanks: true,
  linkedBankIds: [],
  bankAccountMap: {},
  customPackages: [],
  captureSms: false,
  captureGmail: false,
};

let prefsCache: { owner: string; value: CapturePrefs } | null = null;
let overridesCache: { owner: string; value: KeywordOverrides } | null = null;
let blockedUserCache: { owner: string; value: string[] } | null = null;
let parseBundleCache: { owner: string; value: CaptureParseBundle } | null = null;
let nativeSyncChain: Promise<void> = Promise.resolve();

function resolveOwner(explicitUserId?: string | null): string | null {
  if (explicitUserId) {
    return isGuestUserId(explicitUserId) ? null : explicitUserId;
  }
  if (isGuest()) return null;
  const id = getSessionCacheUser();
  if (!id || isGuestUserId(id)) return null;
  return id;
}

function scoped(base: string, owner: string): string {
  return `${base}:${owner}`;
}

export function invalidateCaptureCaches() {
  prefsCache = null;
  overridesCache = null;
  blockedUserCache = null;
  parseBundleCache = null;
}

async function readOrMigrate(
  base: string,
  legacyBase: string,
  owner: string
): Promise<string | null> {
  const key = scoped(base, owner);
  const current = await AsyncStorage.getItem(key);
  if (current) return current;

  const legacyScoped = await AsyncStorage.getItem(`${legacyBase}:${owner}`);
  if (legacyScoped) {
    await AsyncStorage.setItem(key, legacyScoped);
    await AsyncStorage.removeItem(`${legacyBase}:${owner}`);
    return legacyScoped;
  }

  const legacyUnscoped = await AsyncStorage.getItem(legacyBase);
  if (legacyUnscoped) {
    await AsyncStorage.setItem(key, legacyUnscoped);
    await AsyncStorage.removeItem(legacyBase);
    return legacyUnscoped;
  }
  return null;
}

function normalizeCustomPackages(raw: unknown): CustomCapturePackage[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomCapturePackage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Partial<CustomCapturePackage>;
    const pkg = typeof row.packageName === 'string' ? row.packageName.trim().toLowerCase() : '';
    const label = typeof row.label === 'string' ? row.label.trim() : '';
    if (!pkg || !pkg.includes('.') || seen.has(pkg)) continue;
    seen.add(pkg);
    out.push({
      packageName: pkg,
      label: label || pkg,
      accountId: typeof row.accountId === 'string' && row.accountId ? row.accountId : undefined,
    });
  }
  return out;
}

export function isListeningToAllBuiltInBanks(prefs: CapturePrefs): boolean {
  if (prefs.useAllBuiltInBanks === false) return false;
  if (prefs.useAllBuiltInBanks === true) return prefs.linkedBankIds.length === 0;
  return prefs.linkedBankIds.length === 0;
}

export function resolveAllowedPackages(prefs: CapturePrefs): string[] {
  const bankPkgs = isListeningToAllBuiltInBanks(prefs)
    ? ALL_KNOWN_BANK_PACKAGES
    : CAPTURE_BANKS.filter((b) => prefs.linkedBankIds.includes(b.id)).flatMap((b) =>
        b.packages.map((p) => p.toLowerCase())
      );
  const customPkgs = prefs.customPackages.map((c) => c.packageName.toLowerCase());
  return Array.from(new Set([...bankPkgs, ...customPkgs]));
}

/**
 * Push the current user's capture config (banks + SMS + Gmail) to the native Kotlin listener store.
 * Strictly serialized so an older call can never overwrite a newer user toggle!
 */
export function syncNativeCaptureConfig(explicitUserId?: string | null): Promise<void> {
  const run = nativeSyncChain.then(async () => {
    const mod = getBankCaptureModule();
    if (!mod?.syncCaptureConfig) return;
    const owner = resolveOwner(explicitUserId);
    if (!owner) {
      await mod.syncCaptureConfig(false, [], {
        captureSms: false,
        captureGmail: false,
        smsPackages: SMS_APP_PACKAGES,
        gmailPackages: GMAIL_APP_PACKAGES,
      });
      return;
    }
    const prefs = await getCapturePrefs(owner);
    const allowed = prefs.enabled ? resolveAllowedPackages(prefs) : [];
    await mod.syncCaptureConfig(prefs.enabled, allowed, {
      captureSms: Boolean(prefs.enabled && prefs.captureSms),
      captureGmail: Boolean(prefs.enabled && prefs.captureGmail),
      smsPackages: SMS_APP_PACKAGES,
      gmailPackages: GMAIL_APP_PACKAGES,
    });
  });
  nativeSyncChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function getCapturePrefs(explicitUserId?: string | null): Promise<CapturePrefs> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) {
    return {
      ...DEFAULT_PREFS,
      linkedBankIds: [],
      bankAccountMap: {},
      customPackages: [],
    };
  }
  if (prefsCache && prefsCache.owner === owner) return prefsCache.value;

  try {
    const raw = await readOrMigrate(PREFS_BASE, LEGACY_PREFS_BASE, owner);
    if (!raw) {
      const fresh: CapturePrefs = {
        ...DEFAULT_PREFS,
        linkedBankIds: [],
        bankAccountMap: {},
        customPackages: [],
      };
      prefsCache = { owner, value: fresh };
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<CapturePrefs>;
    const bankAccountMap: Record<string, string> = {};
    if (parsed.bankAccountMap && typeof parsed.bankAccountMap === 'object') {
      for (const [k, v] of Object.entries(parsed.bankAccountMap)) {
        if (typeof v === 'string' && v.trim()) bankAccountMap[k] = v.trim();
      }
    }
    const linkedBankIds = Array.isArray(parsed.linkedBankIds)
      ? parsed.linkedBankIds.filter((x): x is string => typeof x === 'string')
      : [];
    const useAllBuiltInBanks =
      typeof parsed.useAllBuiltInBanks === 'boolean'
        ? parsed.useAllBuiltInBanks
        : linkedBankIds.length === 0;

    const value: CapturePrefs = {
      enabled: Boolean(parsed.enabled),
      mode: parsed.mode === 'auto' ? 'auto' : 'review',
      useAllBuiltInBanks,
      linkedBankIds,
      bankAccountMap,
      customPackages: normalizeCustomPackages(parsed.customPackages),
      captureSms: Boolean(parsed.captureSms),
      captureGmail: Boolean(parsed.captureGmail),
    };
    prefsCache = { owner, value };
    return value;
  } catch {
    const fresh: CapturePrefs = {
      ...DEFAULT_PREFS,
      linkedBankIds: [],
      bankAccountMap: {},
      customPackages: [],
    };
    prefsCache = { owner, value: fresh };
    return fresh;
  }
}

export async function setCapturePrefs(
  next: Partial<CapturePrefs>,
  explicitUserId?: string | null
): Promise<CapturePrefs> {
  const owner = resolveOwner(explicitUserId);
  const cur = await getCapturePrefs(owner);
  const nextLinked = next.linkedBankIds ?? cur.linkedBankIds;
  const nextUseAll =
    next.useAllBuiltInBanks !== undefined
      ? next.useAllBuiltInBanks
      : next.linkedBankIds !== undefined
        ? false
        : cur.useAllBuiltInBanks;
  const merged: CapturePrefs = {
    enabled: next.enabled ?? cur.enabled,
    mode: next.mode ?? cur.mode,
    useAllBuiltInBanks: nextUseAll,
    linkedBankIds: [...nextLinked],
    bankAccountMap: { ...(next.bankAccountMap ?? cur.bankAccountMap) },
    customPackages:
      next.customPackages !== undefined
        ? normalizeCustomPackages(next.customPackages)
        : [...cur.customPackages],
    captureSms: next.captureSms ?? cur.captureSms,
    captureGmail: next.captureGmail ?? cur.captureGmail,
  };
  if (owner) {
    await AsyncStorage.setItem(scoped(PREFS_BASE, owner), JSON.stringify(merged));
    prefsCache = { owner, value: merged };
    parseBundleCache = null;
    await syncNativeCaptureConfig(owner);
  }
  return merged;
}

export async function setBankAccountMapping(
  bankId: string,
  accountId: string | null,
  explicitUserId?: string | null
): Promise<CapturePrefs> {
  const cur = await getCapturePrefs(explicitUserId);
  const nextMap = { ...cur.bankAccountMap };
  if (accountId) nextMap[bankId] = accountId;
  else delete nextMap[bankId];
  return setCapturePrefs({ bankAccountMap: nextMap }, explicitUserId);
}

export async function addCustomCapturePackage(
  entry: CustomCapturePackage,
  explicitUserId?: string | null
): Promise<CapturePrefs> {
  const pkg = entry.packageName.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(pkg)) {
    throw new Error('Enter a valid Android package ID (e.g. com.wise.android).');
  }
  const cur = await getCapturePrefs(explicitUserId);
  const filtered = cur.customPackages.filter((c) => c.packageName !== pkg);
  const next = [
    ...filtered,
    { packageName: pkg, label: entry.label.trim() || pkg, accountId: entry.accountId },
  ];
  return setCapturePrefs({ customPackages: next }, explicitUserId);
}

export async function removeCustomCapturePackage(
  packageName: string,
  explicitUserId?: string | null
): Promise<CapturePrefs> {
  const pkg = packageName.trim().toLowerCase();
  const cur = await getCapturePrefs(explicitUserId);
  return setCapturePrefs(
    { customPackages: cur.customPackages.filter((c) => c.packageName !== pkg) },
    explicitUserId
  );
}

export async function getKeywordOverrides(
  explicitUserId?: string | null
): Promise<KeywordOverrides> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return { category: {} };
  if (overridesCache && overridesCache.owner === owner) return overridesCache.value;

  try {
    const raw = await readOrMigrate(KEYWORDS_BASE, LEGACY_KEYWORDS_BASE, owner);
    if (!raw) {
      const empty: KeywordOverrides = { category: {} };
      overridesCache = { owner, value: empty };
      return empty;
    }
    const parsed = JSON.parse(raw) as Partial<KeywordOverrides>;
    const value: KeywordOverrides = {
      category: parsed.category && typeof parsed.category === 'object' ? { ...parsed.category } : {},
      transfer: Array.isArray(parsed.transfer) ? [...parsed.transfer] : undefined,
      atm: Array.isArray(parsed.atm) ? [...parsed.atm] : undefined,
    };
    overridesCache = { owner, value };
    return value;
  } catch {
    const empty: KeywordOverrides = { category: {} };
    overridesCache = { owner, value: empty };
    return empty;
  }
}

export async function setKeywordOverrides(
  next: KeywordOverrides,
  explicitUserId?: string | null
): Promise<void> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return;
  const cloned: KeywordOverrides = {
    category: { ...next.category },
    ...(next.transfer !== undefined ? { transfer: [...next.transfer] } : {}),
    ...(next.atm !== undefined ? { atm: [...next.atm] } : {}),
  };
  await AsyncStorage.setItem(scoped(KEYWORDS_BASE, owner), JSON.stringify(cloned));
  overridesCache = { owner, value: cloned };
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

export async function getEffectiveCategoryKeywords(
  explicitUserId?: string | null
): Promise<Record<string, string[]>> {
  const overrides = await getKeywordOverrides(explicitUserId);
  const { listCustomCategoriesLocal } = await import('@/lib/customCategories');
  const customs = await listCustomCategoriesLocal().catch(() => []);
  return buildCategoryKeywords(overrides, customs);
}

export async function getEffectiveTransferKeywords(
  explicitUserId?: string | null
): Promise<string[]> {
  const overrides = await getKeywordOverrides(explicitUserId);
  return uniqueKeywords(overrides.transfer ?? DEFAULT_TRANSFER_KEYWORDS).map(normalizeKeyword);
}

export async function getEffectiveAtmKeywords(
  explicitUserId?: string | null
): Promise<string[]> {
  const overrides = await getKeywordOverrides(explicitUserId);
  return uniqueKeywords(overrides.atm ?? DEFAULT_ATM_KEYWORDS).map(normalizeKeyword);
}

export async function getUserBlockedKeywords(
  explicitUserId?: string | null
): Promise<string[]> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return [];
  if (blockedUserCache && blockedUserCache.owner === owner) return blockedUserCache.value;

  try {
    const raw = await readOrMigrate(BLOCKED_BASE, LEGACY_BLOCKED_BASE, owner);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const value = uniqueKeywords(
      Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
    );
    blockedUserCache = { owner, value };
    return value;
  } catch {
    blockedUserCache = { owner, value: [] };
    return [];
  }
}

export async function setUserBlockedKeywords(
  list: string[],
  explicitUserId?: string | null
): Promise<string[]> {
  const owner = resolveOwner(explicitUserId);
  const next = uniqueKeywords(list);
  if (owner) {
    await AsyncStorage.setItem(scoped(BLOCKED_BASE, owner), JSON.stringify(next));
    blockedUserCache = { owner, value: next };
    parseBundleCache = null;
  }
  return next;
}

export async function addUserBlockedKeyword(
  word: string,
  explicitUserId?: string | null
): Promise<string[]> {
  const cur = await getUserBlockedKeywords(explicitUserId);
  return setUserBlockedKeywords([...cur, word], explicitUserId);
}

export async function removeUserBlockedKeyword(
  word: string,
  explicitUserId?: string | null
): Promise<string[]> {
  const n = normalizeKeyword(word);
  const cur = await getUserBlockedKeywords(explicitUserId);
  return setUserBlockedKeywords(
    cur.filter((k) => k !== n),
    explicitUserId
  );
}

export function getAlwaysBlockedKeywords(): string[] {
  return [...ALWAYS_BLOCKED_KEYWORDS];
}

export async function getAllBlockedKeywords(explicitUserId?: string | null): Promise<string[]> {
  const user = await getUserBlockedKeywords(explicitUserId);
  return uniqueKeywords([...ALWAYS_BLOCKED_KEYWORDS, ...user]).map(normalizeKeyword);
}

export async function getCaptureParseBundle(
  explicitUserId?: string | null
): Promise<CaptureParseBundle> {
  const owner = resolveOwner(explicitUserId);
  if (owner && parseBundleCache && parseBundleCache.owner === owner) {
    return parseBundleCache.value;
  }

  const [prefs, overrides, blockedUser] = await Promise.all([
    getCapturePrefs(owner),
    getKeywordOverrides(owner),
    getUserBlockedKeywords(owner),
  ]);
  const { listCustomCategoriesLocal } = await import('@/lib/customCategories');
  const customs = await listCustomCategoriesLocal().catch(() => []);

  const bundle: CaptureParseBundle = {
    prefs,
    categoryKeywords: buildCategoryKeywords(overrides, customs),
    transferKeywords: uniqueKeywords(overrides.transfer ?? DEFAULT_TRANSFER_KEYWORDS).map(
      normalizeKeyword
    ),
    atmKeywords: uniqueKeywords(overrides.atm ?? DEFAULT_ATM_KEYWORDS).map(normalizeKeyword),
    blockedKeywords: uniqueKeywords([...ALWAYS_BLOCKED_KEYWORDS, ...blockedUser]).map(
      normalizeKeyword
    ),
  };
  if (owner) {
    parseBundleCache = { owner, value: bundle };
  }
  return bundle;
}

export function warmCaptureParseBundle(explicitUserId?: string | null): void {
  void getCaptureParseBundle(explicitUserId).catch(() => undefined);
}

export async function addCategoryKeyword(
  category: string,
  word: string,
  explicitUserId?: string | null
): Promise<string[]> {
  const cur = await getKeywordOverrides(explicitUserId);
  const overrides: KeywordOverrides = {
    category: { ...cur.category },
    transfer: cur.transfer !== undefined ? [...cur.transfer] : undefined,
    atm: cur.atm !== undefined ? [...cur.atm] : undefined,
  };
  const key = category.trim();
  if (key === 'Transfer') {
    const base = overrides.transfer ?? DEFAULT_TRANSFER_KEYWORDS;
    const next = uniqueKeywords([...base, word]);
    overrides.transfer = next;
    await setKeywordOverrides(overrides, explicitUserId);
    return next;
  }
  if (key === 'ATM') {
    const base = overrides.atm ?? DEFAULT_ATM_KEYWORDS;
    const next = uniqueKeywords([...base, word]);
    overrides.atm = next;
    await setKeywordOverrides(overrides, explicitUserId);
    return next;
  }
  const defaults = (DEFAULT_CATEGORY_KEYWORDS as Record<string, string[]>)[key] ?? [];
  const base = overrides.category[key] ?? defaults;
  const next = uniqueKeywords([...base, word]);
  overrides.category[key] = next;
  await setKeywordOverrides(overrides, explicitUserId);
  return next;
}

export async function removeCategoryKeyword(
  category: string,
  word: string,
  explicitUserId?: string | null
): Promise<string[]> {
  const cur = await getKeywordOverrides(explicitUserId);
  const overrides: KeywordOverrides = {
    category: { ...cur.category },
    transfer: cur.transfer !== undefined ? [...cur.transfer] : undefined,
    atm: cur.atm !== undefined ? [...cur.atm] : undefined,
  };
  const key = category.trim();
  const n = normalizeKeyword(word);
  if (key === 'Transfer') {
    const base = overrides.transfer ?? DEFAULT_TRANSFER_KEYWORDS;
    const next = base.filter((k) => normalizeKeyword(k) !== n);
    overrides.transfer = next;
    await setKeywordOverrides(overrides, explicitUserId);
    return next;
  }
  if (key === 'ATM') {
    const base = overrides.atm ?? DEFAULT_ATM_KEYWORDS;
    const next = base.filter((k) => normalizeKeyword(k) !== n);
    overrides.atm = next;
    await setKeywordOverrides(overrides, explicitUserId);
    return next;
  }
  const defaults = (DEFAULT_CATEGORY_KEYWORDS as Record<string, string[]>)[key] ?? [];
  const base = overrides.category[key] ?? defaults;
  const next = base.filter((k) => normalizeKeyword(k) !== n);
  overrides.category[key] = next;
  await setKeywordOverrides(overrides, explicitUserId);
  return next;
}

export async function resetCategoryKeywordsToDefault(
  category: string,
  explicitUserId?: string | null
): Promise<string[]> {
  const cur = await getKeywordOverrides(explicitUserId);
  const overrides: KeywordOverrides = {
    category: { ...cur.category },
    transfer: cur.transfer !== undefined ? [...cur.transfer] : undefined,
    atm: cur.atm !== undefined ? [...cur.atm] : undefined,
  };
  const key = category.trim();
  if (key === 'Transfer') {
    delete overrides.transfer;
    await setKeywordOverrides(overrides, explicitUserId);
    return [...DEFAULT_TRANSFER_KEYWORDS];
  }
  if (key === 'ATM') {
    delete overrides.atm;
    await setKeywordOverrides(overrides, explicitUserId);
    return [...DEFAULT_ATM_KEYWORDS];
  }
  delete overrides.category[key];
  await setKeywordOverrides(overrides, explicitUserId);
  return [...((DEFAULT_CATEGORY_KEYWORDS as Record<string, string[]>)[key] ?? [])];
}

export async function clearCategoryKeywords(
  category: string,
  explicitUserId?: string | null
): Promise<void> {
  const cur = await getKeywordOverrides(explicitUserId);
  const key = category.trim();
  if (!(key in cur.category)) return;
  const nextCategory = { ...cur.category };
  delete nextCategory[key];
  await setKeywordOverrides({ ...cur, category: nextCategory }, explicitUserId);
}

export async function resetCaptureKeywordData(explicitUserId?: string | null): Promise<void> {
  const owner = resolveOwner(explicitUserId);
  const keys: string[] = [LEGACY_PREFS_BASE, LEGACY_KEYWORDS_BASE, LEGACY_BLOCKED_BASE];
  if (owner) {
    keys.push(
      scoped(PREFS_BASE, owner),
      scoped(KEYWORDS_BASE, owner),
      scoped(BLOCKED_BASE, owner),
      scoped(LEGACY_PREFS_BASE, owner),
      scoped(LEGACY_KEYWORDS_BASE, owner),
      scoped(LEGACY_BLOCKED_BASE, owner)
    );
  }
  await AsyncStorage.multiRemove(keys);
  invalidateCaptureCaches();
  const mod = getBankCaptureModule();
  if (mod?.syncCaptureConfig) {
    await mod.syncCaptureConfig(false, [], {
      captureSms: false,
      captureGmail: false,
      smsPackages: SMS_APP_PACKAGES,
      gmailPackages: GMAIL_APP_PACKAGES,
    });
  }
}
