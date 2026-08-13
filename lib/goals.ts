import { cacheInvalidate, cacheSet } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';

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

function mapGoal(row: Record<string, unknown>): Goal {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    title: String(row.title),
    target_amount: Number(row.target_amount),
    saved_amount: Number(row.saved_amount),
    deadline: row.deadline == null ? null : String(row.deadline),
    note: row.note == null ? null : String(row.note),
    status: (row.status as Goal['status']) || 'open',
    created_at: String(row.created_at),
  };
}

export async function listGoals(): Promise<Goal[]> {
  const { data, error } = await supabase
    .from('goals')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return cacheSet('goals', (data ?? []).map(mapGoal));
}

export async function createGoal(input: {
  userId: string;
  title: string;
  target_amount: number;
  saved_amount?: number;
  deadline?: string | null;
  note?: string | null;
}): Promise<Goal> {
  const saved = input.saved_amount ?? 0;
  const status = saved >= input.target_amount && input.target_amount > 0 ? 'done' : 'open';
  const { data, error } = await supabase
    .from('goals')
    .insert({
      user_id: input.userId,
      title: input.title.trim(),
      target_amount: input.target_amount,
      saved_amount: saved,
      deadline: input.deadline || null,
      note: input.note?.trim() || null,
      status,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  cacheInvalidate('goals');
  return mapGoal(data);
}

export async function addToGoal(id: string, amount: number): Promise<void> {
  const { data, error } = await supabase.from('goals').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Goal not found');
  const saved = Number(data.saved_amount) + amount;
  const status = saved >= Number(data.target_amount) ? 'done' : 'open';
  const { error: up } = await supabase
    .from('goals')
    .update({ saved_amount: saved, status })
    .eq('id', id);
  if (up) throw new Error(up.message);
  cacheInvalidate('goals');
}

export async function deleteGoal(id: string): Promise<void> {
  const { error } = await supabase.from('goals').delete().eq('id', id);
  if (error) throw new Error(error.message);
  cacheInvalidate('goals');
}

export function goalProgress(goal: Goal): number {
  if (goal.target_amount <= 0) return 0;
  return Math.min((goal.saved_amount / goal.target_amount) * 100, 100);
}
