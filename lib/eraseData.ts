import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import { clearAppLockForUser } from '@/lib/appLock';
import { clearPendingConfirms } from '@/lib/confirmDialog';
import { clearAllDeviceDataForUser } from '@/lib/deviceLedger';
import { GUEST_USER_ID, isGuestUserId, setGuestDisplayName } from '@/lib/guest';
import { clearGuestLedger } from '@/lib/localLedger';
import { clearInbox } from '@/lib/notificationInbox';
import { cancelAllLocalNotifications } from '@/lib/notifications';
import {
  clearOfflineDrafts,
  clearOfflineHydration,
  resetOfflineRuntimeState,
} from '@/lib/offline';
import { clearOnboardingComplete } from '@/lib/onboarding';
import { clearAvatarUrlCache, deleteOwnAccount } from '@/lib/profiles';
import { clearStorageModeMemory } from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';
import { clearAllNativeCaptureData } from '@/lib/transactionCapture';
import { resetCaptureKeywordData } from '@/lib/transactionCapture/prefs';
import { clearCaptureQueue } from '@/lib/transactionCapture/store';

export type EraseScope = 'phone' | 'cloud' | 'both';

/**
 * Cloud tables whose rows belong to the user.
 * IMPORTANT: 'profiles' is intentionally NOT deleted here — on older schemas deleting
 * profiles could cascade-delete auth.users. Instead we reset profile columns via UPDATE.
 */
const CLOUD_DATA_TABLES = [
  'loan_payments',
  'expenses',
  'loans',
  'budgets',
  'recurring_rules',
  'goals',
  'financial_tasks',
  'expense_drafts',
  'categories',
  'accounts',
] as const;

/** Keys that are device-global (safe to drop on any phone erase for the active identity). */
const SHARED_DEVICE_KEYS = [
  'wallex_hide_home_balance',
  'wallex_hide_wallet_balance',
  'wallex_password_recovery',
  'wallex_avatar_signed_v1',
];

function ownerScopedKeyMatchers(userId: string): ((key: string) => boolean)[] {
  const id = userId;
  return [
    (k) => k === `wallex_ledger:${id}`,
    (k) => k === `wallex_outbox:${id}`,
    (k) => k === `wallex_outbox_quarantine:${id}`,
    (k) => k.startsWith('wallex_snap_') && k.endsWith(`:${id}`),
    (k) => k === `notification_inbox_v1:${id}`,
    (k) => k === `wallex_capture_prefs_v2:${id}`,
    (k) => k === `wallex_capture_keywords_v2:${id}`,
    (k) => k === `wallex_capture_blocked_v2:${id}`,
    (k) => k === `wallex_capture_queue_v2:${id}`,
    (k) => k === `wallex_capture_seen_v2:${id}`,
    (k) => k === `wallex_capture_diag_v2:${id}`,
    (k) => k === `wallex_capture_unlinked_v1:${id}`,
    (k) => k === `tx_capture_prefs_v1:${id}`,
    (k) => k === `tx_capture_keywords_v1:${id}`,
    (k) => k === `tx_capture_blocked_user_v1:${id}`,
    (k) => k === `tx_capture_queue_v1:${id}`,
    (k) => k === `wallex_custom_categories:${id}`,
    (k) => k === `wallex_theme_mode:${id}`,
    (k) => k === `wallex_currency:${id}`,
    (k) => k === `wallex_week_starts_on:${id}`,
    (k) => k === `wallex_storage_mode:${id}`,
    (k) => k === `onboarding_done:${id}`,
    (k) => k === `welcome_seen:${id}`,
    (k) => k.startsWith(`budget_alert:${id}:`),
    (k) => k.startsWith(`loan_overdue:${id}:`),
    (k) => k.startsWith(`budget:popup:${id}:`),
    (k) => k.startsWith('wallex_app_lock_') && k.includes(`:${id}`),
  ];
}

function guestOnlyKey(key: string): boolean {
  return (
    key === 'wallex_guest_ledger' ||
    key === 'wallex_guest_extras_v1' ||
    key === 'wallex_guest_mode' ||
    key === 'wallex_guest_display_name' ||
    key === `notification_inbox_v1:${GUEST_USER_ID}` ||
    key === `onboarding_done:${GUEST_USER_ID}` ||
    key === `welcome_seen:${GUEST_USER_ID}` ||
    key === `wallex_capture_prefs_v2:${GUEST_USER_ID}` ||
    key === `wallex_capture_keywords_v2:${GUEST_USER_ID}` ||
    key === `wallex_capture_blocked_v2:${GUEST_USER_ID}` ||
    key === `wallex_capture_queue_v2:${GUEST_USER_ID}` ||
    key === `wallex_capture_seen_v2:${GUEST_USER_ID}` ||
    key === `wallex_capture_diag_v2:${GUEST_USER_ID}` ||
    key === `tx_capture_prefs_v1:${GUEST_USER_ID}` ||
    key === `tx_capture_keywords_v1:${GUEST_USER_ID}` ||
    key === `tx_capture_blocked_user_v1:${GUEST_USER_ID}` ||
    key === `tx_capture_queue_v1:${GUEST_USER_ID}` ||
    key === `wallex_custom_categories:${GUEST_USER_ID}` ||
    key === `wallex_theme_mode:${GUEST_USER_ID}` ||
    key === `wallex_currency:${GUEST_USER_ID}` ||
    key === `wallex_week_starts_on:${GUEST_USER_ID}` ||
    key.startsWith(`wallex_app_lock_`) && key.includes(`:${GUEST_USER_ID}`) ||
    key === 'tx_capture_prefs_v1' ||
    key === 'tx_capture_keywords_v1' ||
    key === 'tx_capture_blocked_user_v1' ||
    key === 'tx_capture_queue_v1' ||
    key === 'wallex_custom_categories'
  );
}

async function removeStorageFolder(bucket: 'avatars' | 'receipts', folder: string) {
  try {
    let offset = 0;
    const limit = 100;
    for (let page = 0; page < 20; page += 1) {
      const { data, error } = await supabase.storage
        .from(bucket)
        .list(folder, { limit, offset });
      if (error || !data || data.length === 0) break;
      const paths = data
        .filter((item) => item.name && item.id != null)
        .map((item) => `${folder}/${item.name}`);
      if (paths.length) {
        await supabase.storage.from(bucket).remove(paths).catch(() => undefined);
      }
      if (data.length < limit) break;
      offset += limit;
    }
  } catch {
    // Best-effort storage cleanup.
  }
}

/** Delete all user-owned uploaded files from Supabase Storage buckets ('avatars', 'receipts'). */
export async function wipeCloudStorageForUser(userId: string): Promise<void> {
  if (!userId || isGuestUserId(userId)) return;
  await Promise.all([
    removeStorageFolder('avatars', userId),
    removeStorageFolder('avatars', `${userId}/account-icons`),
    removeStorageFolder('receipts', userId),
  ]);
}

async function wipeLocalReceiptsDir(uid: string) {
  if (Platform.OS === 'web' || !FileSystem.documentDirectory) return;
  const safe = uid.replace(/[^a-zA-Z0-9._-]/g, '_');
  const paths = [
    `${FileSystem.documentDirectory}receipts/${uid}`,
    `${FileSystem.documentDirectory}receipts/${safe}`,
  ];
  for (const dir of new Set(paths)) {
    try {
      const info = await FileSystem.getInfoAsync(dir);
      if (info.exists) {
        await FileSystem.deleteAsync(dir, { idempotent: true });
      }
    } catch {
      // ignore
    }
  }
}

async function wipeLocalKeys(userId: string | null, isGuest: boolean) {
  const effectiveUid = isGuest || !userId || isGuestUserId(userId) ? GUEST_USER_ID : userId;

  // 1) Clear capture, inbox, app lock, notifications, and file-backed stores FIRST so they don't
  // re-write empty arrays back to AsyncStorage after multiRemove.
  await clearCaptureQueue(effectiveUid).catch(() => undefined);
  await resetCaptureKeywordData(effectiveUid).catch(() => undefined);
  await clearAllNativeCaptureData(effectiveUid).catch(() => undefined);
  await clearInbox().catch(() => undefined);
  await clearAppLockForUser(effectiveUid).catch(() => undefined);
  await clearOnboardingComplete(effectiveUid).catch(() => undefined);
  await clearOfflineDrafts(effectiveUid).catch(() => undefined);
  await cancelAllLocalNotifications().catch(() => undefined);
  clearAvatarUrlCache();
  clearStorageModeMemory(effectiveUid);
  clearOfflineHydration();

  if (isGuest || !userId || isGuestUserId(userId)) {
    await setGuestDisplayName(null).catch(() => undefined);
    await clearGuestLedger().catch(() => undefined);
    await clearAllDeviceDataForUser(GUEST_USER_ID).catch(() => undefined);
  } else {
    await clearAllDeviceDataForUser(userId).catch(() => undefined);
  }
  await wipeLocalReceiptsDir(effectiveUid);

  // 2) Sweep every scoped AsyncStorage key cleanly.
  const keys = await AsyncStorage.getAllKeys();
  const remove: string[] = [];
  if (isGuest || !userId || isGuestUserId(userId)) {
    for (const k of keys) {
      if (guestOnlyKey(k) || SHARED_DEVICE_KEYS.includes(k)) remove.push(k);
    }
  } else {
    const matchers = ownerScopedKeyMatchers(userId);
    for (const k of keys) {
      if (SHARED_DEVICE_KEYS.includes(k) || matchers.some((fn) => fn(k))) {
        remove.push(k);
      }
    }
  }
  if (remove.length) await AsyncStorage.multiRemove([...new Set(remove)]);
}

/**
 * Deletes cloud *data* and uploaded Storage files for the user.
 * Does NOT delete auth.users (use deleteOwnAccount / Profile -> Delete account for that).
 */
async function wipeCloudData(userId: string) {
  await wipeCloudStorageForUser(userId);

  const failures: string[] = [];
  for (const table of CLOUD_DATA_TABLES) {
    const { error } = await supabase.from(table).delete().eq('user_id', userId);
    if (!error) continue;
    if (/does not exist|schema cache|relation/i.test(error.message)) continue;
    failures.push(`${table}: ${error.message}`);
  }

  // Reset profile fields without deleting the row (never triggers auth user deletion).
  const { error: profileErr } = await supabase
    .from('profiles')
    .update({
      display_name: null,
      avatar_path: null,
      phone: null,
      age: null,
      onboarding_done: false,
      theme: 'light',
      currency: 'PKR',
      notify_daily: false,
      notify_budget: true,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId);
  if (profileErr && !/does not exist|schema cache|relation|column/i.test(profileErr.message)) {
    failures.push(`profiles: ${profileErr.message}`);
  }

  if (failures.length) {
    throw new Error(`Could not erase some cloud data. ${failures[0]}`);
  }
}

/**
 * Erase user data. Always confirm in UI before calling.
 * - phone: local ledger / prefs for the active identity only
 * - cloud: Supabase rows + storage for this user (login still works — empty account)
 * - both: cloud + phone data. Cloud runs first so offline failure doesn't leave phone wiped.
 */
export async function eraseUserData(opts: {
  scope: EraseScope;
  userId: string | null;
  isGuest: boolean;
  /** When true with scope both/cloud, also wipe auth.users via delete_own_account. */
  deleteAuthAccount?: boolean;
}) {
  const { scope, userId, isGuest, deleteAuthAccount } = opts;

  if ((scope === 'cloud' || scope === 'both') && userId && !isGuest && deleteAuthAccount) {
    await deleteOwnAccount(userId);
    await wipeLocalKeys(userId, false);
    resetOfflineRuntimeState();
    clearPendingConfirms();
    return;
  }

  // Cloud first for 'both' so if the user is offline or a cloud error happens, phone data stays intact.
  if ((scope === 'cloud' || scope === 'both') && userId && !isGuest) {
    await wipeCloudData(userId);
  }
  if (scope === 'phone' || scope === 'both') {
    await wipeLocalKeys(userId, isGuest);
  }
}
