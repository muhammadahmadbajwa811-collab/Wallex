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

let memoryQueue: CaptureQueueItem[] | null = null;
let memoryOwner: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let writeChain: Promise<void> = Promise.resolve();

function emit() {
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      // ignore
    }
  });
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

function ensureOwnerMemory(): CaptureQueueItem[] {
  const id = ownerId();
  if (memoryQueue && memoryOwner === id) return memoryQueue;
  memoryQueue = [];
  memoryOwner = id;
  return memoryQueue;
}

async function readQueueFromDisk(): Promise<CaptureQueueItem[]> {
  const key = queueKey();
  if (!key) return [];
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as CaptureQueueItem[];
      return Array.isArray(parsed) ? parsed : [];
    }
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

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const key = queueKey();
    const snapshot = memoryQueue ? memoryQueue.slice(0, 200) : [];
    if (!key) return;
    writeChain = writeChain
      .then(() => AsyncStorage.setItem(key, JSON.stringify(snapshot)))
      .catch(() => undefined);
  }, 120);
}

async function hydrateQueue(): Promise<CaptureQueueItem[]> {
  const id = ownerId();
  if (memoryQueue && memoryOwner === id) return memoryQueue;
  const rows = await readQueueFromDisk();
  memoryQueue = rows;
  memoryOwner = id;
  return memoryQueue;
}

export async function listCaptureQueue(): Promise<CaptureQueueItem[]> {
  return hydrateQueue();
}

export async function listPendingCapture(): Promise<CaptureQueueItem[]> {
  const all = await hydrateQueue();
  return all.filter((i) => i.status === 'pending');
}

/** Sync peek for UI when memory is warm — avoids LoadingView flash. */
export function peekPendingCapture(): CaptureQueueItem[] | null {
  const id = ownerId();
  if (!memoryQueue || memoryOwner !== id) return null;
  return memoryQueue.filter((i) => i.status === 'pending');
}

export async function upsertCaptureItem(
  item: Omit<CaptureQueueItem, 'createdAt' | 'status'> & {
    status?: CaptureQueueItem['status'];
  }
): Promise<CaptureQueueItem> {
  const all = await hydrateQueue();
  const existing = all.findIndex((i) => i.id === item.id);
  const row: CaptureQueueItem = {
    ...item,
    createdAt: existing >= 0 ? all[existing]!.createdAt : new Date().toISOString(),
    status: item.status ?? 'pending',
  };
  if (existing >= 0) all[existing] = row;
  else all.unshift(row);
  memoryQueue = all.slice(0, 200);
  memoryOwner = ownerId();
  emit();
  schedulePersist();
  return row;
}

export async function updateCaptureItem(
  id: string,
  patch: Partial<CaptureQueueItem>
): Promise<CaptureQueueItem | null> {
  const all = await hydrateQueue();
  const idx = all.findIndex((i) => i.id === id);
  if (idx < 0) return null;
  all[idx] = { ...all[idx]!, ...patch, id };
  memoryQueue = all;
  memoryOwner = ownerId();
  emit();
  schedulePersist();
  return all[idx]!;
}

export async function clearCaptureQueue(): Promise<void> {
  ensureOwnerMemory();
  memoryQueue = [];
  memoryOwner = ownerId();
  emit();
  const key = queueKey();
  if (key) {
    writeChain = writeChain
      .then(() => AsyncStorage.setItem(key, '[]'))
      .catch(() => undefined);
  }
}

export function invalidateCaptureQueueMemory() {
  memoryQueue = null;
  memoryOwner = null;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}
