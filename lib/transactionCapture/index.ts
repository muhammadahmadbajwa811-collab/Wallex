import { Platform } from 'react-native';

import { CAPTURE_BANKS } from '@/constants/bankPackages';
import { listAccounts } from '@/lib/accounts';
import { confirmCaptureItem } from '@/lib/transactionCapture/apply';
import { parseBankNotification } from '@/lib/transactionCapture/parser';
import {
  getCaptureParseBundle,
  warmCaptureParseBundle,
} from '@/lib/transactionCapture/prefs';
import { updateCaptureItem, upsertCaptureItem } from '@/lib/transactionCapture/store';
import {
  getBankCaptureModule,
  type NativePostedNotification,
} from '../../modules/bank-capture';
import { isGuestUserId } from '@/lib/guest';

function makeId(pkg: string, title: string, body: string, when: number) {
  const base = `${pkg}|${title}|${body}|${when}`;
  let hash = 0;
  for (let i = 0; i < base.length; i += 1) {
    hash = (hash * 31 + base.charCodeAt(i)) >>> 0;
  }
  return `cap_${hash.toString(16)}`;
}

const BANK_BY_PACKAGE = new Map<string, (typeof CAPTURE_BANKS)[number]>();
for (const bank of CAPTURE_BANKS) {
  for (const pkg of bank.packages) {
    BANK_BY_PACKAGE.set(pkg.toLowerCase(), bank);
  }
}

export async function processPostedNotification(
  event: NativePostedNotification,
  opts?: { userId?: string | null }
) {
  if (Platform.OS !== 'android') return;

  const bundle = await getCaptureParseBundle();
  if (!bundle.prefs.enabled) return;

  const bank = BANK_BY_PACKAGE.get(event.packageName.toLowerCase());
  if (!bank) return;
  if (
    bundle.prefs.linkedBankIds.length > 0 &&
    !bundle.prefs.linkedBankIds.includes(bank.id)
  ) {
    return;
  }

  const parsed = parseBankNotification(event.text || event.title || '', {
    categoryKeywords: bundle.categoryKeywords,
    transferKeywords: bundle.transferKeywords,
    atmKeywords: bundle.atmKeywords,
    blockedKeywords: bundle.blockedKeywords,
    packageName: event.packageName,
    title: event.title,
  });

  if (parsed.blocked) return;
  if (!parsed.amount && parsed.confidence < 0.45) return;

  const id = makeId(
    event.packageName,
    event.title || '',
    event.text || '',
    event.postTime || Date.now()
  );

  const item = await upsertCaptureItem({
    id,
    packageName: event.packageName,
    title: event.title || bank.label,
    body: event.text || '',
    parsed,
    status: 'pending',
  });

  const owner = opts?.userId;
  const highConfidence =
    bundle.prefs.mode === 'auto' &&
    Boolean(owner) &&
    !isGuestUserId(owner!) &&
    parsed.amount != null &&
    parsed.confidence >= 0.75 &&
    parsed.direction !== 'unknown' &&
    parsed.direction !== 'transfer';

  // Don't block the draft UI on ledger writes — auto-save in the background.
  if (highConfidence && owner) {
    void (async () => {
      try {
        const accounts = await listAccounts(true);
        const { expenseId } = await confirmCaptureItem({
          userId: owner,
          item,
          accounts,
        });
        await updateCaptureItem(item.id, { status: 'auto_saved', expenseId });
      } catch {
        // Leave pending for balance check.
      }
    })();
  }
}

/** Wire native listener → queue. Safe no-op on web / Expo Go without native module. */
export function startTransactionCaptureBridge(getUserId: () => string | null | undefined) {
  if (Platform.OS !== 'android') {
    return () => undefined;
  }
  const mod = getBankCaptureModule();
  if (!mod?.addListener) return () => undefined;

  warmCaptureParseBundle();

  const sub = mod.addListener('onBankNotification', (event) => {
    void processPostedNotification(event, { userId: getUserId() ?? null });
  });

  // Replay alerts that arrived while the process was killed (common on OEM battery savers).
  void mod.drainPendingNotifications?.().then((pending) => {
    for (const event of pending) {
      void processPostedNotification(event, { userId: getUserId() ?? null });
    }
  });

  return () => {
    try {
      sub?.remove?.();
    } catch {
      // ignore
    }
  };
}

export async function openNotificationAccessSettings() {
  const mod = getBankCaptureModule();
  if (mod?.openNotificationListenerSettings) {
    await mod.openNotificationListenerSettings();
    return;
  }
}

export async function openBatteryOptimizationSettings() {
  const mod = getBankCaptureModule();
  if (mod?.openBatterySettings) {
    await mod.openBatterySettings();
  }
}

export async function openAutostartSettings() {
  const mod = getBankCaptureModule();
  if (mod?.openAutostartSettings) {
    await mod.openAutostartSettings();
  }
}

export async function getCaptureDeviceHints() {
  const mod = getBankCaptureModule();
  if (mod?.getDeviceHints) {
    return mod.getDeviceHints();
  }
  return null;
}

export async function isNotificationAccessEnabled(): Promise<boolean> {
  const mod = getBankCaptureModule();
  if (mod?.isNotificationAccessEnabled) {
    return Boolean(await mod.isNotificationAccessEnabled());
  }
  return false;
}

export async function isCaptureNativeAvailable(): Promise<boolean> {
  return Boolean(getBankCaptureModule());
}
