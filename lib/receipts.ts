import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import { isGuestUserId } from '@/lib/guest';
import { isUuid, newUuid } from '@/lib/ids';
import { cloudSyncEnabled, getStorageMode } from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';

const LOCAL_PREFIX = 'local-file:';
const ALLOWED_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'gif']);

export function safeImageExtension(uriOrPath: string): string {
  const clean = uriOrPath.split('?')[0].split('#')[0];
  const base = clean.slice(clean.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot > 0) {
    const ext = base.slice(dot + 1).toLowerCase();
    if (ALLOWED_IMAGE_EXTS.has(ext)) return ext === 'jpeg' ? 'jpg' : ext;
  }
  return 'jpg';
}

export function isLocalReceiptPath(path: string | null | undefined): boolean {
  if (!path) return false;
  return (
    path.startsWith(LOCAL_PREFIX) ||
    path.startsWith('file:') ||
    path.startsWith('content:') ||
    path.startsWith('blob:') ||
    path.startsWith('data:') ||
    path.startsWith('ph://') ||
    Boolean(FileSystem.documentDirectory && path.startsWith(FileSystem.documentDirectory))
  );
}

export function receiptDisplayUri(path: string | null | undefined): string | null {
  if (!path) return null;
  if (path.startsWith(LOCAL_PREFIX)) return path.slice(LOCAL_PREFIX.length);
  if (isLocalReceiptPath(path)) return path;
  return null;
}

export async function persistReceiptLocally(userId: string, uri: string): Promise<string> {
  if (Platform.OS === 'web' || !FileSystem.documentDirectory) {
    return `${LOCAL_PREFIX}${uri}`;
  }
  const safeUid = userId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const dir = `${FileSystem.documentDirectory}receipts/${safeUid}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
  const ext = safeImageExtension(uri);
  const dest = `${dir}${newUuid()}.${ext}`;
  await FileSystem.copyAsync({ from: uri, to: dest });
  return `${LOCAL_PREFIX}${dest}`;
}

export function cloudReceiptPath(userId: string, expenseId: string, localPath: string) {
  const src = receiptDisplayUri(localPath) ?? localPath;
  const ext = safeImageExtension(src);
  const id = isUuid(expenseId) ? expenseId : newUuid();
  return `${userId}/${id}.${ext}`;
}

/**
 * Best-effort cleanup of local receipt copy and/or Supabase Storage receipt object
 * when a transaction is deleted or its receipt is replaced.
 */
export async function deleteReceiptFiles(
  receiptPath: string | null | undefined,
  userId?: string | null
): Promise<void> {
  if (!receiptPath) return;
  const trimmed = receiptPath.trim();
  if (!trimmed) return;

  if (isLocalReceiptPath(trimmed)) {
    const uri = receiptDisplayUri(trimmed);
    if (Platform.OS !== 'web' && uri && uri.startsWith('file://')) {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
    }
    return;
  }

  // Cloud storage path (e.g. "<uid>/<expenseId>.jpg")
  if (userId && !isGuestUserId(userId) && !/^https?:\/\//i.test(trimmed)) {
    try {
      const mode = await getStorageMode(userId);
      if (cloudSyncEnabled(mode)) {
        await supabase.storage.from('receipts').remove([trimmed]).catch(() => undefined);
      }
    } catch {
      // Best-effort cleanup.
    }
  }
}
