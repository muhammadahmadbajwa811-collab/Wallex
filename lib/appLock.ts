import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';

import { authStorage } from '@/lib/secureStore';

const LOCK_ENABLED_KEY = 'expense_tracker_app_lock_enabled';
const PIN_KEY = 'expense_tracker_app_lock_pin';
const BIOMETRIC_KEY = 'expense_tracker_app_lock_biometric';

/** In-memory only — lock again after app restart / cold start. */
let unlockedThisSession = false;

export async function isAppLockEnabled(): Promise<boolean> {
  const value = await authStorage.getItem(LOCK_ENABLED_KEY);
  return value === '1';
}

export async function setAppLockEnabled(enabled: boolean): Promise<void> {
  await authStorage.setItem(LOCK_ENABLED_KEY, enabled ? '1' : '0');
  if (!enabled) {
    await authStorage.removeItem(PIN_KEY);
    await authStorage.setItem(BIOMETRIC_KEY, '0');
    unlockedThisSession = true;
  }
}

export async function getAppLockPin(): Promise<string | null> {
  return authStorage.getItem(PIN_KEY);
}

export async function setAppLockPin(pin: string): Promise<void> {
  await authStorage.setItem(PIN_KEY, pin);
  await authStorage.setItem(LOCK_ENABLED_KEY, '1');
  unlockedThisSession = true;
}

export async function isBiometricUnlockEnabled(): Promise<boolean> {
  const value = await authStorage.getItem(BIOMETRIC_KEY);
  return value === '1';
}

export async function setBiometricUnlockEnabled(enabled: boolean): Promise<void> {
  await authStorage.setItem(BIOMETRIC_KEY, enabled ? '1' : '0');
}

export async function deviceSupportsBiometrics(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    return hasHardware && enrolled;
  } catch {
    return false;
  }
}

export async function tryBiometricUnlock(): Promise<boolean> {
  if (!(await isBiometricUnlockEnabled())) return false;
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock Expense Tracker',
      cancelLabel: 'Use PIN',
      disableDeviceFallback: true,
    });
    if (result.success) {
      unlockedThisSession = true;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function verifyPin(pin: string): Promise<boolean> {
  const saved = await getAppLockPin();
  if (!saved || saved !== pin) return false;
  unlockedThisSession = true;
  return true;
}

export function markAppLocked(): void {
  unlockedThisSession = false;
}

export async function isAppUnlockedThisSession(): Promise<boolean> {
  if (!(await isAppLockEnabled())) return true;
  return unlockedThisSession;
}
