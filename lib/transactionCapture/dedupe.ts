import AsyncStorage from '@react-native-async-storage/async-storage';

import type { CaptureSourceChannel, ParsedDirection } from './types';

const SEEN_BASE = 'wallex_capture_seen_v3';
const LEGACY_SEEN_BASE = 'wallex_capture_seen_v2';
const MAX_SEEN = 600;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BUCKET_MS = 2 * 60 * 1000; // 2-minute deduplication window for OEM re-posts
const SBN_DEDUPE_WINDOW_MS = 2 * 60 * 1000;
const TX_REF_WINDOW_MS = 24 * 60 * 60 * 1000; // 24-hour exact reference / TID match across ALL channels
const CROSS_CHANNEL_WINDOW_MS = 10 * 60 * 1000; // 10-minute cross-channel (Bank App + SMS + Gmail) collapse window

export type SeenEntry = {
  fp: string;
  sbnKey?: string;
  txRef?: string | null;
  bankId?: string | null;
  sourceChannel?: CaptureSourceChannel;
  amount?: number | null;
  direction?: ParsedDirection;
  postTime?: number;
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

export function normalizeCanonicalDirection(dir: ParsedDirection | undefined): 'in' | 'out' | 'other' {
  if (dir === 'income') return 'in';
  if (dir === 'expense' || dir === 'atm') return 'out';
  return 'other';
}

export function normalizeTxRef(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const clean = ref.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.length >= 6 ? clean : null;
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
 * Stable content fingerprint for bank / SMS / Gmail notifications.
 * Uses a 2-minute time bucket so OEM re-deliveries or notification expansions never double-post.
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

/** Pure matcher reused by both in-memory queue cross-check and persistent seen-log check. */
export function matchesCrossChannelSignature(
  a: {
    txRef?: string | null;
    bankId?: string | null;
    sourceChannel?: CaptureSourceChannel;
    amount?: number | null;
    direction?: ParsedDirection;
    postTime?: number;
  },
  b: {
    txRef?: string | null;
    bankId?: string | null;
    sourceChannel?: CaptureSourceChannel;
    amount?: number | null;
    direction?: ParsedDirection;
    postTime?: number;
  }
): 'tx_ref' | 'cross_channel' | null {
  const refA = normalizeTxRef(a.txRef);
  const refB = normalizeTxRef(b.txRef);
  const timeA = a.postTime || Date.now();
  const timeB = b.postTime || Date.now();

  // Layer 1: Exact transaction reference / TID / Ref / RRN across ANY channel within 24h.
  if (refA && refB && refA === refB && Math.abs(timeA - timeB) <= TX_REF_WINDOW_MS) {
    if (
      a.amount == null ||
      b.amount == null ||
      Math.abs(a.amount - b.amount) < 0.01
    ) {
      return 'tx_ref';
    }
  }

  // Layer 2: Same (bank, direction, exact amount) arriving across DIFFERENT channels
  // (e.g., Bank App push + SMS + Gmail) within ±10 minutes.
  const chA = a.sourceChannel ?? 'bank_app';
  const chB = b.sourceChannel ?? 'bank_app';
  if (
    chA !== chB &&
    a.amount != null &&
    b.amount != null &&
    Math.abs(a.amount - b.amount) < 0.01 &&
    Math.abs(timeA - timeB) <= CROSS_CHANNEL_WINDOW_MS
  ) {
    const dirA = normalizeCanonicalDirection(a.direction);
    const dirB = normalizeCanonicalDirection(b.direction);
    const dirCompatible = dirA === dirB || dirA === 'other' || dirB === 'other';
    const bankCompatible =
      (a.bankId && b.bankId && a.bankId === b.bankId) || !a.bankId || !b.bankId;
    if (dirCompatible && bankCompatible) {
      return 'cross_channel';
    }
  }

  return null;
}

function seenKey(userId: string) {
  return `${SEEN_BASE}:${userId}`;
}

async function hydrateSeen(userId: string): Promise<SeenEntry[]> {
  if (seenMemory && seenOwner === userId) return seenMemory;
  try {
    const raw =
      (await AsyncStorage.getItem(seenKey(userId))) ??
      (await AsyncStorage.getItem(`${LEGACY_SEEN_BASE}:${userId}`));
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
  meta?: {
    adjacentFp?: string;
    amount?: number | null;
    direction?: ParsedDirection;
    txRef?: string | null;
    bankId?: string | null;
    sourceChannel?: CaptureSourceChannel;
    postTime?: number;
  }
): Promise<{ seen: boolean; reason?: 'fingerprint' | 'sbn' | 'tx_ref' | 'cross_channel' }> {
  const list = await hydrateSeen(userId);
  const now = Date.now();
  const postTime = meta?.postTime ?? now;

  for (const e of list) {
    if (e.fp === fingerprint || (meta?.adjacentFp && e.fp === meta.adjacentFp)) {
      return { seen: true, reason: 'fingerprint' };
    }

    // Same sbnKey + same amount & direction within 2 minutes (OEM redelivery).
    if (
      sbnKey &&
      e.sbnKey === sbnKey &&
      now - e.at < SBN_DEDUPE_WINDOW_MS &&
      meta?.amount != null &&
      e.amount != null &&
      Math.abs(e.amount - meta.amount) < 0.01 &&
      e.direction === meta.direction
    ) {
      return { seen: true, reason: 'sbn' };
    }

    const crossHit = matchesCrossChannelSignature(
      {
        txRef: meta?.txRef,
        bankId: meta?.bankId,
        sourceChannel: meta?.sourceChannel,
        amount: meta?.amount,
        direction: meta?.direction,
        postTime,
      },
      {
        txRef: e.txRef,
        bankId: e.bankId,
        sourceChannel: e.sourceChannel,
        amount: e.amount,
        direction: e.direction,
        postTime: e.postTime ?? e.at,
      }
    );
    if (crossHit) {
      return { seen: true, reason: crossHit };
    }
  }

  return { seen: false };
}

export async function markCaptureSeen(
  userId: string,
  fingerprint: string,
  sbnKey?: string,
  meta?: {
    amount?: number | null;
    direction?: ParsedDirection;
    txRef?: string | null;
    bankId?: string | null;
    sourceChannel?: CaptureSourceChannel;
    postTime?: number;
  }
): Promise<void> {
  const list = await hydrateSeen(userId);
  const normRef = normalizeTxRef(meta?.txRef);
  const existingIdx = list.findIndex((e) => e.fp === fingerprint);
  if (existingIdx >= 0) {
    // Enrich existing seen entry with txRef/bankId if previously missing.
    const existing = list[existingIdx]!;
    if ((normRef && !existing.txRef) || (meta?.bankId && !existing.bankId)) {
      const next = [...list];
      next[existingIdx] = {
        ...existing,
        txRef: existing.txRef ?? normRef,
        bankId: existing.bankId ?? meta?.bankId ?? null,
      };
      await persistSeen(userId, next);
    }
    return;
  }
  const next: SeenEntry[] = [
    ...list,
    {
      fp: fingerprint,
      sbnKey: sbnKey || undefined,
      txRef: normRef,
      bankId: meta?.bankId ?? null,
      sourceChannel: meta?.sourceChannel ?? 'bank_app',
      amount: meta?.amount ?? null,
      direction: meta?.direction,
      postTime: meta?.postTime ?? Date.now(),
      at: Date.now(),
    },
  ];
  await persistSeen(userId, next);
}

export async function clearCaptureSeen(userId: string): Promise<void> {
  if (seenOwner === userId) {
    seenMemory = [];
  }
  const run = writeChain.then(() =>
    AsyncStorage.multiRemove([seenKey(userId), `${LEGACY_SEEN_BASE}:${userId}`])
  );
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
