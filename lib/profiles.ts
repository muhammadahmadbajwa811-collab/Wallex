import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Profile } from '@/types/expense';
import { getDeviceProfile, setDeviceProfile } from '@/lib/deviceLedger';
import { getGuestDisplayName, isGuestUserId, setGuestDisplayName } from '@/lib/guest';
import { isNetworkError } from '@/lib/network';
import { enqueuePut, ensureLocalHydrated, requestSync } from '@/lib/offline';
import { isLocalReceiptPath, receiptDisplayUri } from '@/lib/receipts';
import { supabase } from '@/lib/supabase';

const AVATAR_URL_CACHE_KEY = 'expense_tracker_avatar_signed_v1';
/** Signed URLs last 60m — refresh a bit early and reuse so the photo never blinks away. */
const AVATAR_SIGNED_TTL_MS = 50 * 60 * 1000;
const AVATAR_STALE_OK_MS = 7 * 24 * 60 * 60 * 1000;

type AvatarUrlCache = {
  path: string;
  url: string;
  expiresAt: number;
};

const avatarMemory = new Map<string, AvatarUrlCache>();
let avatarDiskHydrated = false;
let avatarDisk: Record<string, AvatarUrlCache> = {};

async function hydrateAvatarDisk() {
  if (avatarDiskHydrated) return;
  avatarDiskHydrated = true;
  try {
    const raw = await AsyncStorage.getItem(AVATAR_URL_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, AvatarUrlCache>;
    if (parsed && typeof parsed === 'object') {
      avatarDisk = parsed;
      for (const [path, entry] of Object.entries(parsed)) {
        if (entry?.url && entry?.expiresAt) avatarMemory.set(path, entry);
      }
    }
  } catch {
    // ignore
  }
}

async function persistAvatarEntry(entry: AvatarUrlCache) {
  avatarMemory.set(entry.path, entry);
  avatarDisk[entry.path] = entry;
  try {
    await AsyncStorage.setItem(AVATAR_URL_CACHE_KEY, JSON.stringify(avatarDisk));
  } catch {
    // ignore
  }
}

/** Instant cached URL if still fresh enough to show (may be near expiry). */
export function peekCachedAvatarUrl(avatarPath: string | null | undefined): string | null {
  if (!avatarPath) return null;
  if (isLocalReceiptPath(avatarPath)) return receiptDisplayUri(avatarPath);
  const hit = avatarMemory.get(avatarPath) ?? avatarDisk[avatarPath];
  if (!hit?.url) return null;
  if (hit.expiresAt + AVATAR_STALE_OK_MS < Date.now()) return null;
  return hit.url;
}

export function clearAvatarUrlCache(avatarPath?: string | null) {
  if (avatarPath) {
    avatarMemory.delete(avatarPath);
    delete avatarDisk[avatarPath];
  } else {
    avatarMemory.clear();
    avatarDisk = {};
  }
  void AsyncStorage.setItem(AVATAR_URL_CACHE_KEY, JSON.stringify(avatarDisk)).catch(() => undefined);
}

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
    display_name: getGuestDisplayName() || 'Guest',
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

function fallbackProfile(userId: string): Profile {
  return {
    user_id: userId,
    display_name: null,
    theme: 'light',
    currency: 'PKR',
    onboarding_done: false,
    notify_daily: false,
    notify_budget: true,
    avatar_path: null,
    phone: null,
    age: null,
  };
}

export async function getProfile(userId: string): Promise<Profile | null> {
  if (isGuestUserId(userId)) return guestProfile(userId);
  await ensureLocalHydrated(userId);
  const local = await getDeviceProfile(userId);
  if (local) {
    void (async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('user_id', userId)
          .maybeSingle();
        if (error || !data) return;
        await setDeviceProfile(userId, mapProfile(data as Record<string, unknown>));
      } catch {
        // Keep the phone copy.
      }
    })();
    return local;
  }
  try {
    const { data, error } = await supabase.from('profiles').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const mapped = mapProfile(data as Record<string, unknown>);
    await setDeviceProfile(userId, mapped);
    return mapped;
  } catch (err) {
    if (isNetworkError(err)) return fallbackProfile(userId);
    throw err;
  }
}

export async function ensureProfile(userId: string) {
  if (isGuestUserId(userId)) return guestProfile(userId);
  await ensureLocalHydrated(userId);
  const existing = await getProfile(userId);
  if (existing) return existing;

  const created = fallbackProfile(userId);
  await setDeviceProfile(userId, created);
  await enqueuePut('profiles', created, userId);
  void requestSync(userId);
  return created;
}

export async function updateProfile(userId: string, patch: Partial<Profile>) {
  if (isGuestUserId(userId)) {
    if (patch.display_name !== undefined) {
      await setGuestDisplayName(patch.display_name);
    }
    return guestProfile(userId);
  }
  const current = await ensureProfile(userId);
  const next: Profile = { ...current, ...patch, user_id: userId };
  await setDeviceProfile(userId, next);
  await enqueuePut('profiles', next, userId);
  void requestSync(userId);
  return next;
}

export async function getAvatarSignedUrl(avatarPath: string | null | undefined): Promise<string | null> {
  if (!avatarPath) return null;
  const trimmed = avatarPath.trim();
  if (!trimmed) return null;

  // Already a usable display URI
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:')) return trimmed;
  if (isLocalReceiptPath(trimmed)) return receiptDisplayUri(trimmed);

  await hydrateAvatarDisk();
  const now = Date.now();
  const cached = avatarMemory.get(trimmed) ?? avatarDisk[trimmed];
  if (cached?.url && cached.expiresAt > now + 60_000) {
    return cached.url;
  }

  try {
    const { data, error } = await supabase.storage.from('avatars').createSignedUrl(trimmed, 60 * 60);
    if (!error && data?.signedUrl) {
      const entry: AvatarUrlCache = {
        path: trimmed,
        url: data.signedUrl,
        expiresAt: now + AVATAR_SIGNED_TTL_MS,
      };
      await persistAvatarEntry(entry);
      return entry.url;
    }

    // Public bucket / misconfigured signing — still try a public URL.
    const pub = supabase.storage.from('avatars').getPublicUrl(trimmed);
    if (pub?.data?.publicUrl) {
      const entry: AvatarUrlCache = {
        path: trimmed,
        url: pub.data.publicUrl,
        expiresAt: now + AVATAR_SIGNED_TTL_MS,
      };
      await persistAvatarEntry(entry);
      return entry.url;
    }

    return cached?.url ?? null;
  } catch {
    return cached?.url ?? null;
  }
}

/** Prefer profile avatar; fall back to Google/OAuth picture so Home never goes blank. */
export function authPictureUrl(meta: Record<string, unknown> | null | undefined): string | null {
  if (!meta) return null;
  for (const key of ['avatar_url', 'picture', 'photoURL', 'photo_url']) {
    const value = meta[key];
    if (typeof value === 'string' && /^https?:\/\//i.test(value.trim())) return value.trim();
  }
  return null;
}

export async function resolveAvatarDisplayUrl(opts: {
  avatarPath?: string | null;
  authMeta?: Record<string, unknown> | null;
  userId?: string | null;
}): Promise<string | null> {
  let path = opts.avatarPath?.trim() || null;

  // Local profile sometimes lags the cloud — pull avatar_path once if missing.
  if (!path && opts.userId && !isGuestUserId(opts.userId)) {
    try {
      const { data } = await supabase
        .from('profiles')
        .select('avatar_path')
        .eq('user_id', opts.userId)
        .maybeSingle();
      const cloudPath = data?.avatar_path ? String(data.avatar_path) : null;
      if (cloudPath) {
        path = cloudPath;
        const local = await getDeviceProfile(opts.userId);
        if (local && local.avatar_path !== cloudPath) {
          await setDeviceProfile(opts.userId, { ...local, avatar_path: cloudPath });
        }
      }
    } catch {
      // ignore — fall through to OAuth picture
    }
  }

  const fromPath = await getAvatarSignedUrl(path);
  if (fromPath) return fromPath;
  return authPictureUrl(opts.authMeta);
}

export async function uploadAvatar(userId: string, localUri: string): Promise<string> {
  // Durable local copy first — blob: URIs die on refresh (especially on web).
  let durableLocal = localUri;
  try {
    const { persistReceiptLocally } = await import('@/lib/receipts');
    durableLocal = await persistReceiptLocally(userId, localUri);
  } catch {
    durableLocal = localUri;
  }

  try {
    const response = await fetch(localUri);
    const blob = await response.blob();
    const ext = localUri.toLowerCase().includes('.png') ? 'png' : 'jpg';
    const path = `${userId}/avatar-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('avatars').upload(path, blob, {
      contentType: blob.type || `image/${ext}`,
      upsert: true,
    });
    if (error) throw new Error(error.message);
    clearAvatarUrlCache();
    await updateProfile(userId, { avatar_path: path });
    // Warm cache with a signed URL so Home can show it immediately.
    void getAvatarSignedUrl(path);
    return path;
  } catch (err) {
    if (!isNetworkError(err) && !/storage|bucket|row-level|policy|not found/i.test(String((err as Error)?.message || err))) {
      // Still keep a local photo rather than leaving the header blank.
    }
    clearAvatarUrlCache();
    await updateProfile(userId, { avatar_path: durableLocal });
    return durableLocal;
  }
}

export async function deleteOwnAccount(userId?: string): Promise<void> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  const uid = userId || sessionData.session?.user?.id;
  if (!uid) throw new Error('Not signed in.');

  const { error } = await supabase.rpc('delete_own_account');
  if (error) {
    if (/function|does not exist|schema cache/i.test(error.message)) {
      throw new Error(
        'Account deletion is not set up on the server. Run schema_v25_delete_account.sql in the Supabase SQL Editor, then try again.'
      );
    }
    throw new Error(error.message);
  }

  // Local copy must go too, or a later sync could look like the account still has data.
  try {
    const { clearAllDeviceDataForUser } = await import('@/lib/deviceLedger');
    await clearAllDeviceDataForUser(uid);
  } catch {
    // Best-effort local wipe.
  }

  // Drop the JWT so the client cannot keep acting as a deleted user.
  await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
}

export function friendlyDbError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? 'Something went wrong');
  if (
    /does not exist|could not find the table|schema cache|relation .* does not exist/i.test(msg)
  ) {
    return 'Database table missing. Run schema.sql then schema_v2 through schema_v25 in the Supabase SQL Editor.';
  }
  if (/row-level security|permission denied|violates/i.test(msg)) {
    return `Permission/database rule blocked this action: ${msg}`;
  }
  if (/auth row could not be deleted|Not authenticated/i.test(msg)) {
    return msg;
  }
  return msg;
}
