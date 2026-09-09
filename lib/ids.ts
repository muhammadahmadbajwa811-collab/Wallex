import * as Crypto from 'expo-crypto';

export function newUuid(): string {
  try {
    return Crypto.randomUUID();
  } catch {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
      const n = (Math.random() * 16) | 0;
      const v = ch === 'x' ? n : (n & 0x3) | 0x8;
      return v.toString(16);
    });
  }
}

export function isUuid(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}

export function isLocalExpenseId(id: string) {
  return id.startsWith('local-') || id.startsWith('guest-');
}
