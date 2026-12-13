import { router, type Href } from 'expo-router';

import { requestConfirm } from '@/lib/confirmDialog';
import { isGuest } from '@/lib/guest';
import { addInboxNotification, getInboxOwner } from '@/lib/notificationInbox';
import { emitToast } from '@/lib/toast';

/** Normalize expo-router search params (web often returns string[]). */
export function paramString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  if (typeof value === 'string' && value.length > 0) return value;
  return undefined;
}

/**
 * Non-blocking in-app toast.
 * Routine toasts ("Saved", "Backed up") stay transient and do NOT clutter the
 * Notifications inbox unless the caller explicitly passes `{ persist: true }`.
 */
export function showMessage(
  title: string,
  message?: string,
  opts?: { persist?: boolean; kind?: string }
) {
  emitToast(title, message);
  if (!opts?.persist || isGuest()) return;
  const owner = getInboxOwner();
  if (!owner) return;
  void addInboxNotification({
    title,
    body: message ?? '',
    kind: opts.kind ?? 'reminder',
    userId: owner,
  });
}

export function confirmAction(
  title: string,
  message: string,
  options?: { confirmLabel?: string; cancelLabel?: string; destructive?: boolean }
): Promise<boolean> {
  return requestConfirm(title, message, options);
}

/** Prefer back when possible; otherwise land on home (deep links / web). */
export function safeGoBack(fallback: string = '/(tabs)') {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace((fallback || '/(tabs)') as Href);
}
