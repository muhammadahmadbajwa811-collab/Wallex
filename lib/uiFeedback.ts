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

function looksLikeError(title: string) {
  const t = title.toLowerCase();
  return (
    t.includes('error') ||
    t.includes('needed') ||
    t.includes('invalid') ||
    t.includes('could not') ||
    t.includes('failed') ||
    t.includes('required')
  );
}

/** Non-blocking toast. Success also lands in the account inbox (never guest). */
export function showMessage(title: string, message?: string) {
  emitToast(title, message);
  if (isGuest()) return;
  if (!looksLikeError(title)) {
    const owner = getInboxOwner();
    void addInboxNotification({
      title,
      body: message ?? '',
      kind: 'app',
      userId: owner ?? undefined,
    });
  }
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
