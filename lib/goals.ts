import { GOAL_SAVINGS } from '@/constants/Categories';
import { listAccounts, roundMoney, transferBetweenAccounts } from '@/lib/accounts';
import {
  deleteDeviceGoal,
  getDeviceGoal,
  listDeviceGoals,
  upsertDeviceGoal,
} from '@/lib/deviceLedger';
import { createExpense, toDateInputValue } from '@/lib/expenses';
import { isGuest, isGuestUserId } from '@/lib/guest';
import { newUuid } from '@/lib/ids';
import { MAX_MONEY_AMOUNT } from '@/lib/ledgerMath';
import { enqueueDelete, enqueuePut, ensureLocalHydrated, requestSync } from '@/lib/offline';
import { cacheInvalidate, cacheSet, getSessionCacheUser } from '@/lib/sessionCache';

export type Goal = {
  id: string;
  user_id: string;
  title: string;
  target_amount: number;
  saved_amount: number;
  deadline: string | null;
  note: string | null;
  status: 'open' | 'done';
  created_at: string;
};

export async function listGoals(): Promise<Goal[]> {
  if (isGuest()) return cacheSet('goals', [] as Goal[]);
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return cacheSet('goals', [] as Goal[]);
  await ensureLocalHydrated(userId);
  const rows = await listDeviceGoals(userId);
  void requestSync(userId);
  return cacheSet('goals', rows);
}

export async function createGoal(input: {
  userId: string;
  title: string;
  target_amount: number;
  saved_amount?: number;
  deadline?: string | null;
  note?: string | null;
}): Promise<Goal> {
  if (isGuest() || isGuestUserId(input.userId)) {
    throw new Error('Create an account to use goals.');
  }
  const title = input.title.trim();
  if (!title) throw new Error('Enter a goal title.');
  const target = roundMoney(input.target_amount);
  if (!Number.isFinite(target) || target <= 0 || target > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid target amount.');
  }
  const saved = roundMoney(input.saved_amount ?? 0);
  if (!Number.isFinite(saved) || saved < 0 || saved > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid starting saved amount.');
  }
  await ensureLocalHydrated(input.userId);
  const status: Goal['status'] = saved >= target && target > 0 ? 'done' : 'open';
  const goal: Goal = {
    id: newUuid(),
    user_id: input.userId,
    title,
    target_amount: target,
    saved_amount: saved,
    deadline: input.deadline || null,
    note: input.note?.trim() || null,
    status,
    created_at: new Date().toISOString(),
  };
  await upsertDeviceGoal(input.userId, goal);
  await enqueuePut('goals', goal, input.userId, { isNew: true });
  void requestSync(input.userId);
  cacheInvalidate('goals');
  return goal;
}

export async function updateGoal(input: {
  id: string;
  title: string;
  target_amount: number;
  deadline?: string | null;
  note?: string | null;
}): Promise<Goal> {
  if (isGuest()) throw new Error('Create an account to use goals.');
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) throw new Error('Goal not found.');
  await ensureLocalHydrated(userId);
  const existing = await getDeviceGoal(userId, input.id);
  if (!existing) throw new Error('Goal not found.');
  const title = input.title.trim();
  if (!title) throw new Error('Enter a goal title.');
  const target = roundMoney(input.target_amount);
  if (!Number.isFinite(target) || target <= 0 || target > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid target amount.');
  }
  const status: Goal['status'] = existing.saved_amount >= target ? 'done' : 'open';
  const next: Goal = {
    ...existing,
    title,
    target_amount: target,
    deadline: input.deadline !== undefined ? input.deadline || null : existing.deadline,
    note: input.note !== undefined ? input.note?.trim() || null : existing.note,
    status,
  };
  await upsertDeviceGoal(userId, next);
  await enqueuePut('goals', next, userId);
  void requestSync(userId);
  cacheInvalidate('goals');
  return next;
}

export async function addToGoal(
  id: string,
  rawAmount: number,
  fromAccountId?: string | null
): Promise<void> {
  if (isGuest()) throw new Error('Create an account to use goals.');
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) throw new Error('Goal not found.');
  await ensureLocalHydrated(userId);
  const data = await getDeviceGoal(userId, id);
  if (!data) throw new Error('Goal not found.');
  const amount = roundMoney(rawAmount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
    throw new Error('Enter a valid amount.');
  }

  if (fromAccountId) {
    const accounts = await listAccounts();
    const from = accounts.find((a) => a.id === fromAccountId);
    if (!from) throw new Error('Choose an account to take the money from.');
    const spentAt = toDateInputValue(new Date());
    const note = `Goal: ${String(data.title)}`;
    if (from.is_savings) {
      // Money is already in a savings account — never move it to another savings account.
    } else {
      const savings = accounts.find((a) => a.is_savings && a.id !== fromAccountId);
      if (savings) {
        await transferBetweenAccounts({
          userId: from.user_id,
          fromId: fromAccountId,
          toId: savings.id,
          amount,
          date: spentAt,
          note,
        });
      } else {
        await createExpense(from.user_id, {
          amount,
          category: GOAL_SAVINGS,
          note,
          spent_at: spentAt,
          type: 'expense',
          account_id: fromAccountId,
        });
      }
    }
  }

  const saved = roundMoney(Number(data.saved_amount) + amount);
  const status: Goal['status'] = saved >= Number(data.target_amount) ? 'done' : 'open';
  const next: Goal = { ...data, saved_amount: saved, status };
  await upsertDeviceGoal(userId, next);
  await enqueuePut('goals', next, userId);
  void requestSync(userId);
  cacheInvalidate('goals');
  cacheInvalidate('expenses');
  cacheInvalidate('accounts');
}

export async function deleteGoal(id: string): Promise<void> {
  if (isGuest()) return;
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return;
  await ensureLocalHydrated(userId);
  await deleteDeviceGoal(userId, id);
  await enqueueDelete('goals', id, userId);
  void requestSync(userId);
  cacheInvalidate('goals');
}

export function goalProgress(goal: Goal): number {
  if (goal.target_amount <= 0) return 0;
  const pct = (goal.saved_amount / goal.target_amount) * 100;
  if (!Number.isFinite(pct)) return 0;
  return Math.max(0, Math.min(pct, 100));
}
