import { AppState, Platform } from 'react-native';

import {
  ALL_KNOWN_BANK_PACKAGES,
  findCaptureBankByPackage,
} from '@/constants/bankPackages';
import { listAccounts } from '@/lib/accounts';
import { deleteExpense } from '@/lib/expenses';
import { isGuestUserId } from '@/lib/guest';
import {
  getBankCaptureModule,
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
  findOppositeBankMatch,
  invalidateCaptureQueueMemory,
  updateCaptureItem,
  upsertCaptureItem,
} from './store';
import type { CaptureQueueItem } from './types';

export type { DeviceHints, ListenerHealth, NativePostedNotification };

/** Strict FIFO serialization so bursts of simultaneous bank alerts never race. */
let processChain: Promise<void> = Promise.resolve();

function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = processChain.then(fn, fn);
  processChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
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
  // ACK & drop notifications that arrive while capture is turned off so native spill doesn't grow stale.
  if (!opts?.bypassEnabledCheck && !bundle.prefs.enabled) {
    return { ack: true };
  }

  const pkg = (event.packageName || '').trim().toLowerCase();
  const bank = findCaptureBankByPackage(pkg);
  const customPkg = bundle.prefs.customPackages.find((c) => c.packageName === pkg);

  if (!bank && !customPkg) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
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
    bank &&
    !customPkg &&
    !isListeningToAllBuiltInBanks(bundle.prefs) &&
    !bundle.prefs.linkedBankIds.includes(bank.id)
  ) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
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
    title: event.title,
    customBankLabel: customPkg?.label ?? null,
  });

  if (parsed.blocked) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        bankLabel: parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'blocked',
        detail: `Blocked by "${parsed.blockReason ?? 'keyword'}"`,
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
        bankLabel: parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'ignored',
        detail:
          parsed.reportedBalance != null
            ? `Balance-only alert (${parsed.reportedBalance}) — not a transaction`
            : 'No transaction amount detected (promotional or informational alert)',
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

  if (
    await isCaptureSeen(userId, fingerprint, event.sbnKey, {
      adjacentFp,
      amount: parsed.amount,
      direction: parsed.direction,
    })
  ) {
    await appendCaptureDiagnostic(
      {
        packageName: pkg,
        bankLabel: parsed.bankLabel,
        title: event.title || parsed.bankLabel || pkg,
        preview: (event.text || '').slice(0, 90),
        outcome: 'duplicate',
        detail: 'Duplicate notification skipped',
      },
      userId
    );
    return { ack: true };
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

  const itemId = `cap_${fingerprint.slice(3)}`;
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

  // Self-transfer canonicalization: always keep the SENDING leg as ONE Transfer, never both alerts!
  if (opposite) {
    if (parsed.direction === 'income' && opposite.parsed.direction === 'expense') {
      // Sending leg already exists -> dismiss this receiving leg and upgrade the sending leg to Transfer.
      const toAcctId =
        matchedAccount && matchedAccount.id !== opposite.suggestedAccountId
          ? matchedAccount.id
          : opposite.suggestedToAccountId ?? null;

      await markCaptureSeen(userId, fingerprint, event.sbnKey, {
        amount: parsed.amount,
        direction: parsed.direction,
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

      if (opposite.status === 'auto_saved' && opposite.expenseId && fromAcctId && toAcctId && fromAcctId !== toAcctId) {
        // Convert the auto-saved expense into one clean internal Transfer.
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
            upgradedSending = (await updateCaptureItem(opposite.id, { pairedItemId: itemId }, userId)) ?? pendingAgain;
          }
          await appendCaptureDiagnostic(
            {
              packageName: pkg,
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
      // Receiving leg arrived first -> remove/dismiss the receiving leg and keep THIS sending leg as Transfer.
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
          bankLabel: parsed.bankLabel,
          title: item.title,
          preview: (item.body || '').slice(0, 90),
          outcome: 'auto_saved',
          detail: canAutoSaveTransfer
            ? `Auto-saved self-transfer (${parsed.amount}) from ${matchedAccount.name}`
            : `Auto-saved ${parsed.amount} (${parsed.category}) to ${matchedAccount.name}`,
        },
        userId
      );
      return { ack: true, item };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Auto-save failed';
      await appendCaptureDiagnostic(
        {
          packageName: pkg,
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
      bankLabel: parsed.bankLabel,
      title: item.title,
      preview: (item.body || '').slice(0, 90),
      outcome: 'queued',
      detail: isSelfTransferCandidate
        ? `Queued sending side of self-transfer (${parsed.amount})`
        : needsAccountCreation
          ? `Queued: ${parsed.bankLabel} is not added in Wallex yet`
          : `Queued for review · ${parsed.amount} (${parsed.category})`,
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
 * Safe to call repeatedly (auth ready, foreground resume, pull-to-refresh).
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
          // Continue processing remaining notifications; do not ACK failed event so it can retry.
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

/** Scan currently visible status-bar notifications and drain anything captured. */
export async function refreshAndScanCapture(userId: string): Promise<number> {
  if (Platform.OS !== 'android' || !userId || isGuestUserId(userId)) return 0;
  const mod = getBankCaptureModule();
  if (!mod) return 0;
  await syncNativeCaptureConfig(userId);
  await mod.scanActiveNotifications().catch(() => 0);
  return drainPendingFromNative(userId);
}

/**
 * Push a simulated bank alert through the exact same parser + queue pipeline
 * (works on Android, iOS, and Web for testing rules and UX).
 */
export async function simulateBankNotification(
  userId: string,
  input: { packageName: string; title: string; text: string },
  opts?: { forceReview?: boolean }
): Promise<CaptureQueueItem | undefined> {
  if (!userId || isGuestUserId(userId)) {
    throw new Error('Sign in to test notification capture.');
  }
  return serialize(async () => {
    const res = await handleSingleNotification(
      {
        packageName: input.packageName,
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
 * Mount the native capture bridge ONLY once auth has finished loading for a signed-in user.
 * Never drains native spills when userId is null or guest.
 */
export function startTransactionCaptureBridge(userId: string | null | undefined) {
  if (Platform.OS !== 'android' || !userId || isGuestUserId(userId)) {
    return () => undefined;
  }
  const mod = getBankCaptureModule();
  if (!mod?.addListener) return () => undefined;

  let active = true;
  warmCaptureParseBundle(userId);
  void syncNativeCaptureConfig(userId).then(() => {
    if (active) void drainPendingFromNative(userId);
  });

  const sub = mod.addListener('onBankNotification', (event) => {
    if (!active) return;
    void processPostedNotification(event, userId);
  });

  const appStateSub = AppState.addEventListener('change', (state) => {
    if (!active || state !== 'active') return;
    void syncNativeCaptureConfig(userId).then(() => {
      if (active) void drainPendingFromNative(userId);
    });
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

/** Called from lib/clientMode.ts on account switch, sign-out, or Guest mode switch. */
export function resetCaptureRuntimeForIdentitySwitch(
  nextAccountUserId: string | null,
  opts?: { clearNativeSpill?: boolean }
) {
  invalidateCaptureCaches();
  invalidateCaptureQueueMemory();
  invalidateCaptureSeenMemory();
  const mod = getBankCaptureModule();
  if (opts?.clearNativeSpill) {
    void mod?.clearPendingNotifications?.().catch(() => undefined);
  }
  if (!nextAccountUserId || isGuestUserId(nextAccountUserId)) {
    void mod?.syncCaptureConfig?.(false, []);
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
  await mod?.syncCaptureConfig?.(false, []).catch(() => undefined);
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
    throw new Error('Requires an Android development or production build.');
  }
  await mod.openBatterySettings();
}

export async function openAutostartSettings() {
  const mod = getBankCaptureModule();
  if (!mod?.openAutostartSettings) {
    throw new Error('Requires an Android development or production build.');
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
