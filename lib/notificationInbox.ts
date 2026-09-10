import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
} from 'expo-notifications/build/NotificationsEmitter';
import { Platform } from 'react-native';

import { GUEST_USER_ID, isGuest, isGuestUserId } from '@/lib/guest';

export type InboxNotification = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
  kind?: string;
  /** Owner who should see this row — prevents cross-mode bleed. */
  userId?: string;
};

const LEGACY_KEY = 'notification_inbox_v1';
const MAX_ITEMS = 80;

type Listener = () => void;
const listeners = new Set<Listener>();
let ownerId: string | null = null;

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function getInboxOwner(): string | null {
  return ownerId;
}

export function setInboxOwner(userId: string | null) {
  if (ownerId === userId) {
    notifyListeners();
    return;
  }
  ownerId = userId;
  notifyListeners();
}

export function subscribeInbox(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function ownerKey(id: string) {
  return `${LEGACY_KEY}:${id}`;
}

function belongsToOwner(item: InboxNotification, id: string): boolean {
  return item.userId === id;
}

async function readAll(): Promise<InboxNotification[]> {
  const id = ownerId;
  // Guest mode never shares the account inbox — always empty.
  if (!id || isGuestUserId(id) || isGuest()) return [];
  try {
    const raw = await AsyncStorage.getItem(ownerKey(id));
    if (raw) {
      const parsed = JSON.parse(raw) as InboxNotification[];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => belongsToOwner(item, id));
    }
    // One-time: claim old unscoped inbox for this account only (never for guest).
    const legacy = await AsyncStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as InboxNotification[];
      const rows = Array.isArray(parsed)
        ? parsed.map((item) => ({ ...item, userId: id }))
        : [];
      await AsyncStorage.setItem(ownerKey(id), JSON.stringify(rows.slice(0, MAX_ITEMS)));
      await AsyncStorage.removeItem(LEGACY_KEY);
      return rows;
    }
    return [];
  } catch {
    return [];
  }
}

async function writeAll(items: InboxNotification[]) {
  const id = ownerId;
  if (!id || isGuestUserId(id) || isGuest()) return;
  const scoped = items
    .filter((item) => belongsToOwner(item, id))
    .map((item) => ({ ...item, userId: id }))
    .slice(0, MAX_ITEMS);
  await AsyncStorage.setItem(ownerKey(id), JSON.stringify(scoped));
  notifyListeners();
}

export async function listInboxNotifications(): Promise<InboxNotification[]> {
  return readAll();
}

export async function getUnreadInboxCount(): Promise<number> {
  if (isGuest() || !ownerId || isGuestUserId(ownerId)) return 0;
  const items = await readAll();
  return items.filter((i) => !i.read).length;
}

export async function addInboxNotification(input: {
  id?: string;
  title: string;
  body: string;
  kind?: string;
  createdAt?: string;
  userId?: string;
}): Promise<void> {
  if (isGuest()) return;
  const id = ownerId;
  if (!id || isGuestUserId(id)) return;
  // Reject writes meant for another account / guest.
  if (input.userId && input.userId !== id) return;

  const title = input.title.trim() || 'Notification';
  const body = input.body.trim();
  const notifId = input.id?.trim() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const items = await readAll();
  if (items.some((i) => i.id === notifId)) return;
  const next: InboxNotification = {
    id: notifId,
    title,
    body,
    kind: input.kind,
    createdAt: input.createdAt || new Date().toISOString(),
    read: false,
    userId: id,
  };
  await writeAll([next, ...items]);
}

export async function markInboxRead(id: string): Promise<void> {
  if (isGuest()) return;
  const items = await readAll();
  let changed = false;
  const next = items.map((i) => {
    if (i.id !== id || i.read) return i;
    changed = true;
    return { ...i, read: true };
  });
  if (changed) await writeAll(next);
}

export async function removeInboxNotification(id: string): Promise<InboxNotification | null> {
  if (isGuest()) return null;
  const items = await readAll();
  const removed = items.find((i) => i.id === id) ?? null;
  if (!removed) return null;
  await writeAll(items.filter((i) => i.id !== id));
  return removed;
}

export async function restoreInboxNotification(item: InboxNotification): Promise<void> {
  if (isGuest()) return;
  const id = ownerId;
  if (!id || isGuestUserId(id)) return;
  if (item.userId && item.userId !== id) return;
  const items = await readAll();
  if (items.some((i) => i.id === item.id)) return;
  await writeAll([{ ...item, userId: id }, ...items]);
}

export async function markAllInboxRead(): Promise<void> {
  if (isGuest()) return;
  const items = await readAll();
  if (items.every((i) => i.read)) return;
  await writeAll(items.map((i) => ({ ...i, read: true })));
}

export async function clearInbox(): Promise<void> {
  if (isGuest() || !ownerId || isGuestUserId(ownerId)) {
    notifyListeners();
    return;
  }
  await writeAll([]);
}

/** Drop any leftover guest inbox file (should stay unused). */
export async function wipeGuestInboxStorage(): Promise<void> {
  await AsyncStorage.removeItem(ownerKey(GUEST_USER_ID)).catch(() => undefined);
  notifyListeners();
}

let listening = false;

function eventUserId(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const uid = (data as { userId?: unknown }).userId;
  return typeof uid === 'string' && uid.length > 0 ? uid : null;
}

/** Capture delivered notifications into the in-app inbox. Safe to call once at app start. */
export function startNotificationInboxListener() {
  if (listening || Platform.OS === 'web') return;
  listening = true;
  try {
    addNotificationReceivedListener((event) => {
      if (!ownerId || isGuestUserId(ownerId) || isGuest()) return;
      const dataUid = eventUserId(event.request.content.data);
      // Require a matching userId so orphan/legacy schedules never land in the wrong inbox.
      if (!dataUid || dataUid !== ownerId) return;
      const content = event.request.content;
      void addInboxNotification({
        id: event.request.identifier || undefined,
        title: String(content.title ?? 'Notification'),
        body: String(content.body ?? ''),
        kind: 'received',
        userId: ownerId,
      });
    });

    addNotificationResponseReceivedListener((event) => {
      if (!ownerId || isGuestUserId(ownerId) || isGuest()) return;
      const dataUid = eventUserId(event.notification.request.content.data);
      if (!dataUid || dataUid !== ownerId) return;
      const content = event.notification.request.content;
      const id = event.notification.request.identifier;
      void addInboxNotification({
        id: id || undefined,
        title: String(content.title ?? 'Notification'),
        body: String(content.body ?? ''),
        kind: 'opened',
        userId: ownerId,
      }).then(() => {
        if (id) void markInboxRead(id);
      });
    });
  } catch {
    listening = false;
  }
}
