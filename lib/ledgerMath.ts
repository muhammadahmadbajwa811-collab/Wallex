import { isLoanLedgerCategory, isLoanMoneyInCategory } from '@/constants/Categories';
import type { TxType } from '@/types/expense';

export function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function addDelta(map: Map<string, number>, accountId: string | null | undefined, delta: number) {
  if (!accountId || !delta) return;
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
  const type = row.type ?? 'expense';
  const amount = roundMoney(row.amount);
  const fee = roundMoney(row.fee_amount ?? 0);
  const category = row.category ?? '';
  if (type === 'loan' || isLoanLedgerCategory(category)) {
    if (isLoanMoneyInCategory(category)) addDelta(map, row.account_id, amount);
    else addDelta(map, row.account_id, -amount);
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
