import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ParsedDirection } from './types';

const SEEN_BASE = 'wallex_capture_seen_v2';
const MAX_SEEN = 500;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BUCKET_MS = 2 * 60 * 1000; // 2-minute deduplication window for OEM re-posts
const SBN_DEDUPE_WINDOW_MS = 2 * 60 * 1000;

type SeenEntry = {
  fp: string;
  sbnKey?: string;
  amount?: number | null;
  direction?: ParsedDirection;
  at: number;
};

let seenMemory: SeenEntry[] | null = null;
let seenOwner: string | null = null;
let writeChain: Promise<void> = Promise.resolve();

function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function normalizeCoreText(title: string, body: string): string {
  // Strip balance figures so an updated balance banner for the same transaction still dedupes.
  return `${title} ${body}`
    .replace(
      /(?:avail(?:able)?|curr(?:ent)?|rem(?:aining)?|new|updated|closing|total|ledger|account|a\/c)?\s*bal(?:ance)?\.?\s*(?:is|of|:|-|was)?\s*(?:PKR|Rs\.?|USD|\$|EUR|GBP|AED)?\s*[0-9,]+(?:\.[0-9]{1,2})?(?:\s*(?:PKR|Rs\.?|\/-))?/gi,
      ''
    )
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function fingerprintForBucket(
  opts: {
    packageName: string;
    title: string;
    body: string;
    amount: number | null;
    direction: ParsedDirection;
  },
  bucket: number
): string {
  const core = normalizeCoreText(opts.title, opts.body);
  const amtPart = opts.amount != null ? opts.amount.toFixed(2) : 'na';
  const raw = `${opts.packageName.toLowerCase()}|${opts.direction}|${amtPart}|${bucket}|${core}`;
  return `fp_${fnv1a(raw)}_${raw.length.toString(16)}`;
}

/**
 * Stable content fingerprint for bank notifications.
 * Uses a 2-minute time bucket rather than raw milliseconds so OEM re-deliveries
 * or notification expansions never create duplicate queue items or transactions.
 */
export function computeCaptureFingerprint(opts: {
  packageName: string;
  title: string;
  body: string;
  amount: number | null;
  direction: ParsedDirection;
  postTime: number;
}): string {
  const bucket = Math.floor((opts.postTime || Date.now()) / BUCKET_MS);
  return fingerprintForBucket(opts, bucket);
}

/** Previous adjacent bucket fingerprint to guard against :59 -> :00 clock boundary splits. */
export function computeAdjacentCaptureFingerprint(opts: {
  packageName: string;
  title: string;
  body: string;
  amount: number | null;
  direction: ParsedDirection;
  postTime: number;
}): string {
  const bucket = Math.floor((opts.postTime || Date.now()) / BUCKET_MS) - 1;
  return fingerprintForBucket(opts, bucket);
}

function seenKey(userId: string) {
  return `${SEEN_BASE}:${userId}`;
}

async function hydrateSeen(userId: string): Promise<SeenEntry[]> {
  if (seenMemory && seenOwner === userId) return seenMemory;
  try {
    const raw = await AsyncStorage.getItem(seenKey(userId));
    const parsed = raw ? (JSON.parse(raw) as SeenEntry[]) : [];
    const cutoff = Date.now() - TTL_MS;
    seenMemory = Array.isArray(parsed)
      ? parsed.filter((e) => e && typeof e.fp === 'string' && Number(e.at) > cutoff)
      : [];
  } catch {
    seenMemory = [];
  }
  seenOwner = userId;
  return seenMemory;
}

async function persistSeen(userId: string, entries: SeenEntry[]): Promise<void> {
  const trimmed = entries.slice(-MAX_SEEN);
  seenMemory = trimmed;
  seenOwner = userId;
  const run = writeChain.then(() =>
    AsyncStorage.setItem(seenKey(userId), JSON.stringify(trimmed))
  );
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  await run;
}

export async function isCaptureSeen(
  userId: string,
  fingerprint: string,
  sbnKey?: string,
  meta?: { adjacentFp?: string; amount?: number | null; direction?: ParsedDirection }
): Promise<boolean> {
  const list = await hydrateSeen(userId);
  const now = Date.now();
  return list.some((e) => {
    if (e.fp === fingerprint) return true;
    if (meta?.adjacentFp && e.fp === meta.adjacentFp) return true;
    // Only match on sbnKey when same amount & direction within 2 minutes — some bank apps reuse
    // notificationId = 0 for distinct back-to-back transactions!
    if (
      sbnKey &&
      e.sbnKey === sbnKey &&
      now - e.at < SBN_DEDUPE_WINDOW_MS &&
      meta?.amount != null &&
      e.amount != null &&
      Math.abs(e.amount - meta.amount) < 0.01 &&
      e.direction === meta.direction
    ) {
      return true;
    }
    return false;
  });
}

export async function markCaptureSeen(
  userId: string,
  fingerprint: string,
  sbnKey?: string,
  meta?: { amount?: number | null; direction?: ParsedDirection }
): Promise<void> {
  const list = await hydrateSeen(userId);
  if (list.some((e) => e.fp === fingerprint)) return;
  const next: SeenEntry[] = [
    ...list,
    {
      fp: fingerprint,
      sbnKey: sbnKey || undefined,
      amount: meta?.amount ?? null,
      direction: meta?.direction,
      at: Date.now(),
    },
  ];
  await persistSeen(userId, next);
}

export async function clearCaptureSeen(userId: string): Promise<void> {
  if (seenOwner === userId) {
    seenMemory = [];
  }
  const run = writeChain.then(() => AsyncStorage.removeItem(seenKey(userId)));
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  await run;
}

export function invalidateCaptureSeenMemory(): void {
  seenMemory = null;
  seenOwner = null;
}
