import AsyncStorage from '@react-native-async-storage/async-storage';
import { format } from 'date-fns';

import { findCaptureBankByAccountName } from '@/constants/bankPackages';
import type { Account } from '@/constants/Banks';
import { transferBetweenAccounts } from '@/lib/accounts';
import { linkExpenseToSubscriptions } from '@/lib/budgets';
import { createExpense } from '@/lib/expenses';
import { markCaptureSeen } from './dedupe';
import { getCapturePrefs } from './prefs';
import { getCaptureItem, updateCaptureItem } from './store';
import type { CaptureQueueItem } from './types';

/** Per-item mutex preventing concurrent auto-save and manual Confirm double-posting. */
const inFlightIds = new Set<string>();

async function readUserCurrency(userId: string): Promise<string> {
  try {
    const scoped = await AsyncStorage.getItem(`wallex_currency:${userId}`);
    if (scoped && scoped.trim()) return scoped.trim().toUpperCase();
    const fallback = await AsyncStorage.getItem('wallex_currency');
    if (fallback && fallback.trim()) return fallback.trim().toUpperCase();
  } catch {
    // ignore storage read error
  }
  return 'PKR';
}

export function matchAccountForBank(opts: {
  accounts: Account[];
  bankId: string | null;
  bankLabel: string | null;
  packageName?: string | null;
  bankAccountMap?: Record<string, string>;
  customPackageAccountId?: string | null;
  /** When false (used in auto mode / unlinked bank check), never fall back to an unrelated account. */
  allowFallback?: boolean;
}): Account | null {
  const open = opts.accounts.filter((a) => !a.is_archived);
  if (open.length === 0) return null;

  // 1. Explicit custom-package account mapping
  if (opts.customPackageAccountId) {
    const exact = open.find((a) => a.id === opts.customPackageAccountId);
    if (exact) return exact;
  }

  // 2. Explicit bank -> Wallex account mapping configured by user
  if (opts.bankId && opts.bankAccountMap?.[opts.bankId]) {
    const mapped = open.find((a) => a.id === opts.bankAccountMap![opts.bankId!]);
    if (mapped) return mapped;
  }

  // 3. Brand match against open accounts (bank/wallet preferred over cash)
  if (opts.bankId || opts.bankLabel) {
    const hit = open.find((a) => {
      if (a.kind === 'cash') return false;
      const brand = findCaptureBankByAccountName(a.name);
      if (opts.bankId && brand?.id === opts.bankId) return true;
      if (opts.bankLabel && a.name.toLowerCase().includes(opts.bankLabel.toLowerCase())) {
        return true;
      }
      return false;
    });
    if (hit) return hit;
  }

  if (opts.allowFallback === false) return null;
  return open.find((a) => a.kind === 'bank' || a.kind === 'wallet') ?? open[0] ?? null;
}

export function defaultTxTypeForItem(item: CaptureQueueItem): 'expense' | 'income' | 'transfer' {
  if (item.isSelfTransferCandidate) return 'transfer';
  const dir = item.parsed.direction;
  if (dir === 'income') return 'income';
  if (dir === 'transfer') {
    if (/\b(received|credited|incoming)\b/i.test(`${item.title} ${item.body}`)) {
      return 'income';
    }
    return 'expense';
  }
  return 'expense';
}

export async function confirmCaptureItem(opts: {
  userId: string;
  item: CaptureQueueItem;
  accounts: Account[];
  typeOverride?: 'expense' | 'income' | 'transfer';
  categoryOverride?: string;
  amountOverride?: number;
  feeOverride?: number;
  accountIdOverride?: string;
  toAccountIdOverride?: string;
  noteOverride?: string;
  /** True when triggered by automatic background capture (stricter account + currency match). */
  isAuto?: boolean;
}): Promise<{ expenseId: string }> {
  if (inFlightIds.has(opts.item.id)) {
    throw new Error('Already saving this notification.');
  }

  inFlightIds.add(opts.item.id);
  try {
    // Re-read the live item inside the mutex to prevent stale-object double posting.
    const liveItem = (await getCaptureItem(opts.item.id, opts.userId)) ?? opts.item;
    if (liveItem.status === 'confirmed' || liveItem.status === 'auto_saved') {
      if (liveItem.expenseId) return { expenseId: liveItem.expenseId };
    }
    if (liveItem.status === 'dismissed') {
      throw new Error('This notification was already dismissed.');
    }

    const parsed = liveItem.parsed;
    const amount = opts.amountOverride ?? parsed.amount;
    if (!amount || !Number.isFinite(amount) || amount <= 0) {
      throw new Error('Enter a valid amount before confirming.');
    }

    const feeAmount =
      opts.feeOverride !== undefined ? opts.feeOverride : (parsed.feeAmount ?? 0);
    if (!Number.isFinite(feeAmount) || feeAmount < 0) {
      throw new Error('Fee must be zero or positive.');
    }

    if (opts.isAuto && parsed.currency) {
      const userCurrency = await readUserCurrency(opts.userId);
      if (parsed.currency.toUpperCase() !== userCurrency) {
        throw new Error(
          `Alert currency (${parsed.currency}) differs from your Wallex currency (${userCurrency}). Confirm in Balance checks.`
        );
      }
    }

    const prefs = await getCapturePrefs(opts.userId);
    const customPkg = prefs.customPackages.find(
      (c) => c.packageName === liveItem.packageName.toLowerCase()
    );

    const account =
      (opts.accountIdOverride
        ? opts.accounts.find((a) => a.id === opts.accountIdOverride && !a.is_archived)
        : null) ??
      matchAccountForBank({
        accounts: opts.accounts,
        bankId: parsed.bankId,
        bankLabel: parsed.bankLabel,
        packageName: liveItem.packageName,
        bankAccountMap: prefs.bankAccountMap,
        customPackageAccountId: customPkg?.accountId,
        allowFallback: !opts.isAuto,
      });

    if (!account) {
      const bankHint = parsed.bankLabel || 'this bank';
      throw new Error(
        opts.isAuto
          ? `No matching Wallex account found for ${bankHint}. Add ${bankHint} in Wallet or pick an account.`
          : `Add a ${bankHint} account first or pick an account via Edit.`
      );
    }

    const txType = opts.typeOverride ?? defaultTxTypeForItem(liveItem);
    const eventDate = new Date(liveItem.postTime || Date.parse(liveItem.createdAt) || Date.now());
    const spentAt = format(eventDate, 'yyyy-MM-dd');
    const spentTime = format(eventDate, 'HH:mm');

    const defaultNoteParts = [
      parsed.merchantHint,
      parsed.direction === 'atm' ? 'ATM / cash' : null,
      parsed.rail === 'raast' ? 'Raast' : parsed.rail === 'ibft' ? 'IBFT' : null,
      !parsed.merchantHint
        ? (liveItem.body || '').replace(/\s+/g, ' ').trim().slice(0, 90) || null
        : null,
    ].filter(Boolean);

    const displayNote =
      opts.noteOverride?.trim() || defaultNoteParts.join(' · ').slice(0, 180) || parsed.category;
    const note = displayNote.slice(0, 240);

    let savedId = '';

    if (txType === 'transfer') {
      const toAccountId = opts.toAccountIdOverride ?? liveItem.suggestedToAccountId ?? null;
      if (!toAccountId) {
        throw new Error('Choose a destination account for this transfer.');
      }
      if (toAccountId === account.id) {
        throw new Error('Source and destination accounts must be different.');
      }
      const destAcct = opts.accounts.find((a) => a.id === toAccountId && !a.is_archived);
      if (!destAcct) {
        throw new Error('Destination account is unavailable or archived.');
      }
      savedId = await transferBetweenAccounts({
        userId: opts.userId,
        fromId: account.id,
        toId: toAccountId,
        amount,
        fee_amount: feeAmount,
        note: opts.noteOverride?.trim() || `Self-transfer · ${account.name} to ${destAcct.name}`,
        date: spentAt,
        spent_time: spentTime,
      });

      if (liveItem.pairedItemId) {
        await updateCaptureItem(
          liveItem.pairedItemId,
          { status: 'dismissed', lastError: undefined },
          opts.userId
        ).catch(() => undefined);
      }
    } else {
      const category =
        opts.categoryOverride?.trim() ||
        (parsed.category === 'Transfer' ? 'Other' : parsed.category) ||
        'Other';

      const expense = await createExpense(opts.userId, {
        amount,
        fee_amount: feeAmount,
        category,
        note,
        spent_at: spentAt,
        spent_time: spentTime,
        type: txType,
        account_id: account.id,
        to_account_id: null,
        counterparty_bank: parsed.counterpartyBank || null,
        counterparty_name: parsed.merchantHint || null,
      });
      savedId = expense.id;

      try {
        await linkExpenseToSubscriptions(expense);
      } catch {
        // Non-fatal: expense already recorded.
      }
    }

    await markCaptureSeen(opts.userId, liveItem.fingerprint, liveItem.sbnKey, {
      amount: parsed.amount,
      direction: parsed.direction,
      txRef: parsed.txRef,
      bankId: parsed.bankId,
      sourceChannel: liveItem.sourceChannel ?? parsed.sourceChannel ?? 'bank_app',
      postTime: liveItem.postTime,
    });
    await updateCaptureItem(
      liveItem.id,
      {
        status: opts.isAuto ? 'auto_saved' : 'confirmed',
        expenseId: savedId,
        needsAccountCreation: false,
        lastError: undefined,
      },
      opts.userId
    );

    return { expenseId: savedId };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not save transaction.';
    await updateCaptureItem(opts.item.id, { lastError: message }, opts.userId).catch(
      () => undefined
    );
    throw err;
  } finally {
    inFlightIds.delete(opts.item.id);
  }
}

export async function dismissCaptureItem(id: string, userId?: string | null, fingerprint?: string) {
  if (userId) {
    const item = await getCaptureItem(id, userId).catch(() => null);
    const fp = fingerprint || item?.fingerprint;
    if (fp) {
      await markCaptureSeen(userId, fp, item?.sbnKey, {
        amount: item?.parsed.amount,
        direction: item?.parsed.direction,
        txRef: item?.parsed.txRef,
        bankId: item?.parsed.bankId,
        sourceChannel: item?.sourceChannel ?? item?.parsed.sourceChannel ?? 'bank_app',
        postTime: item?.postTime,
      });
    }
  }
  await updateCaptureItem(id, { status: 'dismissed', lastError: undefined }, userId);
}
