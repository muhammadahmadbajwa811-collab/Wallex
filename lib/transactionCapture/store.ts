import AsyncStorage from '@react-native-async-storage/async-storage';

import { isGuest, isGuestUserId } from '@/lib/guest';
import { getSessionCacheUser } from '@/lib/sessionCache';
import { matchesCrossChannelSignature } from './dedupe';
import type {
  CaptureDiagnosticEvent,
  CaptureQueueItem,
  CaptureSourceChannel,
  ParsedDirection,
} from './types';

export type { CaptureDiagnosticEvent, CaptureQueueItem };

const QUEUE_BASE = 'wallex_capture_queue_v2';
const LEGACY_QUEUE_BASE = 'tx_capture_queue_v1';
const DIAG_BASE = 'wallex_capture_diag_v2';
const MAX_QUEUE = 200;
const MAX_DIAG = 40;
const SELF_TRANSFER_WINDOW_MS = 4 * 60 * 1000;

type Listener = () => void;
const listeners = new Set<Listener>();

let memoryQueue: CaptureQueueItem[] | null = null;
let memoryOwner: string | null = null;
let diagMemory: CaptureDiagnosticEvent[] | null = null;
let diagOwner: string | null = null;
let writeChain: Promise<void> = Promise.resolve();

function emit() {
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeCaptureQueue(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function resolveOwner(explicitUserId?: string | null): string | null {
  if (explicitUserId) {
    return isGuestUserId(explicitUserId) ? null : explicitUserId;
  }
  if (isGuest()) return null;
  const id = getSessionCacheUser();
  if (!id || isGuestUserId(id)) return null;
  return id;
}

function queueKey(owner: string) {
  return `${QUEUE_BASE}:${owner}`;
}

function diagKey(owner: string) {
  return `${DIAG_BASE}:${owner}`;
}

function enqueueDiskWrite(task: () => Promise<void>): Promise<void> {
  const run = writeChain.then(task);
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function readQueueFromDisk(owner: string): Promise<CaptureQueueItem[]> {
  try {
    const raw = await AsyncStorage.getItem(queueKey(owner));
    if (raw) {
      const parsed = JSON.parse(raw) as CaptureQueueItem[];
      return Array.isArray(parsed) ? parsed : [];
    }
    const legacyRaw =
      (await AsyncStorage.getItem(`${LEGACY_QUEUE_BASE}:${owner}`)) ??
      (await AsyncStorage.getItem(LEGACY_QUEUE_BASE));
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as Partial<CaptureQueueItem>[];
      const migrated: CaptureQueueItem[] = Array.isArray(parsed)
        ? parsed
            .filter((r) => r && typeof r.id === 'string' && r.parsed)
            .map((r) => ({
              id: r.id!,
              fingerprint: r.fingerprint || r.id!,
              postTime:
                typeof r.postTime === 'number' && r.postTime > 0
                  ? r.postTime
                  : r.createdAt
                    ? Date.parse(r.createdAt) || Date.now()
                    : Date.now(),
              createdAt: r.createdAt || new Date().toISOString(),
              packageName: r.packageName || '',
              sourceChannel: r.sourceChannel ?? 'bank_app',
              title: r.title || '',
              body: r.body || '',
              parsed: {
                ...r.parsed!,
                reportedBalance: r.parsed?.reportedBalance ?? null,
                feeAmount: r.parsed?.feeAmount ?? null,
                currency: r.parsed?.currency ?? null,
                rail: r.parsed?.rail ?? 'unknown',
                reasons: Array.isArray(r.parsed?.reasons) ? r.parsed.reasons : [],
              },
              status: r.status ?? 'pending',
              expenseId: r.expenseId,
            }))
            .slice(0, MAX_QUEUE)
        : [];
      await AsyncStorage.setItem(queueKey(owner), JSON.stringify(migrated));
      await AsyncStorage.multiRemove([`${LEGACY_QUEUE_BASE}:${owner}`, LEGACY_QUEUE_BASE]);
      return migrated;
    }
    return [];
  } catch {
    return [];
  }
}

async function hydrateQueue(explicitUserId?: string | null): Promise<CaptureQueueItem[]> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return [];
  if (memoryQueue && memoryOwner === owner) return memoryQueue;
  const rows = await readQueueFromDisk(owner);
  memoryQueue = rows;
  memoryOwner = owner;
  return memoryQueue;
}

async function saveQueue(owner: string, rows: CaptureQueueItem[]): Promise<void> {
  const trimmed = rows.slice(0, MAX_QUEUE);
  memoryQueue = trimmed;
  memoryOwner = owner;
  emit();
  await enqueueDiskWrite(() =>
    AsyncStorage.setItem(queueKey(owner), JSON.stringify(trimmed))
  );
}

export async function listCaptureQueue(
  explicitUserId?: string | null
): Promise<CaptureQueueItem[]> {
  return [...(await hydrateQueue(explicitUserId))];
}

export async function getCaptureItem(
  id: string,
  explicitUserId?: string | null
): Promise<CaptureQueueItem | null> {
  const all = await hydrateQueue(explicitUserId);
  return all.find((i) => i.id === id) ?? null;
}

export async function listPendingCapture(
  explicitUserId?: string | null
): Promise<CaptureQueueItem[]> {
  const all = await hydrateQueue(explicitUserId);
  return all.filter((i) => i.status === 'pending');
}

export function peekPendingCapture(explicitUserId?: string | null): CaptureQueueItem[] | null {
  const owner = resolveOwner(explicitUserId);
  if (!owner || !memoryQueue || memoryOwner !== owner) return null;
  return memoryQueue.filter((i) => i.status === 'pending');
}

export function peekPendingCaptureCount(explicitUserId?: string | null): number {
  return peekPendingCapture(explicitUserId)?.length ?? 0;
}

/**
 * Insert a new capture item, NEVER resurrecting an already confirmed/auto_saved/dismissed item.
 */
export async function upsertCaptureItem(
  item: Omit<CaptureQueueItem, 'createdAt' | 'status'> & {
    status?: CaptureQueueItem['status'];
  },
  explicitUserId?: string | null
): Promise<{ item: CaptureQueueItem; inserted: boolean }> {
  const owner = resolveOwner(explicitUserId);
  const createdAt = new Date(item.postTime || Date.now()).toISOString();
  const baseRow: CaptureQueueItem = {
    ...item,
    createdAt,
    status: item.status ?? 'pending',
  };
  if (!owner) return { item: baseRow, inserted: false };

  const all = [...(await hydrateQueue(owner))];
  const existingIdx = all.findIndex(
    (i) => i.id === item.id || i.fingerprint === item.fingerprint
  );
  if (existingIdx >= 0) {
    const existing = all[existingIdx]!;
    if (existing.status !== 'pending') {
      return { item: existing, inserted: false };
    }
    const merged: CaptureQueueItem = {
      ...existing,
      ...baseRow,
      id: existing.id,
      createdAt: existing.createdAt,
    };
    all[existingIdx] = merged;
    await saveQueue(owner, all);
    return { item: merged, inserted: false };
  }

  all.unshift(baseRow);
  await saveQueue(owner, all);
  return { item: baseRow, inserted: true };
}

export async function updateCaptureItem(
  id: string,
  patch: Partial<CaptureQueueItem>,
  explicitUserId?: string | null
): Promise<CaptureQueueItem | null> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return null;
  const all = [...(await hydrateQueue(owner))];
  const idx = all.findIndex((i) => i.id === id);
  if (idx < 0) return null;
  all[idx] = { ...all[idx]!, ...patch, id };
  await saveQueue(owner, all);
  return all[idx]!;
}

/**
 * Find an existing queue item representing the EXACT SAME transaction that already arrived
 * via another channel (Bank App vs SMS vs Gmail) or with the exact same bank reference / TID.
 */
export async function findCrossChannelDuplicate(
  candidate: {
    id: string;
    txRef?: string | null;
    bankId: string | null;
    sourceChannel: CaptureSourceChannel;
    amount: number | null;
    direction: ParsedDirection;
    postTime: number;
  },
  explicitUserId?: string | null
): Promise<{ item: CaptureQueueItem; reason: 'tx_ref' | 'cross_channel' } | null> {
  const all = await hydrateQueue(explicitUserId);
  for (const row of all) {
    if (row.id === candidate.id) continue;
    if (row.status === 'dismissed') continue;
    const hit = matchesCrossChannelSignature(candidate, {
      txRef: row.parsed.txRef,
      bankId: row.parsed.bankId,
      sourceChannel: row.sourceChannel ?? row.parsed.sourceChannel ?? 'bank_app',
      amount: row.parsed.amount,
      direction: row.parsed.direction,
      postTime: row.postTime,
    });
    if (hit) {
      return { item: row, reason: hit };
    }
  }
  return null;
}

/**
 * Look for an opposite-direction capture from a different bank for the exact same amount
 * within ±4 minutes — works even across different channels (e.g. Bank App + SMS/Gmail).
 */
export async function findOppositeBankMatch(
  candidate: {
    amount: number | null;
    direction: string;
    bankId: string | null;
    packageName?: string | null;
    postTime: number;
    id: string;
  },
  explicitUserId?: string | null
): Promise<CaptureQueueItem | null> {
  if (!candidate.amount || candidate.amount <= 0) return null;
  if (candidate.direction !== 'expense' && candidate.direction !== 'income') return null;
  const wantDir = candidate.direction === 'expense' ? 'income' : 'expense';
  const all = await hydrateQueue(explicitUserId);
  for (const row of all) {
    if (row.id === candidate.id) continue;
    if (row.status === 'dismissed') continue;
    if (row.pairedItemId) continue;
    if (row.parsed.direction !== wantDir) continue;
    if (row.parsed.amount == null || Math.abs(row.parsed.amount - candidate.amount) > 0.01) {
      continue;
    }
    // Must be two DIFFERENT banks (or distinct packages when bankId is unknown).
    if (candidate.bankId && row.parsed.bankId) {
      if (candidate.bankId === row.parsed.bankId) continue;
    } else if (
      candidate.packageName &&
      row.packageName &&
      candidate.packageName.toLowerCase() === row.packageName.toLowerCase()
    ) {
      continue;
    }
    if (Math.abs(row.postTime - candidate.postTime) <= SELF_TRANSFER_WINDOW_MS) {
      return row;
    }
  }
  return null;
}

export async function clearCaptureHistory(explicitUserId?: string | null): Promise<void> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return;
  const all = await hydrateQueue(owner);
  const kept = all.filter((i) => i.status === 'pending' || i.status === 'auto_saved');
  await saveQueue(owner, kept);
}

export async function clearAutoSavedHistory(explicitUserId?: string | null): Promise<void> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return;
  const all = await hydrateQueue(owner);
  const kept = all.filter((i) => i.status !== 'auto_saved');
  await saveQueue(owner, kept);
}

export async function clearCaptureQueue(explicitUserId?: string | null): Promise<void> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return;
  await saveQueue(owner, []);
  diagMemory = [];
  diagOwner = owner;
  await enqueueDiskWrite(() =>
    AsyncStorage.multiRemove([
      diagKey(owner),
      `${LEGACY_QUEUE_BASE}:${owner}`,
      LEGACY_QUEUE_BASE,
    ])
  );
}

export async function appendCaptureDiagnostic(
  event: Omit<CaptureDiagnosticEvent, 'id' | 'at'>,
  explicitUserId?: string | null
): Promise<void> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return;
  const list = await listCaptureDiagnostics(owner);
  const row: CaptureDiagnosticEvent = {
    ...event,
    id: `diag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
  };
  const next = [row, ...list].slice(0, MAX_DIAG);
  diagMemory = next;
  diagOwner = owner;
  emit();
  await enqueueDiskWrite(() => AsyncStorage.setItem(diagKey(owner), JSON.stringify(next)));
}

export async function listCaptureDiagnostics(
  explicitUserId?: string | null
): Promise<CaptureDiagnosticEvent[]> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return [];
  if (diagMemory && diagOwner === owner) return [...diagMemory];
  try {
    const raw = await AsyncStorage.getItem(diagKey(owner));
    const parsed = raw ? (JSON.parse(raw) as CaptureDiagnosticEvent[]) : [];
    diagMemory = Array.isArray(parsed) ? parsed : [];
  } catch {
    diagMemory = [];
  }
  diagOwner = owner;
  return [...diagMemory];
}

export async function clearCaptureDiagnostics(explicitUserId?: string | null): Promise<void> {
  const owner = resolveOwner(explicitUserId);
  if (!owner) return;
  diagMemory = [];
  diagOwner = owner;
  emit();
  await enqueueDiskWrite(() => AsyncStorage.removeItem(diagKey(owner)));
}

export function invalidateCaptureQueueMemory(): void {
  memoryQueue = null;
  memoryOwner = null;
  diagMemory = null;
  diagOwner = null;
  emit();
}
