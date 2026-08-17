import AsyncStorage from '@react-native-async-storage/async-storage';
import type { User } from '@supabase/supabase-js';

import type { Account, AccountKind } from '@/constants/Banks';

const FLAG_KEY = 'expense_tracker_guest_mode';

export const GUEST_USER_ID = 'guest-local';
export const GUEST_MAX_TRANSACTIONS = 60;

export function isGuestLinkedKind(kind: AccountKind) {
  return kind === 'bank' || kind === 'wallet' || kind === 'custom';
}

export function guestAccountSlots(accounts: Account[]) {
  const active = accounts.filter((a) => !a.is_archived);
  const cashCount = active.filter((a) => a.kind === 'cash').length;
  const linkedCount = active.filter((a) => isGuestLinkedKind(a.kind)).length;
  return {
    canAddCash: cashCount < 1,
    canAddLinked: linkedCount < 1,
    canAdd: cashCount < 1 || linkedCount < 1,
  };
}

/** Returns an error message if this kind is not allowed in guest mode. */
export function guestAccountKindError(kind: AccountKind, accounts: Account[]): string | null {
  const slots = guestAccountSlots(accounts);
  if (kind === 'cash') {
    if (!slots.canAddCash) {
      return 'Guest mode includes one cash wallet. Create an account to add another.';
    }
    return null;
  }
  if (kind === 'bank' || kind === 'wallet') {
    if (!slots.canAddLinked) {
      return 'Guest mode allows one bank or mobile account. Create an account to add more.';
    }
    return null;
  }
  return 'Guest mode does not support custom accounts. Choose a bank or mobile wallet, or create an account.';
}

let guest = false;
const listeners = new Set<(value: boolean) => void>();

function notify() {
  listeners.forEach((listener) => listener(guest));
}

export function isGuest(): boolean {
  return guest;
}

export function isGuestUserId(id?: string | null): boolean {
  return id === GUEST_USER_ID;
}

export function subscribeGuestMode(listener: (value: boolean) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadGuestFlag(): Promise<boolean> {
  try {
    guest = (await AsyncStorage.getItem(FLAG_KEY)) === '1';
  } catch {
    guest = false;
  }
  notify();
  return guest;
}

export async function setGuestMode(value: boolean): Promise<void> {
  guest = value;
  try {
    if (value) await AsyncStorage.setItem(FLAG_KEY, '1');
    else await AsyncStorage.removeItem(FLAG_KEY);
  } catch {
    // in-memory flag is enough for this session
  }
  notify();
}

export function makeGuestUser(): User {
  return {
    id: GUEST_USER_ID,
    app_metadata: { provider: 'guest' },
    user_metadata: { full_name: 'Guest' },
    aud: 'guest',
    created_at: new Date().toISOString(),
  } as User;
}
