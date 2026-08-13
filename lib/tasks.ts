import { cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';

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

function mapTask(row: Record<string, unknown>): FinancialTask {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    title: String(row.title),
    due_date: row.due_date == null ? null : String(row.due_date),
    amount: row.amount == null ? null : Number(row.amount),
    note: row.note == null ? null : String(row.note),
    is_done: Boolean(row.is_done),
    created_at: String(row.created_at),
  };
}

export async function listTasks(): Promise<FinancialTask[]> {
  const { data, error } = await supabase
    .from('financial_tasks')
    .select('*')
    .order('is_done', { ascending: true })
    .order('due_date', { ascending: true, nullsFirst: false });
  if (error) throw new Error(error.message);
  return cacheSet('tasks', (data ?? []).map(mapTask));
}

export async function createTask(input: {
  userId: string;
  title: string;
  due_date?: string | null;
  amount?: number | null;
  note?: string | null;
}): Promise<FinancialTask> {
  const { data, error } = await supabase
    .from('financial_tasks')
    .insert({
      user_id: input.userId,
      title: input.title.trim(),
      due_date: input.due_date || null,
      amount: input.amount ?? null,
      note: input.note?.trim() || null,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  cacheInvalidate('tasks');
  return mapTask(data);
}

export async function toggleTaskDone(id: string, is_done: boolean): Promise<void> {
  const { error } = await supabase.from('financial_tasks').update({ is_done }).eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('tasks');
}

export async function deleteTask(id: string): Promise<void> {
  const { error } = await supabase.from('financial_tasks').delete().eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('tasks');
}
