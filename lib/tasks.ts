import { isGuest, isGuestUserId } from '@/lib/guest';
import {
  deleteDeviceTask,
  listDeviceTasks,
  upsertDeviceTask,
} from '@/lib/deviceLedger';
import { newUuid } from '@/lib/ids';
import { enqueueDelete, enqueuePut, ensureLocalHydrated, requestSync } from '@/lib/offline';
import { cacheInvalidate, cacheSet, getSessionCacheUser } from '@/lib/sessionCache';

export type FinancialTask = {
  id: string;
  user_id: string;
  title: string;
  due_date: string | null;
  amount: number | null;
  note: string | null;
  is_done: boolean;
  created_at: string;
};

export async function listTasks(): Promise<FinancialTask[]> {
  if (isGuest()) return cacheSet('tasks', [] as FinancialTask[]);
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return cacheSet('tasks', [] as FinancialTask[]);
  await ensureLocalHydrated(userId);
  const rows = await listDeviceTasks(userId);
  void requestSync(userId);
  return cacheSet('tasks', rows);
}

export async function createTask(input: {
  userId: string;
  title: string;
  due_date?: string | null;
  amount?: number | null;
  note?: string | null;
}): Promise<FinancialTask> {
  if (isGuest() || isGuestUserId(input.userId)) {
    throw new Error('Create an account to use tasks.');
  }
  const task: FinancialTask = {
    id: newUuid(),
    user_id: input.userId,
    title: input.title.trim(),
    due_date: input.due_date || null,
    amount: input.amount ?? null,
    note: input.note?.trim() || null,
    is_done: false,
    created_at: new Date().toISOString(),
  };
  await upsertDeviceTask(input.userId, task);
  await enqueuePut('financial_tasks', task, input.userId);
  void requestSync(input.userId);
  cacheInvalidate('tasks');
  return task;
}

export async function toggleTaskDone(id: string, is_done: boolean): Promise<void> {
  if (isGuest()) return;
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return;
  const existing = (await listDeviceTasks(userId)).find((t) => t.id === id);
  if (!existing) return;
  const next = { ...existing, is_done };
  await upsertDeviceTask(userId, next);
  await enqueuePut('financial_tasks', next, userId);
  void requestSync(userId);
  cacheInvalidate('tasks');
}

export async function deleteTask(id: string): Promise<void> {
  if (isGuest()) return;
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return;
  await deleteDeviceTask(userId, id);
  await enqueueDelete('financial_tasks', id, userId);
  void requestSync(userId);
  cacheInvalidate('tasks');
}
