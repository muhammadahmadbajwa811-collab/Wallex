import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import { isUuid } from '@/lib/ids';

const LOCAL_PREFIX = 'local-file:';

export function isLocalReceiptPath(path: string | null | undefined): boolean {
  if (!path) return false;
  return (
    path.startsWith(LOCAL_PREFIX) ||
    path.startsWith('file:') ||
    path.startsWith('content:') ||
    path.startsWith('blob:') ||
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
  const dir = `${FileSystem.documentDirectory}receipts/${userId}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
  const clean = uri.split('?')[0];
  const ext = clean.split('.').pop()?.replace(/[^a-z0-9]/gi, '') || 'jpg';
  const dest = `${dir}${Date.now()}.${ext}`;
  await FileSystem.copyAsync({ from: uri, to: dest });
  return `${LOCAL_PREFIX}${dest}`;
}

export function cloudReceiptPath(userId: string, expenseId: string, localPath: string) {
  const src = receiptDisplayUri(localPath) ?? localPath;
  const ext = src.split('.').pop()?.split('?')[0]?.replace(/[^a-z0-9]/gi, '') || 'jpg';
  const id = isUuid(expenseId) ? expenseId : String(Date.now());
  return `${userId}/${id}.${ext}`;
}
