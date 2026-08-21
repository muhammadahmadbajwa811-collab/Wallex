import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
} from 'expo-notifications/build/NotificationsEmitter';
import { Platform } from 'react-native';

import { GUEST_USER_ID, isGuestUserId } from '@/lib/guest';

export type InboxNotification = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
  kind?: string;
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

export function setInboxOwner(userId: string | null) {
  if (ownerId === userId) return;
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

async function readAll(): Promise<InboxNotification[]> {
  const id = ownerId;
  if (!id) return [];
  try {
    const raw = await AsyncStorage.getItem(ownerKey(id));
    if (raw) {
      const parsed = JSON.parse(raw) as InboxNotification[];
      return Array.isArray(parsed) ? parsed : [];
    }
    // Logged-in users keep their old unscoped inbox once. Guest never inherits it.
    if (!isGuestUserId(id)) {
      const legacy = await AsyncStorage.getItem(LEGACY_KEY);
      if (legacy) {
        await AsyncStorage.setItem(ownerKey(id), legacy);
        await AsyncStorage.removeItem(LEGACY_KEY);
        const parsed = JSON.parse(legacy) as InboxNotification[];
        return Array.isArray(parsed) ? parsed : [];
      }
    }
    return [];
  } catch {
    return [];
  }
}

async function writeAll(items: InboxNotification[]) {
  const id = ownerId;
  if (!id) return;
  await AsyncStorage.setItem(ownerKey(id), JSON.stringify(items.slice(0, MAX_ITEMS)));
  notifyListeners();
}

export async function listInboxNotifications(): Promise<InboxNotification[]> {
  return readAll();
}

export async function getUnreadInboxCount(): Promise<number> {
  const items = await readAll();
  return items.filter((i) => !i.read).length;
}

export async function addInboxNotification(input: {
  id?: string;
  title: string;
  body: string;
  kind?: string;
  createdAt?: string;
}): Promise<void> {
  if (!ownerId) return;
  const title = input.title.trim() || 'Notification';
  const body = input.body.trim();
  const id = input.id?.trim() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const items = await readAll();
  if (items.some((i) => i.id === id)) return;
  const next: InboxNotification = {
    id,
    title,
    body,
    kind: input.kind,
    createdAt: input.createdAt || new Date().toISOString(),
    read: false,
  };
  await writeAll([next, ...items]);
}

export async function markInboxRead(id: string): Promise<void> {
  const items = await readAll();
  let changed = false;
  const next = items.map((i) => {
    if (i.id !== id || i.read) return i;
    changed = true;
    return { ...i, read: true };
  });
  if (changed) await writeAll(next);
}

export async function markAllInboxRead(): Promise<void> {
  const items = await readAll();
  if (items.every((i) => i.read)) return;
  await writeAll(items.map((i) => ({ ...i, read: true })));
}

export async function clearInbox(): Promise<void> {
  await writeAll([]);
}

let listening = false;

/** Capture delivered notifications into the in-app inbox. Safe to call once at app start. */
export function startNotificationInboxListener() {
  if (listening || Platform.OS === 'web') return;
  listening = true;
  try {
    addNotificationReceivedListener((event) => {
      if (!ownerId || ownerId === GUEST_USER_ID) return;
      const content = event.request.content;
      void addInboxNotification({
        id: event.request.identifier || undefined,
        title: String(content.title ?? 'Notification'),
        body: String(content.body ?? ''),
        kind: 'received',
      });
    });

    addNotificationResponseReceivedListener((event) => {
      if (!ownerId || ownerId === GUEST_USER_ID) return;
      const content = event.notification.request.content;
      const id = event.notification.request.identifier;
      void addInboxNotification({
        id: id || undefined,
        title: String(content.title ?? 'Notification'),
        body: String(content.body ?? ''),
        kind: 'opened',
      }).then(() => {
        if (id) void markInboxRead(id);
      });
    });
  } catch {
    listening = false;
  }
}
