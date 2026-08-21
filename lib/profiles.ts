import type { Profile } from '@/types/expense';
import { isGuestUserId } from '@/lib/guest';
import { supabase } from '@/lib/supabase';

function mapProfile(data: Record<string, unknown>): Profile {
  return {
    user_id: String(data.user_id),
    display_name: data.display_name == null ? null : String(data.display_name),
    theme: (data.theme as Profile['theme']) || 'light',
    currency: String(data.currency || 'PKR'),
    onboarding_done: Boolean(data.onboarding_done),
    notify_daily: Boolean(data.notify_daily),
    notify_budget: data.notify_budget !== false,
    avatar_path: data.avatar_path == null ? null : String(data.avatar_path),
    phone: data.phone == null ? null : String(data.phone),
    age: data.age == null ? null : Number(data.age),
  };
}

function guestProfile(userId: string): Profile {
  return {
    user_id: userId,
    display_name: 'Guest',
    theme: 'light',
    currency: 'PKR',
    onboarding_done: true,
    notify_daily: false,
    notify_budget: false,
    avatar_path: null,
    phone: null,
    age: null,
  };
}

export async function getProfile(userId: string): Promise<Profile | null> {
  if (isGuestUserId(userId)) return guestProfile(userId);
  const { data, error } = await supabase.from('profiles').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return mapProfile(data as Record<string, unknown>);
}

export async function ensureProfile(userId: string) {
  if (isGuestUserId(userId)) return guestProfile(userId);
  const existing = await getProfile(userId);
  if (existing) return existing;

  const { error } = await supabase.from('profiles').insert({
    user_id: userId,
    theme: 'light',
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
  if (isGuestUserId(userId)) return guestProfile(userId);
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
  if (patch.avatar_path !== undefined) payload.avatar_path = patch.avatar_path;
  if (patch.phone !== undefined) payload.phone = patch.phone;
  if (patch.age !== undefined) payload.age = patch.age;

  const { data, error } = await supabase
    .from('profiles')
    .update(payload)
    .eq('user_id', userId)
    .select('*')
    .maybeSingle();

  if (error) {
    // Older DBs may not have avatar_path yet
    if (patch.avatar_path !== undefined && /avatar_path/i.test(error.message)) {
      throw new Error('Run schema_v6_profile.sql in Supabase to enable profile photos.');
    }
    if ((patch.phone !== undefined || patch.age !== undefined) && /phone|age/i.test(error.message)) {
      throw new Error('Run schema_v24_profile_details.sql in Supabase to save phone and age.');
    }
    throw new Error(error.message);
  }
  if (!data) {
    const { error: upError } = await supabase.from('profiles').upsert({
      user_id: userId,
      theme: patch.theme ?? 'light',
      currency: patch.currency ?? 'PKR',
      onboarding_done: patch.onboarding_done ?? false,
      display_name: patch.display_name ?? null,
      notify_daily: patch.notify_daily ?? false,
      notify_budget: patch.notify_budget ?? true,
      avatar_path: patch.avatar_path ?? null,
      updated_at: new Date().toISOString(),
    });
    if (upError) throw new Error(upError.message);
  }
}

export async function getAvatarSignedUrl(avatarPath: string | null | undefined): Promise<string | null> {
  if (!avatarPath) return null;
  const { data, error } = await supabase.storage.from('avatars').createSignedUrl(avatarPath, 60 * 60);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function uploadAvatar(userId: string, localUri: string): Promise<string> {
  const response = await fetch(localUri);
  const blob = await response.blob();
  const ext = localUri.toLowerCase().includes('.png') ? 'png' : 'jpg';
  const path = `${userId}/avatar-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('avatars').upload(path, blob, {
    contentType: blob.type || `image/${ext}`,
    upsert: true,
  });
  if (error) throw new Error(error.message);
  await updateProfile(userId, { avatar_path: path });
  return path;
}

export async function deleteOwnAccount(): Promise<void> {
  const { error } = await supabase.rpc('delete_own_account');
  if (error) {
    if (/function|does not exist|schema cache/i.test(error.message)) {
      throw new Error('Run schema_v6_profile.sql in Supabase SQL Editor to enable account deletion.');
    }
    throw new Error(error.message);
  }
}

export function friendlyDbError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? 'Something went wrong');
  if (
    /does not exist|could not find the table|schema cache|relation .* does not exist/i.test(msg)
  ) {
    return 'Database table missing. Run schema.sql then schema_v2 through schema_v24 in the Supabase SQL Editor.';
  }
  if (/row-level security|permission denied|violates/i.test(msg)) {
    return `Permission/database rule blocked this action: ${msg}`;
  }
  return msg;
}
