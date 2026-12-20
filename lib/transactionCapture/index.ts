import { AppState, Platform } from 'react-native';

import {
  ALL_KNOWN_BANK_PACKAGES,
  findCaptureBankByPackage,
  GMAIL_APP_PACKAGES,
  isGmailPackage,
  isSmsPackage,
  SMS_APP_PACKAGES,
} from '@/constants/bankPackages';
import { listAccounts } from '@/lib/accounts';
import { deleteExpense, listExpenses } from '@/lib/expenses';
import { isGuestUserId } from '@/lib/guest';
import {
  getBankCaptureModule,
  type CaptureSourceChannel,
  type DeviceHints,
  type ListenerHealth,
  type NativePostedNotification,
} from '../../modules/bank-capture';
import { confirmCaptureItem, matchAccountForBank } from './apply';
import {
  clearCaptureSeen,
  computeAdjacentCaptureFingerprint,
  computeCaptureFingerprint,
  invalidateCaptureSeenMemory,
  isCaptureSeen,
  markCaptureSeen,
  normalizeCanonicalDirection,
} from './dedupe';
import { parseBankNotification } from './parser';
import {
  getCaptureParseBundle,
  invalidateCaptureCaches,
  isListeningToAllBuiltInBanks,
  syncNativeCaptureConfig,
  warmCaptureParseBundle,
} from './prefs';
import {
  appendCaptureDiagnostic,
  findCrossChannelDuplicate,
  findOppositeBankMatch,
  invalidateCaptureQueueMemory,
  updateCaptureItem,
  upsertCaptureItem,
} from './store';
import type { CaptureQueueItem } from './types';

export type { CaptureSourceChannel, DeviceHints, ListenerHealth, NativePostedNotification };

/** Strict FIFO serialization so bursts of simultaneous Bank App + SMS + Gmail alerts never race. */
let processChain: Promise<void> = Promise.resolve();

function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = processChain.then(fn, fn);
  processChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function resolveChannelForEvent(
  event: NativePostedNotification,
  pkg: string
): CaptureSourceChannel {
  if (event.sourceChannel === 'sms' || event.sourceChannel === 'gmail' || event.sourceChannel === 'bank_app') {
    return event.sourceChannel;
  }
  if (isGmailPackage(pkg)) return 'gmail';
  if (isSmsPackage(pkg)) return 'sms';
  return 'bank_app';
}

function channelDisplayName(channel: CaptureSourceChannel): string {
  if (channel === 'sms') return 'SMS';
  if (channel === 'gmail') return 'Gmail';
  return 'Bank app';
}

async function notifyUnlinkedBankIfNeeded(params: {
  userId: string;
  bankId: string | null;
  bankLabel: string | null;
  amount: number;
  currency: string | null;
  captureItemId: string;
}) {
  if (!params.bankLabel) return;
  try {
    const mod = await import('@/lib/notifications');
    if (typeof mod.notifyUnlinkedBankAccount === 'function') {
      await mod.notifyUnlinkedBankAccount({
        userId: params.userId,
        bankId: params.bankId,
        bankLabel: params.bankLabel,
        amount: params.amount,
        currency: params.currency,
        captureItemId: params.captureItemId,
      });
    }
  } catch {
    // Non-fatal: item is already safely queued in Balance checks.
  }
}

/**
 * Layer 3 backup guard: checks if an identical captured transaction was ALREADY saved
 * into the user's ledger within ±10 minutes (e.g. Bank App was confirmed before delayed Gmail arrived).
 */
async function hasMatchingRecentLedgerTransaction(opts: {
  accountId: string | null;
  amount: number;
  direction: 'expense' | 'income' | 'atm' | 'transfer' | 'unknown';
  postTime: number;
  sourceChannel: CaptureSourceChannel;
}): Promise<boolean> {
  if (opts.sourceChannel === 'bank_app') return false; // Only cross-channel delayed alerts (SMS/Gmail) need ledger check
  if (!opts.accountId) return false;
  const wantDir = normalizeCanonicalDirection(opts.direction);
  if (wantDir === 'other') return false;
  const wantType = wantDir === 'in' ? 'income' : 'expense';
  try {
    const recent = await listExpenses(25);
    const windowMs = 10 * 60 * 1000;
    for (const tx of recent) {
      if (tx.account_id !== opts.accountId) continue;
      if (tx.type !== wantType) continue;
      if (Math.abs(Number(tx.amount) - opts.amount) > 0.01) continue;
      const txMs = tx.created_at ? Date.parse(tx.created_at) : 0;
      if (txMs > 0 && Math.abs(txMs - opts.postTime) <= windowMs) {
        return true;
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return false;
}

async function handleSingleNotification(
  event: NativePostedNotification,
  userId: string,
  opts?: { bypassEnabledCheck?: boolean; bypassPlatformCheck?: boolean; forceReview?: boolean }
): Promise<{ ack: boolean; item?: CaptureQueueItem }> {
  if (!opts?.bypassPlatformCheck && Platform.OS !== 'android') {
    return { ack: false };
  }
  if (!userId || isGuestUserId(userId)) {
    return { ack: false };
  }

  const bundle = await getCaptureParseBundle(userId);
  if (!opts?.bypassEnabledCheck && !bundle.prefs.enabled) {
    return { ack: true };
  }

  const pkg = (event.packageName || '').trim().toLowerCase();
  const sourceChannel = resolveChannelForEvent(event, pkg);
  const bank = sourceChannel === 'bank_app' ? findCaptureBankByPackage(pkg) : undefined;
  const customPkg =
    sourceChannel === 'bank_app'
      ? bundle.prefs.customPackages.find((c) => c.packageName === pkg)
      : undefined;

  if (sourceChannel === 'sms' && !opts?.bypassEnabledCheck && !bundle.prefs.captureSms) {
    return { ack: true };
  }
  if (sourceChannel === 'gmail' && !opts?.bypassEnabledCheck && !bundle.prefs.captureGmail) {
    return { ack: true };
  }

  if (sourceChannel === 'bank_app' && !bank && !customPkg) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        sourceChannel,
        bankLabel: null,
        title: event.title || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'ignored',
        detail: 'App package is not in linked banks or custom apps',
      },
      userId
    );
    return { ack: true };
  }

  if (
    sourceChannel === 'bank_app' &&
    bank &&
    !customPkg &&
    !isListeningToAllBuiltInBanks(bundle.prefs) &&
    !bundle.prefs.linkedBankIds.includes(bank.id)
  ) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        sourceChannel,
        bankLabel: bank.label,
        title: event.title || bank.label,
        preview: (event.text || '').slice(0, 90),
        outcome: 'ignored',
        detail: `${bank.label} is unchecked in Linked apps`,
      },
      userId
    );
    return { ack: true };
  }

  const postTime =
    typeof event.postTime === 'number' && event.postTime > 0 ? event.postTime : Date.now();

  const parsed = parseBankNotification(event.text || event.title || '', {
    categoryKeywords: bundle.categoryKeywords,
    transferKeywords: bundle.transferKeywords,
    atmKeywords: bundle.atmKeywords,
    blockedKeywords: bundle.blockedKeywords,
    packageName: pkg,
    sourceChannel,
    title: event.title,
    customBankLabel: customPkg?.label ?? null,
  });

  if (parsed.blocked) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        sourceChannel,
        bankLabel: parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'blocked',
        detail: `Blocked by "${parsed.blockReason ?? 'keyword'}" (${channelDisplayName(sourceChannel)})`,
      },
      userId
    );
    return { ack: true };
  }

  // Respect unchecked banks for SMS/Gmail too if the user explicitly narrowed built-in banks.
  if (
    (sourceChannel === 'sms' || sourceChannel === 'gmail') &&
    parsed.bankId &&
    !isListeningToAllBuiltInBanks(bundle.prefs) &&
    !bundle.prefs.linkedBankIds.includes(parsed.bankId)
  ) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        sourceChannel,
        bankLabel: parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'ignored',
        detail: `${parsed.bankLabel} is unchecked in Linked apps (${channelDisplayName(sourceChannel)})`,
      },
      userId
    );
    return { ack: true };
  }

  // Strictly drop any alert without a real positive transaction amount (promos, announcements, balance-only).
  if (parsed.amount == null || !Number.isFinite(parsed.amount) || parsed.amount <= 0) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        sourceChannel,
        bankLabel: parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'ignored',
        detail:
          parsed.reportedBalance != null
            ? `Balance-only alert (${parsed.reportedBalance}) — not a transaction`
            : `Ignored non-transaction ${channelDisplayName(sourceChannel)} alert`,
      },
      userId
    );
    return { ack: true };
  }

  const fpInput = {
    packageName: pkg,
    title: event.title || '',
    body: event.text || '',
    amount: parsed.amount,
    direction: parsed.direction,
    postTime,
  };
  const fingerprint = computeCaptureFingerprint(fpInput);
  const adjacentFp = computeAdjacentCaptureFingerprint(fpInput);
  const itemId = `cap_${fingerprint.slice(3)}`;

  // ── Layer 1 & 2 (Persistent Seen Log): Exact txRef / Fingerprint / Cross-channel collapse ──
  const seenCheck = await isCaptureSeen(userId, fingerprint, event.sbnKey, {
    adjacentFp,
    amount: parsed.amount,
    direction: parsed.direction,
    txRef: parsed.txRef,
    bankId: parsed.bankId,
    sourceChannel,
    postTime,
  });
  if (seenCheck.seen) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        sourceChannel,
        bankLabel: parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'duplicate',
        detail:
          seenCheck.reason === 'tx_ref'
            ? `Same transaction ref (${parsed.txRef}) already captured via another channel`
            : seenCheck.reason === 'cross_channel'
              ? `Duplicate ${channelDisplayName(sourceChannel)} alert skipped (already captured via another channel)`
              : 'Duplicate notification skipped',
      },
      userId
    );
    return { ack: true };
  }

  // ── Layer 1 & 2 (Live Queue Cross-Channel Dedupe + Smart Enrichment) ──
  const crossDup = await findCrossChannelDuplicate(
    {
      id: itemId,
      txRef: parsed.txRef,
      bankId: parsed.bankId,
      sourceChannel,
      amount: parsed.amount,
      direction: parsed.direction,
      postTime,
    },
    userId
  );
  if (crossDup) {
    const existing = crossDup.item;
    let enriched: CaptureQueueItem = existing;
    // If existing item is still pending and this second channel (e.g. SMS or Gmail) carries
    // a richer sender/receiver name, counterparty bank, fee, or txRef, enrich in place!
    if (existing.status === 'pending') {
      const betterName = !existing.parsed.merchantHint && parsed.merchantHint ? parsed.merchantHint : existing.parsed.merchantHint;
      const betterBank = !existing.parsed.counterpartyBank && parsed.counterpartyBank ? parsed.counterpartyBank : existing.parsed.counterpartyBank;
      const betterFee = existing.parsed.feeAmount == null && parsed.feeAmount != null ? parsed.feeAmount : existing.parsed.feeAmount;
      const betterRef = !existing.parsed.txRef && parsed.txRef ? parsed.txRef : existing.parsed.txRef;
      const betterBankId = !existing.parsed.bankId && parsed.bankId ? parsed.bankId : existing.parsed.bankId;
      const betterBankLabel = !existing.parsed.bankLabel && parsed.bankLabel ? parsed.bankLabel : existing.parsed.bankLabel;

      const changed =
        betterName !== existing.parsed.merchantHint ||
        betterBank !== existing.parsed.counterpartyBank ||
        betterFee !== existing.parsed.feeAmount ||
        betterRef !== existing.parsed.txRef ||
        betterBankId !== existing.parsed.bankId;

      if (changed) {
        enriched =
          (await updateCaptureItem(
            existing.id,
            {
              parsed: {
                ...existing.parsed,
                merchantHint: betterName,
                counterpartyBank: betterBank,
                feeAmount: betterFee,
                txRef: betterRef,
                bankId: betterBankId,
                bankLabel: betterBankLabel,
              },
            },
            userId
          )) ?? existing;
      }
    }

    await markCaptureSeen(userId, fingerprint, event.sbnKey, {
      amount: parsed.amount,
      direction: parsed.direction,
      txRef: parsed.txRef ?? existing.parsed.txRef,
      bankId: parsed.bankId ?? existing.parsed.bankId,
      sourceChannel,
      postTime,
    });
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        sourceChannel,
        bankLabel: parsed.bankLabel ?? existing.parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'duplicate',
        detail: `Merged duplicate ${channelDisplayName(sourceChannel)} alert with existing ${channelDisplayName(
          existing.sourceChannel ?? 'bank_app'
        )} entry (no double count)`,
      },
      userId
    );
    return { ack: true, item: enriched };
  }

  let accounts = await listAccounts(true).catch(() => []);
  const matchedAccount = matchAccountForBank({
    accounts,
    bankId: parsed.bankId,
    bankLabel: parsed.bankLabel,
    packageName: pkg,
    bankAccountMap: bundle.prefs.bankAccountMap,
    customPackageAccountId: customPkg?.accountId,
    allowFallback: false,
  });

  // ── Layer 3: Recent ledger check for delayed cross-channel SMS/Gmail alerts ──
  if (
    await hasMatchingRecentLedgerTransaction({
      accountId: matchedAccount?.id ?? null,
      amount: parsed.amount,
      direction: parsed.direction,
      postTime,
      sourceChannel,
    })
  ) {
    await markCaptureSeen(userId, fingerprint, event.sbnKey, {
      amount: parsed.amount,
      direction: parsed.direction,
      txRef: parsed.txRef,
      bankId: parsed.bankId,
      sourceChannel,
      postTime,
    });
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        sourceChannel,
        bankLabel: parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'duplicate',
        detail: `Skipped ${channelDisplayName(sourceChannel)} alert — matching transaction already recorded in ledger`,
      },
      userId
    );
    return { ack: true };
  }

  // ── Layer 4: Symmetric Self-Transfer Pairing Across All Channels ──
  const opposite = await findOppositeBankMatch(
    {
      amount: parsed.amount,
      direction: parsed.direction,
      bankId: parsed.bankId,
      packageName: pkg,
      postTime,
      id: itemId,
    },
    userId
  );

  if (opposite) {
    if (parsed.direction === 'income' && opposite.parsed.direction === 'expense') {
      const toAcctId =
        matchedAccount && matchedAccount.id !== opposite.suggestedAccountId
          ? matchedAccount.id
          : opposite.suggestedToAccountId ?? null;

      await markCaptureSeen(userId, fingerprint, event.sbnKey, {
        amount: parsed.amount,
        direction: parsed.direction,
        txRef: parsed.txRef,
        bankId: parsed.bankId,
        sourceChannel,
        postTime,
      });

      let upgradedSending = await updateCaptureItem(
        opposite.id,
        {
          isSelfTransferCandidate: true,
          suggestedToAccountId: toAcctId,
          pairedItemId: itemId,
        },
        userId
      );

      const fromAcctId = opposite.suggestedAccountId ?? null;

      if (
        opposite.status === 'auto_saved' &&
        opposite.expenseId &&
        fromAcctId &&
        toAcctId &&
        fromAcctId !== toAcctId
      ) {
        try {
          await deleteExpense(opposite.expenseId);
          accounts = await listAccounts(true).catch(() => accounts);
          const pendingAgain = await updateCaptureItem(
            opposite.id,
            {
              status: 'pending',
              expenseId: undefined,
              isSelfTransferCandidate: true,
              suggestedToAccountId: toAcctId,
              pairedItemId: itemId,
            },
            userId
          );
          if (pendingAgain) {
            await confirmCaptureItem({
              userId,
              item: pendingAgain,
              accounts,
              typeOverride: 'transfer',
              accountIdOverride: fromAcctId,
              toAccountIdOverride: toAcctId,
              isAuto: true,
            });
            upgradedSending =
              (await updateCaptureItem(opposite.id, { pairedItemId: itemId }, userId)) ??
              pendingAgain;
          }
          await appendCaptureDiagnostic(
            {
              packageName: pkg,
              sourceChannel,
              bankLabel: parsed.bankLabel,
              title: event.title || parsed.bankLabel || 'Bank alert',
              preview: (event.text || '').slice(0, 90),
              outcome: 'auto_saved',
              detail: `Matched self-transfer (${parsed.amount}) — converted sending alert to Transfer`,
            },
            userId
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not auto-convert transfer';
          await appendCaptureDiagnostic(
            {
              packageName: pkg,
              sourceChannel,
              bankLabel: parsed.bankLabel,
              title: event.title || parsed.bankLabel || 'Bank alert',
              preview: (event.text || '').slice(0, 90),
              outcome: 'queued',
              detail: `Self-transfer detected; kept sending alert for review (${msg})`,
            },
            userId
          );
        }
      } else if (
        opposite.status === 'pending' &&
        bundle.prefs.mode === 'auto' &&
        !opts?.forceReview &&
        fromAcctId &&
        toAcctId &&
        fromAcctId !== toAcctId &&
        upgradedSending
      ) {
        try {
          await confirmCaptureItem({
            userId,
            item: upgradedSending,
            accounts,
            typeOverride: 'transfer',
            accountIdOverride: fromAcctId,
            toAccountIdOverride: toAcctId,
            isAuto: true,
          });
          await appendCaptureDiagnostic(
            {
              packageName: pkg,
              sourceChannel,
              bankLabel: parsed.bankLabel,
              title: event.title || parsed.bankLabel || 'Bank alert',
              preview: (event.text || '').slice(0, 90),
              outcome: 'auto_saved',
              detail: `Auto-saved self-transfer (${parsed.amount}) from sending alert`,
            },
            userId
          );
        } catch {
          // Leave sending alert pending for review.
        }
      } else {
        await appendCaptureDiagnostic(
          {
            packageName: pkg,
            sourceChannel,
            bankLabel: parsed.bankLabel,
            title: event.title || parsed.bankLabel || 'Bank alert',
            preview: (event.text || '').slice(0, 90),
            outcome: 'ignored',
            detail: `Paired receiving side of self-transfer (${parsed.amount}) — kept sending alert only`,
          },
          userId
        );
      }

      if (!matchedAccount && parsed.bankLabel) {
        void notifyUnlinkedBankIfNeeded({
          userId,
          bankId: parsed.bankId,
          bankLabel: parsed.bankLabel,
          amount: parsed.amount,
          currency: parsed.currency,
          captureItemId: opposite.id,
        });
      }

      return { ack: true, item: upgradedSending ?? opposite };
    }

    if (parsed.direction === 'expense' && opposite.parsed.direction === 'income') {
      if (opposite.status === 'auto_saved' && opposite.expenseId) {
        await deleteExpense(opposite.expenseId).catch(() => undefined);
        accounts = await listAccounts(true).catch(() => accounts);
      }
      await updateCaptureItem(
        opposite.id,
        { status: 'dismissed', pairedItemId: itemId, lastError: undefined },
        userId
      );
      await markCaptureSeen(userId, opposite.fingerprint, opposite.sbnKey, {
        amount: opposite.parsed.amount,
        direction: opposite.parsed.direction,
        txRef: opposite.parsed.txRef,
        bankId: opposite.parsed.bankId,
        sourceChannel: opposite.sourceChannel ?? 'bank_app',
        postTime: opposite.postTime,
      });
    }
  }

  const suggestedToAccountId =
    opposite &&
    parsed.direction === 'expense' &&
    opposite.suggestedAccountId &&
    opposite.suggestedAccountId !== matchedAccount?.id
      ? opposite.suggestedAccountId
      : null;

  const isSelfTransferCandidate = Boolean(
    opposite && parsed.direction === 'expense' && opposite.parsed.direction === 'income'
  );
  const needsAccountCreation = !matchedAccount && Boolean(parsed.bankLabel);

  const { item, inserted } = await upsertCaptureItem(
    {
      id: itemId,
      fingerprint,
      spillId: event.spillId,
      sbnKey: event.sbnKey,
      postTime,
      packageName: pkg,
      sourceChannel,
      title: event.title || parsed.bankLabel || 'Bank alert',
      body: event.text || '',
      parsed,
      status: 'pending',
      suggestedAccountId: matchedAccount?.id ?? null,
      suggestedToAccountId,
      isSelfTransferCandidate,
      pairedItemId: isSelfTransferCandidate && opposite ? opposite.id : null,
      needsAccountCreation,
    },
    userId
  );

  if (!inserted && item.status !== 'pending') {
    await markCaptureSeen(userId, fingerprint, event.sbnKey, {
      amount: parsed.amount,
      direction: parsed.direction,
      txRef: parsed.txRef,
      bankId: parsed.bankId,
      sourceChannel,
      postTime,
    });
    return { ack: true, item };
  }

  if (needsAccountCreation && parsed.bankLabel) {
    void notifyUnlinkedBankIfNeeded({
      userId,
      bankId: parsed.bankId,
      bankLabel: parsed.bankLabel,
      amount: parsed.amount,
      currency: parsed.currency,
      captureItemId: item.id,
    });
  }

  const canAutoSaveTransfer =
    isSelfTransferCandidate &&
    bundle.prefs.mode === 'auto' &&
    !opts?.forceReview &&
    Boolean(matchedAccount) &&
    Boolean(suggestedToAccountId) &&
    matchedAccount?.id !== suggestedToAccountId;

  const shouldAutoSave =
    !opts?.forceReview &&
    bundle.prefs.mode === 'auto' &&
    parsed.amount > 0 &&
    parsed.confidence >= 0.78 &&
    (canAutoSaveTransfer ||
      (!isSelfTransferCandidate &&
        (parsed.direction === 'expense' ||
          parsed.direction === 'income' ||
          parsed.direction === 'atm') &&
        Boolean(matchedAccount)));

  if (shouldAutoSave && matchedAccount) {
    try {
      await confirmCaptureItem({
        userId,
        item,
        accounts,
        typeOverride: canAutoSaveTransfer ? 'transfer' : undefined,
        accountIdOverride: matchedAccount.id,
        toAccountIdOverride: canAutoSaveTransfer ? (suggestedToAccountId ?? undefined) : undefined,
        isAuto: true,
      });
      await appendCaptureDiagnostic(
        {
          packageName: pkg,
          sourceChannel,
          bankLabel: parsed.bankLabel,
          title: item.title,
          preview: (item.body || '').slice(0, 90),
          outcome: 'auto_saved',
          detail: canAutoSaveTransfer
            ? `Auto-saved self-transfer (${parsed.amount}) via ${channelDisplayName(sourceChannel)}`
            : `Auto-saved ${parsed.amount} (${parsed.category}) to ${matchedAccount.name} via ${channelDisplayName(sourceChannel)}`,
        },
        userId
      );
      return { ack: true, item };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Auto-save failed';
      await appendCaptureDiagnostic(
        {
          packageName: pkg,
          sourceChannel,
          bankLabel: parsed.bankLabel,
          title: item.title,
          preview: (item.body || '').slice(0, 90),
          outcome: 'error',
          detail: `Queued for review: ${msg}`,
        },
        userId
      );
      return { ack: true, item };
    }
  }

  await appendCaptureDiagnostic(
    {
      packageName: pkg,
      sourceChannel,
      bankLabel: parsed.bankLabel,
      title: item.title,
      preview: (item.body || '').slice(0, 90),
      outcome: 'queued',
      detail: isSelfTransferCandidate
        ? `Queued sending side of self-transfer (${parsed.amount}) via ${channelDisplayName(sourceChannel)}`
        : needsAccountCreation
          ? `Queued (${channelDisplayName(sourceChannel)}): ${parsed.bankLabel} is not added in Wallex yet`
          : `Queued via ${channelDisplayName(sourceChannel)} · ${parsed.amount} (${parsed.category})${
              parsed.merchantHint ? ` · ${parsed.merchantHint}` : ''
            }`,
    },
    userId
  );
  return { ack: true, item };
}

export async function processPostedNotification(
  event: NativePostedNotification,
  userId: string
): Promise<void> {
  await serialize(async () => {
    const res = await handleSingleNotification(event, userId);
    if (res.ack && event.spillId) {
      const mod = getBankCaptureModule();
      await mod?.ackPendingNotifications([event.spillId]);
    }
  });
}

/**
 * Peek all un-ACKed native spilled alerts, process them serially, and ACK only those handled.
 */
export async function drainPendingFromNative(userId: string): Promise<number> {
  if (Platform.OS !== 'android' || !userId || isGuestUserId(userId)) return 0;
  const mod = getBankCaptureModule();
  if (!mod?.peekPendingNotifications) return 0;

  return serialize(async () => {
    const pending = await mod.peekPendingNotifications();
    if (pending.length === 0) return 0;
    const ackIds: string[] = [];
    let handled = 0;
    try {
      for (const event of pending) {
        try {
          const res = await handleSingleNotification(event, userId);
          if (res.ack) {
            handled += 1;
            if (event.spillId) ackIds.push(event.spillId);
          }
        } catch {
          // Keep un-ACKed so it retries safely on next drain.
        }
      }
    } finally {
      if (ackIds.length > 0) {
        await mod.ackPendingNotifications(ackIds).catch(() => undefined);
      }
    }
    return handled;
  });
}

/** Sync config, rebind if sleeping, scan currently visible status-bar alerts, and drain. */
export async function refreshAndScanCapture(userId: string): Promise<number> {
  if (Platform.OS !== 'android' || !userId || isGuestUserId(userId)) return 0;
  const mod = getBankCaptureModule();
  if (!mod) return 0;
  await syncNativeCaptureConfig(userId);
  const health = await mod.getListenerHealth?.().catch(() => null);
  if (health?.accessGranted && !health.serviceBound) {
    await mod.requestRebindListener?.().catch(() => false);
  }
  await mod.scanActiveNotifications().catch(() => 0);
  return drainPendingFromNative(userId);
}

/**
 * Push a simulated notification through the exact same parser + cross-channel dedupe + queue pipeline.
 */
export async function simulateBankNotification(
  userId: string,
  input: {
    packageName: string;
    title: string;
    text: string;
    sourceChannel?: CaptureSourceChannel;
  },
  opts?: { forceReview?: boolean }
): Promise<CaptureQueueItem | undefined> {
  if (!userId || isGuestUserId(userId)) {
    throw new Error('Sign in to test notification capture.');
  }
  return serialize(async () => {
    const res = await handleSingleNotification(
      {
        packageName: input.packageName,
        sourceChannel: input.sourceChannel,
        title: input.title,
        text: input.text,
        postTime: Date.now(),
      },
      userId,
      { bypassEnabledCheck: true, bypassPlatformCheck: true, forceReview: opts?.forceReview }
    );
    return res.item;
  });
}

/**
 * Mount the live native capture bridge once auth has finished loading for a signed-in user.
 * Syncs config, requests rebind if Android let the listener sleep, scans active alerts,
 * drains spilled alerts, and listens live for every incoming bank/SMS/Gmail notification.
 */
export function startTransactionCaptureBridge(userId: string | null | undefined) {
  if (Platform.OS !== 'android' || !userId || isGuestUserId(userId)) {
    return () => undefined;
  }
  const mod = getBankCaptureModule();
  if (!mod?.addListener) return () => undefined;

  let active = true;
  warmCaptureParseBundle(userId);

  const bootSync = async () => {
    await syncNativeCaptureConfig(userId);
    if (!active) return;
    const health = await mod.getListenerHealth?.().catch(() => null);
    if (health?.accessGranted && !health.serviceBound) {
      await mod.requestRebindListener?.().catch(() => false);
    }
    if (!active) return;
    await mod.scanActiveNotifications?.().catch(() => 0);
    if (!active) return;
    await drainPendingFromNative(userId);
  };

  const sub = mod.addListener('onBankNotification', (event) => {
    if (!active) return;
    void processPostedNotification(event, userId);
  });

  void bootSync();

  const appStateSub = AppState.addEventListener('change', (state) => {
    if (!active || state !== 'active') return;
    void bootSync();
  });

  return () => {
    active = false;
    try {
      sub?.remove?.();
    } catch {
      // ignore
    }
    try {
      appStateSub?.remove?.();
    } catch {
      // ignore
    }
  };
}

/**
 * Called from lib/clientMode.ts on explicit account switch, explicit sign-out, or Guest mode switch.
 * Never disables native config unless `disableNative` is true (or `nextAccountUserId` is null/guest).
 */
export function resetCaptureRuntimeForIdentitySwitch(
  nextAccountUserId: string | null,
  opts?: { clearNativeSpill?: boolean; disableNative?: boolean }
) {
  invalidateCaptureCaches();
  invalidateCaptureQueueMemory();
  invalidateCaptureSeenMemory();
  const mod = getBankCaptureModule();
  if (opts?.clearNativeSpill) {
    void mod?.clearPendingNotifications?.().catch(() => undefined);
  }
  if (!nextAccountUserId || isGuestUserId(nextAccountUserId)) {
    if (opts?.disableNative !== false) {
      void mod?.syncCaptureConfig?.(false, [], {
        captureSms: false,
        captureGmail: false,
        smsPackages: SMS_APP_PACKAGES,
        gmailPackages: GMAIL_APP_PACKAGES,
      });
    }
  } else {
    void syncNativeCaptureConfig(nextAccountUserId);
  }
}

export async function clearAllNativeCaptureData(userId?: string | null) {
  if (userId) {
    await clearCaptureSeen(userId).catch(() => undefined);
  }
  const mod = getBankCaptureModule();
  await mod?.clearPendingNotifications?.().catch(() => undefined);
  await mod
    ?.syncCaptureConfig?.(false, [], {
      captureSms: false,
      captureGmail: false,
      smsPackages: SMS_APP_PACKAGES,
      gmailPackages: GMAIL_APP_PACKAGES,
    })
    .catch(() => undefined);
}

export async function openNotificationAccessSettings() {
  const mod = getBankCaptureModule();
  if (!mod?.openNotificationListenerSettings) {
    throw new Error('Requires an Android development or production build (not Expo Go).');
  }
  await mod.openNotificationListenerSettings();
}

export async function openBatteryOptimizationSettings() {
  const mod = getBankCaptureModule();
  if (!mod?.openBatterySettings) {
    throw new Error('Requires an Android development or production build (not Expo Go).');
  }
  await mod.openBatterySettings();
}

export async function openAutostartSettings() {
  const mod = getBankCaptureModule();
  if (!mod?.openAutostartSettings) {
    throw new Error('Requires an Android development or production build (not Expo Go).');
  }
  await mod.openAutostartSettings();
}

export async function getCaptureDeviceHints(): Promise<DeviceHints | null> {
  const mod = getBankCaptureModule();
  if (!mod?.getDeviceHints) return null;
  return mod.getDeviceHints();
}

export async function getCaptureListenerHealth(): Promise<ListenerHealth | null> {
  const mod = getBankCaptureModule();
  if (!mod?.getListenerHealth) return null;
  return mod.getListenerHealth();
}

export async function requestRebindCaptureListener(): Promise<boolean> {
  const mod = getBankCaptureModule();
  if (!mod?.requestRebindListener) return false;
  return mod.requestRebindListener();
}

export async function getInstalledBankPackages(extraPackages: string[] = []): Promise<string[]> {
  const mod = getBankCaptureModule();
  if (!mod?.getInstalledPackages) return [];
  const all = Array.from(new Set([...ALL_KNOWN_BANK_PACKAGES, ...extraPackages]));
  return mod.getInstalledPackages(all);
}

export async function isNotificationAccessEnabled(): Promise<boolean> {
  const mod = getBankCaptureModule();
  if (!mod?.isNotificationAccessEnabled) return false;
  return mod.isNotificationAccessEnabled();
}

export async function isCaptureNativeAvailable(): Promise<boolean> {
  return Boolean(getBankCaptureModule());
}
