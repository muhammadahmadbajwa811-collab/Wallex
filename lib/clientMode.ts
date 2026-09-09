import { GUEST_USER_ID } from '@/lib/guest';
import { setAppLockUser } from '@/lib/appLock';
import { setInboxOwner, wipeGuestInboxStorage } from '@/lib/notificationInbox';
import { clearOfflineHydration, setOfflineSyncUser } from '@/lib/offline';
import { clearSessionCache, setSessionCacheUser } from '@/lib/sessionCache';
import { clearDeviceGuestMemory } from '@/lib/deviceLedger';

export type ClientMode = 'guest' | 'account' | 'none';

let lastIdentityKey = '';

/**
 * Point every in-memory client identity at one mode.
 * Call on enter guest / leave guest / sign-in / sign-out before painting data.
 * No-ops when the identity is already active (avoids wiping caches on re-renders).
 */
export function applyClientIdentity(mode: ClientMode, accountUserId?: string | null) {
  const key =
    mode === 'account' && accountUserId
      ? `account:${accountUserId}`
      : mode === 'guest'
        ? 'guest'
        : 'none';
  if (key === lastIdentityKey) return;
  lastIdentityKey = key;

  clearSessionCache();
  clearOfflineHydration();
  clearDeviceGuestMemory();

  if (mode === 'guest') {
    setSessionCacheUser(GUEST_USER_ID);
    setInboxOwner(GUEST_USER_ID);
    setAppLockUser(GUEST_USER_ID);
    setOfflineSyncUser(null);
    // Guest must not keep firing account reminders or show account inbox rows.
    void wipeGuestInboxStorage();
    void import('@/lib/notifications').then((m) =>
      m.cancelAllLocalNotifications().catch(() => undefined)
    );
    return;
  }

  if (mode === 'account' && accountUserId) {
    setSessionCacheUser(accountUserId);
    setInboxOwner(accountUserId);
    setAppLockUser(accountUserId);
    setOfflineSyncUser(accountUserId);
    // Drop any previous account's armed reminders until Home re-hydrates this user.
    void import('@/lib/notifications').then((m) =>
      m.cancelAllLocalNotifications().catch(() => undefined)
    );
    return;
  }

  setSessionCacheUser(null);
  setInboxOwner(null);
  setAppLockUser(null);
  setOfflineSyncUser(null);
  void import('@/lib/notifications').then((m) =>
    m.cancelAllLocalNotifications().catch(() => undefined)
  );
}

/** Force the next applyClientIdentity call to run even if the key matches. */
export function resetClientIdentityMarker() {
  lastIdentityKey = '';
}
