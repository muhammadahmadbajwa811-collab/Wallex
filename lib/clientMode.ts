import { setAppLockUser } from '@/lib/appLock';
import { clearPendingConfirms } from '@/lib/confirmDialog';
import { clearDeviceMemoryForAll } from '@/lib/deviceLedger';
import { GUEST_USER_ID } from '@/lib/guest';
import { setInboxOwner, wipeGuestInboxStorage } from '@/lib/notificationInbox';
import { clearOfflineHydration, resetOfflineRuntimeState, setOfflineSyncUser } from '@/lib/offline';
import { clearAvatarUrlCache } from '@/lib/profiles';
import { clearSessionCache, setSessionCacheUser } from '@/lib/sessionCache';
import { clearStorageModeMemory } from '@/lib/storageMode';
import { resetCaptureRuntimeForIdentitySwitch } from '@/lib/transactionCapture';

export type ClientMode = 'guest' | 'account' | 'none';

let lastIdentityKey = '';

/**
 * Point every in-memory client identity at one mode.
 * Call on enter guest / leave guest / sign-in / sign-out before painting data.
 */
export function applyClientIdentity(mode: ClientMode, accountUserId?: string | null) {
  const key =
    mode === 'account' && accountUserId
      ? `account:${accountUserId}`
      : mode === 'guest'
        ? 'guest'
        : 'none';
  if (key === lastIdentityKey) return;
  const previousKey = lastIdentityKey;
  lastIdentityKey = key;

  clearSessionCache();
  clearOfflineHydration();
  resetOfflineRuntimeState();
  clearDeviceMemoryForAll();
  clearStorageModeMemory();
  void clearAvatarUrlCache();

  if (mode === 'guest') {
    setSessionCacheUser(GUEST_USER_ID);
    setInboxOwner(GUEST_USER_ID);
    setAppLockUser(GUEST_USER_ID);
    setOfflineSyncUser(null);
    resetCaptureRuntimeForIdentitySwitch(null, { clearNativeSpill: true });
    void wipeGuestInboxStorage();
    void import('@/lib/notifications').then((m) =>
      m.cancelAllLocalNotifications().catch(() => undefined)
    );
    return;
  }

  if (mode === 'account' && accountUserId) {
    // Only clear native spill when switching from a DIFFERENT account (never wipe own cold-start spill!).
    const switchingFromAnotherAccount =
      previousKey.startsWith('account:') && previousKey !== key;
    setSessionCacheUser(accountUserId);
    setInboxOwner(accountUserId);
    setAppLockUser(accountUserId);
    setOfflineSyncUser(accountUserId);
    resetCaptureRuntimeForIdentitySwitch(accountUserId, {
      clearNativeSpill: switchingFromAnotherAccount,
    });
    // Do NOT fire unawaited cancelAllLocalNotifications() here — hydrateNotificationSchedules
    // reconciles other users' schedules synchronously without wiping this user's daily reminder.
    return;
  }

  // Signed out ('none') — dismiss any queued confirmation dialogs so they never bleed onto Login.
  clearPendingConfirms();
  setSessionCacheUser(null);
  setInboxOwner(null);
  setAppLockUser(null);
  setOfflineSyncUser(null);
  resetCaptureRuntimeForIdentitySwitch(null, { clearNativeSpill: true });
  void import('@/lib/notifications').then((m) =>
    m.cancelAllLocalNotifications().catch(() => undefined)
  );
}

/** Force the next applyClientIdentity call to run even if the key matches. */
export function resetClientIdentityMarker() {
  lastIdentityKey = '';
}
