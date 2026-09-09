import AsyncStorage from '@react-native-async-storage/async-storage';

import { clearAllDeviceDataForUser } from '@/lib/deviceLedger';
import { GUEST_USER_ID, isGuestUserId } from '@/lib/guest';
import { clearGuestLedger } from '@/lib/localLedger';
import { clearInbox } from '@/lib/notificationInbox';
import { cancelAllLocalNotifications } from '@/lib/notifications';
import { deleteOwnAccount } from '@/lib/profiles';
import { supabase } from '@/lib/supabase';
import { clearCaptureQueue } from '@/lib/transactionCapture/store';
import { resetCaptureKeywordData } from '@/lib/transactionCapture/prefs';

export type EraseScope = 'phone' | 'cloud' | 'both';

const CLOUD_TABLES = [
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
  'profiles',
] as const;

/** Keys that are device-global (safe to drop on any phone erase for the active identity). */
const SHARED_DEVICE_KEYS = [
  'expense_tracker_hide_home_balance',
  'expense_tracker_password_recovery',
];

function ownerScopedKeyMatchers(userId: string): ((key: string) => boolean)[] {
  const id = userId;
  return [
    (k) => k === `expense_tracker_ledger:${id}`,
    (k) => k === `expense_tracker_outbox:${id}`,
    (k) => k.startsWith(`expense_tracker_snap_`) && k.endsWith(`:${id}`),
    (k) => k === `notification_inbox_v1:${id}`,
    (k) => k === `tx_capture_prefs_v1:${id}`,
    (k) => k === `tx_capture_keywords_v1:${id}`,
    (k) => k === `tx_capture_blocked_user_v1:${id}`,
    (k) => k === `tx_capture_queue_v1:${id}`,
    (k) => k === `expense_tracker_custom_categories:${id}`,
    (k) => k === `expense_tracker_theme_mode:${id}`,
    (k) => k === `expense_tracker_currency:${id}`,
    (k) => k === `expense_tracker_week_starts_on:${id}`,
    (k) => k === `expense_tracker_storage_mode:${id}`,
    (k) => k === `expense_tracker_onboarding:${id}`,
    (k) => k === `expense_tracker_welcome:${id}`,
    (k) => k.startsWith(`budget_alert:${id}:`),
    (k) => k.startsWith(`loan_overdue:${id}:`),
    (k) => k.startsWith(`budget:popup:${id}:`),
    (k) => k.startsWith(`expense_tracker_app_lock_`) && k.includes(`:${id}`),
  ];
}

function guestOnlyKey(key: string): boolean {
  return (
    key === 'expense_tracker_guest_ledger' ||
    key === 'expense_tracker_guest_extras_v1' ||
    key === 'expense_tracker_guest_mode' ||
    key === 'expense_tracker_guest_display_name' ||
    key === `notification_inbox_v1:${GUEST_USER_ID}` ||
    key === `tx_capture_prefs_v1:${GUEST_USER_ID}` ||
    key === `tx_capture_keywords_v1:${GUEST_USER_ID}` ||
    key === `tx_capture_blocked_user_v1:${GUEST_USER_ID}` ||
    key === `tx_capture_queue_v1:${GUEST_USER_ID}` ||
    key === `expense_tracker_custom_categories:${GUEST_USER_ID}` ||
    key === `expense_tracker_theme_mode:${GUEST_USER_ID}` ||
    key === `expense_tracker_currency:${GUEST_USER_ID}` ||
    key === `expense_tracker_week_starts_on:${GUEST_USER_ID}` ||
    // Legacy unscoped capture keys (pre-isolation) — only wipe with guest erase.
    key === 'tx_capture_prefs_v1' ||
    key === 'tx_capture_keywords_v1' ||
    key === 'tx_capture_blocked_user_v1' ||
    key === 'tx_capture_queue_v1'
  );
}

async function wipeLocalKeys(userId: string | null, isGuest: boolean) {
  const keys = await AsyncStorage.getAllKeys();
  const remove: string[] = [];

  if (isGuest || !userId || isGuestUserId(userId)) {
    for (const k of keys) {
      if (guestOnlyKey(k) || SHARED_DEVICE_KEYS.includes(k)) remove.push(k);
    }
    await clearGuestLedger().catch(() => undefined);
    await clearAllDeviceDataForUser(GUEST_USER_ID).catch(() => undefined);
  } else {
    const matchers = ownerScopedKeyMatchers(userId);
    for (const k of keys) {
      if (SHARED_DEVICE_KEYS.includes(k) || matchers.some((fn) => fn(k))) {
        remove.push(k);
      }
    }
    await clearAllDeviceDataForUser(userId).catch(() => undefined);
  }

  if (remove.length) await AsyncStorage.multiRemove([...new Set(remove)]);
  await clearCaptureQueue().catch(() => undefined);
  await resetCaptureKeywordData().catch(() => undefined);
  await clearInbox().catch(() => undefined);
  await cancelAllLocalNotifications().catch(() => undefined);
}

/**
 * Deletes cloud *data* for the user. Does not remove auth.users
 * (use deleteOwnAccount / Profile → Delete account for that).
 */
async function wipeCloudData(userId: string) {
  const failures: string[] = [];
  for (const table of CLOUD_TABLES) {
    const { error } = await supabase.from(table).delete().eq('user_id', userId);
    if (!error) continue;
    if (/does not exist|schema cache|relation/i.test(error.message)) continue;
    failures.push(`${table}: ${error.message}`);
  }
  if (failures.length) {
    throw new Error(`Could not erase some cloud data. ${failures[0]}`);
  }
}

/**
 * Erase user data. Always confirm in UI before calling.
 * - phone: local ledger / prefs for the active identity only
 * - cloud: Supabase rows for this user (login still works — empty account)
 * - both: phone + cloud data. Does NOT delete the auth login; use Profile → Delete account.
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
    // Always clear the phone copy after auth wipe (covers "both" and keeps local consistent).
    await wipeLocalKeys(userId, false);
    return;
  }

  if (scope === 'phone' || scope === 'both') {
    await wipeLocalKeys(userId, isGuest);
  }
  if ((scope === 'cloud' || scope === 'both') && userId && !isGuest) {
    await wipeCloudData(userId);
  }
}
