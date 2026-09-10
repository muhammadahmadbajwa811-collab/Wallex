import { format } from 'date-fns';

import { findCaptureBankByAccountName } from '@/constants/bankPackages';
import type { Account } from '@/constants/Banks';
import { linkExpenseToSubscriptions } from '@/lib/budgets';
import { createExpense } from '@/lib/expenses';
import type { CaptureQueueItem } from '@/lib/transactionCapture/store';
import { updateCaptureItem } from '@/lib/transactionCapture/store';

function matchAccount(accounts: Account[], bankId: string | null, bankLabel: string | null) {
  const open = accounts.filter((a) => !a.is_archived);
  if (bankId || bankLabel) {
    const hit = open.find((a) => {
      const brand = findCaptureBankByAccountName(a.name);
      if (bankId && brand?.id === bankId) return true;
      if (bankLabel && a.name.toLowerCase().includes(bankLabel.toLowerCase())) return true;
      return false;
    });
    if (hit) return hit;
  }
  return open.find((a) => a.kind === 'bank' || a.kind === 'wallet') ?? open[0] ?? null;
}

export async function confirmCaptureItem(opts: {
  userId: string;
  item: CaptureQueueItem;
  accounts: Account[];
  categoryOverride?: string;
  amountOverride?: number;
  accountIdOverride?: string;
}): Promise<{ expenseId: string }> {
  const parsed = opts.item.parsed;
  const amount = opts.amountOverride ?? parsed.amount;
  if (!amount || amount <= 0) {
    throw new Error('Could not read an amount from this notification. Enter it manually.');
  }

  const account =
    (opts.accountIdOverride
      ? opts.accounts.find((a) => a.id === opts.accountIdOverride)
      : null) ?? matchAccount(opts.accounts, parsed.bankId, parsed.bankLabel);

  if (!account) {
    throw new Error('Add a wallet or bank account first, then confirm this transaction.');
  }

  let type: 'expense' | 'income' = 'expense';
  if (parsed.direction === 'income') type = 'income';
  else if (parsed.direction === 'transfer') {
    // Single-leg capture: treat send as expense, receive as income when text says so.
    type = /\b(received|credited|incoming)\b/i.test(opts.item.body + opts.item.title)
      ? 'income'
      : 'expense';
  } else if (parsed.direction === 'atm') type = 'expense';

  const category =
    opts.categoryOverride ||
    (parsed.category === 'Transfer' ? 'Other' : parsed.category) ||
    'Other';

  const noteParts = [
    parsed.merchantHint,
    parsed.bankLabel,
    parsed.direction === 'transfer' ? 'Transfer' : null,
    parsed.direction === 'atm' ? 'ATM / cash' : null,
    // Keep a short body slice only when we have no merchant — helps subscription matching.
    !parsed.merchantHint
      ? (opts.item.body || '').replace(/\s+/g, ' ').trim().slice(0, 80) || null
      : null,
  ].filter(Boolean);

  const displayNote = noteParts.join(' · ').slice(0, 160) || category;
  // Provenance stays in the note for detail screens; list titles strip this prefix.
  const note = `From bank notification · ${displayNote}`.slice(0, 240);

  const expense = await createExpense(opts.userId, {
    amount,
    category,
    note,
    spent_at: format(new Date(opts.item.createdAt), 'yyyy-MM-dd'),
    spent_time: format(new Date(opts.item.createdAt), 'HH:mm'),
    type,
    account_id: account.id,
    to_account_id: null,
    counterparty_bank: parsed.bankLabel || null,
    counterparty_name: parsed.merchantHint || null,
  });

  // If this is Netflix/etc., mark that subscription cycle paid so the schedule
  // does not post a second expense on the selected billing day.
  try {
    await linkExpenseToSubscriptions(expense);
  } catch {
    // Non-fatal: expense already saved.
  }

  await updateCaptureItem(opts.item.id, {
    status: 'confirmed',
    expenseId: expense.id,
  });

  return { expenseId: expense.id };
}

export async function dismissCaptureItem(id: string) {
  await updateCaptureItem(id, { status: 'dismissed' });
}
