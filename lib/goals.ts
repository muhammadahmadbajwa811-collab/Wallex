import { GOAL_SAVINGS } from '@/constants/Categories';
import { listAccounts, transferBetweenAccounts } from '@/lib/accounts';
import { isGuest, isGuestUserId } from '@/lib/guest';
import {
  deleteDeviceGoal,
  getDeviceGoal,
  listDeviceGoals,
  upsertDeviceGoal,
} from '@/lib/deviceLedger';
import { createExpense, toDateInputValue } from '@/lib/expenses';
import { newUuid } from '@/lib/ids';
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
  const saved = input.saved_amount ?? 0;
  const status = saved >= input.target_amount && input.target_amount > 0 ? 'done' : 'open';
  const goal: Goal = {
    id: newUuid(),
    user_id: input.userId,
    title: input.title.trim(),
    target_amount: input.target_amount,
    saved_amount: saved,
    deadline: input.deadline || null,
    note: input.note?.trim() || null,
    status,
    created_at: new Date().toISOString(),
  };
  await upsertDeviceGoal(input.userId, goal);
  await enqueuePut('goals', goal, input.userId);
  void requestSync(input.userId);
  cacheInvalidate('goals');
  return goal;
}

export async function addToGoal(id: string, amount: number, fromAccountId?: string | null): Promise<void> {
  if (isGuest()) throw new Error('Create an account to use goals.');
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) throw new Error('Goal not found');
  const data = await getDeviceGoal(userId, id);
  if (!data) throw new Error('Goal not found');
  if (amount <= 0) throw new Error('Enter a valid amount.');

  if (fromAccountId) {
    const accounts = await listAccounts();
    const from = accounts.find((a) => a.id === fromAccountId);
    if (!from) throw new Error('Choose an account to take the money from.');
    const savings = accounts.find((a) => a.is_savings && a.id !== fromAccountId);
    const spentAt = toDateInputValue(new Date());
    const note = `Goal: ${String(data.title)}`;
    if (from.is_savings && !savings) {
      // Money is already in savings — only update the tracker.
    } else if (savings) {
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

  const saved = Number(data.saved_amount) + amount;
  const status: Goal['status'] = saved >= Number(data.target_amount) ? 'done' : 'open';
  const next = { ...data, saved_amount: saved, status };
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
  await deleteDeviceGoal(userId, id);
  await enqueueDelete('goals', id, userId);
  void requestSync(userId);
  cacheInvalidate('goals');
}

export function goalProgress(goal: Goal): number {
  if (goal.target_amount <= 0) return 0;
  return Math.min((goal.saved_amount / goal.target_amount) * 100, 100);
}
