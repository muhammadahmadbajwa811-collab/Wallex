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
  /** Optional structured routing metadata (e.g. create_account preset). */
  actionData?: Record<string, string>;
  /** Owner who should see this row — prevents cross-mode bleed. */
  userId?: string;
};

const LEGACY_KEY = 'notification_inbox_v1';
const MAX_ITEMS = 80;

type Listener = () => void;
const listeners = new Set<Listener>();
let ownerId: string | null = null;
let opChain: Promise<void> = Promise.resolve();

function serializeInbox<T>(fn: () => Promise<T>): Promise<T> {
  const run = opChain.then(fn, fn);
  opChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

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

async function readAllForOwner(id: string | null): Promise<InboxNotification[]> {
  if (!id || isGuestUserId(id) || isGuest()) return [];
  try {
    const raw = await AsyncStorage.getItem(ownerKey(id));
    if (raw) {
      const parsed = JSON.parse(raw) as InboxNotification[];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => belongsToOwner(item, id));
    }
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

async function writeAllForOwner(id: string, items: InboxNotification[]) {
  // Abort if identity switched while waiting on AsyncStorage.
  if (ownerId !== id || isGuestUserId(id) || isGuest()) return;
  const scoped = items
    .filter((item) => belongsToOwner(item, id))
    .map((item) => ({ ...item, userId: id }))
    .slice(0, MAX_ITEMS);
  await AsyncStorage.setItem(ownerKey(id), JSON.stringify(scoped));
  notifyListeners();
}

export async function listInboxNotifications(): Promise<InboxNotification[]> {
  const id = ownerId;
  return readAllForOwner(id);
}

export async function getUnreadInboxCount(): Promise<number> {
  const id = ownerId;
  if (isGuest() || !id || isGuestUserId(id)) return 0;
  const items = await readAllForOwner(id);
  return items.filter((i) => !i.read).length;
}

export async function addInboxNotification(input: {
  id?: string;
  title: string;
  body: string;
  kind?: string;
  actionData?: Record<string, string>;
  createdAt?: string;
  userId?: string;
}): Promise<void> {
  return serializeInbox(async () => {
    if (isGuest()) return;
    const id = ownerId;
    if (!id || isGuestUserId(id)) return;
    if (input.userId && input.userId !== id) return;

    const title = input.title.trim() || 'Notification';
    const body = input.body.trim();
    const notifId = input.id?.trim() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const items = await readAllForOwner(id);
    if (items.some((i) => i.id === notifId)) return;
    const next: InboxNotification = {
      id: notifId,
      title,
      body,
      kind: input.kind,
      actionData: input.actionData,
      createdAt: input.createdAt || new Date().toISOString(),
      read: false,
      userId: id,
    };
    await writeAllForOwner(id, [next, ...items]);
  });
}

export async function markInboxRead(notifId: string): Promise<void> {
  return serializeInbox(async () => {
    const id = ownerId;
    if (isGuest() || !id || isGuestUserId(id)) return;
    const items = await readAllForOwner(id);
    let changed = false;
    const next = items.map((i) => {
      if (i.id !== notifId || i.read) return i;
      changed = true;
      return { ...i, read: true };
    });
    if (changed) await writeAllForOwner(id, next);
  });
}

export async function toggleInboxRead(notifId: string): Promise<boolean | null> {
  return serializeInbox(async () => {
    const id = ownerId;
    if (isGuest() || !id || isGuestUserId(id)) return null;
    const items = await readAllForOwner(id);
    let nextState: boolean | null = null;
    const next = items.map((i) => {
      if (i.id !== notifId) return i;
      nextState = !i.read;
      return { ...i, read: nextState };
    });
    if (nextState !== null) await writeAllForOwner(id, next);
    return nextState;
  });
}

export async function removeInboxNotification(notifId: string): Promise<InboxNotification | null> {
  return serializeInbox(async () => {
    const id = ownerId;
    if (isGuest() || !id || isGuestUserId(id)) return null;
    const items = await readAllForOwner(id);
    const removed = items.find((i) => i.id === notifId) ?? null;
    if (!removed) return null;
    await writeAllForOwner(
      id,
      items.filter((i) => i.id !== notifId)
    );
    return removed;
  });
}

export async function restoreInboxNotification(item: InboxNotification): Promise<void> {
  return serializeInbox(async () => {
    const id = ownerId;
    if (isGuest() || !id || isGuestUserId(id)) return;
    if (item.userId && item.userId !== id) return;
    const items = await readAllForOwner(id);
    if (items.some((i) => i.id === item.id)) return;
    await writeAllForOwner(id, [{ ...item, userId: id }, ...items]);
  });
}

export async function markAllInboxRead(): Promise<void> {
  return serializeInbox(async () => {
    const id = ownerId;
    if (isGuest() || !id || isGuestUserId(id)) return;
    const items = await readAllForOwner(id);
    if (items.every((i) => i.read)) return;
    await writeAllForOwner(
      id,
      items.map((i) => ({ ...i, read: true }))
    );
  });
}

export async function clearInbox(): Promise<void> {
  return serializeInbox(async () => {
    const id = ownerId;
    if (isGuest() || !id || isGuestUserId(id)) {
      notifyListeners();
      return;
    }
    await writeAllForOwner(id, []);
  });
}

/** Drop any leftover guest inbox file (should stay unused). */
export async function wipeGuestInboxStorage(): Promise<void> {
  await AsyncStorage.removeItem(ownerKey(GUEST_USER_ID)).catch(() => undefined);
  notifyListeners();
}

let listening = false;

function extractStringRecord(data: unknown): Record<string, string> | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (typeof v === 'string' && v.length > 0) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function eventUserId(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const uid = (data as { userId?: unknown }).userId;
  return typeof uid === 'string' && uid.length > 0 ? uid : null;
}

function kindFromData(data: unknown): string {
  if (!data || typeof data !== 'object') return 'reminder';
  const action = (data as { action?: unknown }).action;
  if (action === 'create_account' || action === 'balance_checks') return 'bank';
  if (action === 'loan') return 'loan';
  if (action === 'subscription') return 'subscription';
  if (action === 'daily') return 'daily';
  return 'reminder';
}

/** Capture delivered notifications into the in-app inbox. Safe to call once at app start. */
export function startNotificationInboxListener() {
  if (listening || Platform.OS === 'web') return;
  listening = true;
  try {
    addNotificationReceivedListener((event) => {
      if (!ownerId || isGuestUserId(ownerId) || isGuest()) return;
      const rawData = event.request.content.data;
      const dataUid = eventUserId(rawData);
      if (!dataUid || dataUid !== ownerId) return;
      const content = event.request.content;
      void addInboxNotification({
        id: event.request.identifier || undefined,
        title: String(content.title ?? 'Notification'),
        body: String(content.body ?? ''),
        kind: kindFromData(rawData),
        actionData: extractStringRecord(rawData),
        userId: ownerId,
      });
    });

    addNotificationResponseReceivedListener((event) => {
      if (!ownerId || isGuestUserId(ownerId) || isGuest()) return;
      const rawData = event.notification.request.content.data;
      const dataUid = eventUserId(rawData);
      if (!dataUid || dataUid !== ownerId) return;
      const content = event.notification.request.content;
      const id = event.notification.request.identifier;
      void addInboxNotification({
        id: id || undefined,
        title: String(content.title ?? 'Notification'),
        body: String(content.body ?? ''),
        kind: kindFromData(rawData),
        actionData: extractStringRecord(rawData),
        userId: ownerId,
      }).then(() => {
        if (id) void markInboxRead(id);
      });
    });
  } catch {
    listening = false;
  }
}
