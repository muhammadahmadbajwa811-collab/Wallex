import type { Profile } from '@/types/expense';
import { supabase } from '@/lib/supabase';

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase.from('profiles').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    user_id: String(data.user_id),
    display_name: data.display_name == null ? null : String(data.display_name),
    theme: (data.theme as Profile['theme']) || 'system',
    currency: String(data.currency || 'PKR'),
    onboarding_done: Boolean(data.onboarding_done),
    notify_daily: Boolean(data.notify_daily),
    notify_budget: data.notify_budget !== false,
  };
}

export async function ensureProfile(userId: string) {
  const existing = await getProfile(userId);
  if (existing) return existing;

  const { error } = await supabase.from('profiles').insert({
    user_id: userId,
    theme: 'system',
    currency: 'PKR',
    onboarding_done: false,
    display_name: null,
  });

  // Race / already exists
  if (error && !/duplicate|unique/i.test(error.message)) {
    throw new Error(error.message);
  }
  return (await getProfile(userId))!;
}

export async function updateProfile(userId: string, patch: Partial<Profile>) {
  await ensureProfile(userId);

  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.display_name !== undefined) payload.display_name = patch.display_name;
  if (patch.theme !== undefined) payload.theme = patch.theme;
  if (patch.currency !== undefined) payload.currency = patch.currency;
  if (patch.onboarding_done !== undefined) payload.onboarding_done = patch.onboarding_done;
  if (patch.notify_daily !== undefined) payload.notify_daily = patch.notify_daily;
  if (patch.notify_budget !== undefined) payload.notify_budget = patch.notify_budget;

  const { data, error } = await supabase
    .from('profiles')
    .update(payload)
    .eq('user_id', userId)
    .select('*')
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) {
    // Fallback upsert if update matched nothing
    const { error: upError } = await supabase.from('profiles').upsert({
      user_id: userId,
      theme: patch.theme ?? 'system',
      currency: patch.currency ?? 'PKR',
      onboarding_done: patch.onboarding_done ?? false,
      display_name: patch.display_name ?? null,
      notify_daily: patch.notify_daily ?? false,
      notify_budget: patch.notify_budget ?? true,
      updated_at: new Date().toISOString(),
    });
    if (upError) throw new Error(upError.message);
  }
}

export function friendlyDbError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? 'Something went wrong');
  if (
    /does not exist|could not find the table|schema cache|relation .* does not exist/i.test(msg)
  ) {
    return 'Database table missing. Run schema.sql then schema_v2.sql (and schema_v2_fix.sql) in Supabase SQL Editor.';
  }
  if (/row-level security|permission denied|violates/i.test(msg)) {
    return `Permission/database rule blocked this action: ${msg}`;
  }
  return msg;
}
