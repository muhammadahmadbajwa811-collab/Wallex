import AsyncStorage from '@react-native-async-storage/async-storage';

import { GUEST_USER_ID, isGuest, isGuestUserId } from '@/lib/guest';
import { getSessionCacheUser } from '@/lib/sessionCache';
import type { ParsedNotification } from '@/lib/transactionCapture/parser';

const QUEUE_BASE = 'tx_capture_queue_v1';

export type CaptureQueueItem = {
  id: string;
  createdAt: string;
  packageName: string;
  title: string;
  body: string;
  parsed: ParsedNotification;
  status: 'pending' | 'confirmed' | 'dismissed' | 'auto_saved';
  expenseId?: string;
};

type Listener = () => void;
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((l) => l());
}

export function subscribeCaptureQueue(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function ownerId(): string | null {
  if (isGuest()) return GUEST_USER_ID;
  const id = getSessionCacheUser();
  if (!id || isGuestUserId(id)) return null;
  return id;
}

function queueKey(): string | null {
  const id = ownerId();
  return id ? `${QUEUE_BASE}:${id}` : null;
}

async function readQueue(): Promise<CaptureQueueItem[]> {
  const key = queueKey();
  if (!key) return [];
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as CaptureQueueItem[];
      return Array.isArray(parsed) ? parsed : [];
    }
    // One-time: claim legacy unscoped queue for this owner only.
    const legacy = await AsyncStorage.getItem(QUEUE_BASE);
    if (legacy && !isGuest()) {
      const parsed = JSON.parse(legacy) as CaptureQueueItem[];
      const rows = Array.isArray(parsed) ? parsed : [];
      await AsyncStorage.setItem(key, JSON.stringify(rows.slice(0, 200)));
      await AsyncStorage.removeItem(QUEUE_BASE);
      return rows;
    }
    return [];
  } catch {
    return [];
  }
}

async function writeQueue(items: CaptureQueueItem[]) {
  const key = queueKey();
  if (!key) return;
  await AsyncStorage.setItem(key, JSON.stringify(items.slice(0, 200)));
  emit();
}

export async function listCaptureQueue(): Promise<CaptureQueueItem[]> {
  return readQueue();
}

export async function listPendingCapture(): Promise<CaptureQueueItem[]> {
  const all = await readQueue();
  return all.filter((i) => i.status === 'pending');
}

export async function upsertCaptureItem(
  item: Omit<CaptureQueueItem, 'createdAt' | 'status'> & {
    status?: CaptureQueueItem['status'];
  }
): Promise<CaptureQueueItem> {
  const all = await readQueue();
  const existing = all.findIndex((i) => i.id === item.id);
  const row: CaptureQueueItem = {
    ...item,
    createdAt: existing >= 0 ? all[existing]!.createdAt : new Date().toISOString(),
    status: item.status ?? 'pending',
  };
  if (existing >= 0) all[existing] = row;
  else all.unshift(row);
  await writeQueue(all);
  return row;
}

export async function updateCaptureItem(
  id: string,
  patch: Partial<CaptureQueueItem>
): Promise<CaptureQueueItem | null> {
  const all = await readQueue();
  const idx = all.findIndex((i) => i.id === id);
  if (idx < 0) return null;
  all[idx] = { ...all[idx]!, ...patch, id };
  await writeQueue(all);
  return all[idx]!;
}

export async function clearCaptureQueue(): Promise<void> {
  await writeQueue([]);
}
