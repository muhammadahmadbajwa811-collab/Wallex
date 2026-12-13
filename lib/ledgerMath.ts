import {
  isAccountLifecycleCategory,
  isLoanLedgerCategory,
  isLoanMoneyInCategory,
} from '@/constants/Categories';
import type { TxType } from '@/types/expense';

/** Max financial figure that fits Postgres numeric(14,2). */
export const MAX_MONEY_AMOUNT = 999_999_999_999.99;

export function roundMoney(n: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round((num + Math.sign(num) * Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Parse a user-entered money string cleanly:
 * - Handles thousands commas ("12,500.50", South Asian "1,50,000")
 * - Handles European decimal comma ("12,50") when no dot is present and 1-2 decimals follow
 * - Strips spaces and common currency prefixes ("Rs.", "$", "PKR", etc.)
 * - Rejects NaN, Infinity, negatives, zero (unless allowZero), and values above numeric(14,2)
 */
export function parseMoneyInput(
  raw: string | number | null | undefined,
  opts?: { allowZero?: boolean; max?: number }
): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    const rounded = roundMoney(raw);
    const max = opts?.max ?? MAX_MONEY_AMOUNT;
    if (rounded < 0 || rounded > max) return null;
    if (!opts?.allowZero && rounded <= 0) return null;
    return rounded;
  }

  let s = String(raw).trim();
  if (!s) return null;
  // Strip currency codes / symbols and whitespace.
  s = s.replace(/^(?:rs\.?|pkr|usd|eur|gbp|aed|sar|inr|cad|aud|[$€£₹])\s*/i, '');
  s = s.replace(/\s+/g, '');
  if (!s) return null;

  // Reject explicit negative sign or non-numeric garbage early.
  if (s.startsWith('-') || !/^[0-9.,]+$/.test(s)) return null;

  if (s.includes(',') && s.includes('.')) {
    // Commas are thousands separators, dot is decimal.
    s = s.replace(/,/g, '');
  } else if (s.includes(',')) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      // Single comma with 1-2 trailing digits -> European decimal comma ("12,50").
      s = `${parts[0]}.${parts[1]}`;
    } else {
      // Thousands separators ("12,500" or "1,50,000").
      s = s.replace(/,/g, '');
    }
  }

  // Reject multiple dots.
  if ((s.match(/\./g) ?? []).length > 1) return null;

  const num = Number(s);
  if (!Number.isFinite(num)) return null;
  const rounded = roundMoney(num);
  const max = opts?.max ?? MAX_MONEY_AMOUNT;
  if (rounded < 0 || rounded > max) return null;
  if (!opts?.allowZero && rounded <= 0) return null;
  return rounded;
}

export function addDelta(map: Map<string, number>, accountId: string | null | undefined, delta: number) {
  if (!accountId || !Number.isFinite(delta) || Math.abs(delta) < 0.0001) return;
  map.set(accountId, roundMoney((map.get(accountId) ?? 0) + delta));
}

export function ledgerDeltas(row: {
  type?: TxType;
  amount: number;
  account_id?: string | null;
  to_account_id?: string | null;
  category?: string;
  fee_amount?: number | null;
}): Map<string, number> {
  const map = new Map<string, number>();
  const category = row.category ?? '';
  // Lifecycle rows ('Account opened' / 'Account closed') never mutate wallet balances on create/delete.
  if (isAccountLifecycleCategory(category)) return map;

  const type = row.type ?? 'expense';
  const amount = roundMoney(row.amount);
  const fee = roundMoney(row.fee_amount ?? 0);
  if (type === 'loan' || isLoanLedgerCategory(category)) {
    if (isLoanMoneyInCategory(category)) addDelta(map, row.account_id, amount - fee);
    else addDelta(map, row.account_id, -(amount + fee));
    return map;
  }
  if (type === 'transfer') {
    if (row.account_id && row.to_account_id) {
      addDelta(map, row.account_id, -(amount + fee));
      addDelta(map, row.to_account_id, amount);
    }
    return map;
  }
  if (type === 'expense') addDelta(map, row.account_id, -(amount + fee));
  if (type === 'income') addDelta(map, row.account_id, amount - fee);
  return map;
}

export function movesFromDeltas(map: Map<string, number>): { id: string; delta: number }[] {
  return [...map.entries()].map(([id, delta]) => ({ id, delta }));
}
