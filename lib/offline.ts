import AsyncStorage from '@react-native-async-storage/async-storage';

import { createExpense } from '@/lib/expenses';
import type { ExpenseInsert } from '@/types/expense';

const DRAFTS_KEY = 'expense_tracker_offline_drafts';

export type OfflineDraft = ExpenseInsert & { id: string; createdAt: string };

export async function saveOfflineDraft(draft: ExpenseInsert): Promise<void> {
  const raw = await AsyncStorage.getItem(DRAFTS_KEY);
  const list: OfflineDraft[] = raw ? JSON.parse(raw) : [];
  list.push({
    ...draft,
    id: `${Date.now()}`,
    createdAt: new Date().toISOString(),
  });
  await AsyncStorage.setItem(DRAFTS_KEY, JSON.stringify(list));
}

export async function listOfflineDrafts(): Promise<OfflineDraft[]> {
  const raw = await AsyncStorage.getItem(DRAFTS_KEY);
  return raw ? JSON.parse(raw) : [];
}

export async function clearOfflineDrafts(): Promise<void> {
  await AsyncStorage.removeItem(DRAFTS_KEY);
}

export async function syncOfflineDrafts(userId: string): Promise<number> {
  const drafts = await listOfflineDrafts();
  if (!drafts.length) return 0;
  const remaining: OfflineDraft[] = [];
  let synced = 0;
  for (const draft of drafts) {
    try {
      const { id: _id, createdAt: _c, ...payload } = draft;
      await createExpense(userId, payload);
      synced += 1;
    } catch {
      remaining.push(draft);
    }
  }
  await AsyncStorage.setItem(DRAFTS_KEY, JSON.stringify(remaining));
  return synced;
}
