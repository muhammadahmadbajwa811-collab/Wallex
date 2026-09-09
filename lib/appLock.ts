import * as LocalAuthentication from 'expo-local-authentication';
import { AppState, Platform } from 'react-native';

import { authStorage } from '@/lib/secureStore';

const LOCK_ENABLED_KEY = 'expense_tracker_app_lock_enabled';
const PIN_KEY = 'expense_tracker_app_lock_pin';
const BIOMETRIC_KEY = 'expense_tracker_app_lock_biometric';

/** In-memory only — lock again after cold start or leaving the app. */
let unlockedThisSession = false;
let lockUserId: string | null = null;

export function setAppLockUser(userId: string | null) {
  if (lockUserId === userId) return;
  lockUserId = userId;
  unlockedThisSession = false;
}

function scoped(base: string) {
  return lockUserId ? `${base}:${lockUserId}` : base;
}

export async function isAppLockEnabled(): Promise<boolean> {
  if (!lockUserId) return false;
  const value = await authStorage.getItem(scoped(LOCK_ENABLED_KEY));
  if (value === '1') return true;
  // One-time migrate unscoped PIN onto a real account only — never claim for guest.
  const { isGuestUserId } = await import('@/lib/guest');
  if (isGuestUserId(lockUserId)) return false;
  const legacy = await authStorage.getItem(LOCK_ENABLED_KEY);
  if (legacy === '1') {
    const pin = await authStorage.getItem(PIN_KEY);
    const bio = await authStorage.getItem(BIOMETRIC_KEY);
    await authStorage.setItem(scoped(LOCK_ENABLED_KEY), '1');
    if (pin) await authStorage.setItem(scoped(PIN_KEY), pin);
    if (bio) await authStorage.setItem(scoped(BIOMETRIC_KEY), bio);
    await authStorage.removeItem(LOCK_ENABLED_KEY);
    await authStorage.removeItem(PIN_KEY);
    await authStorage.removeItem(BIOMETRIC_KEY);
    return true;
  }
  return false;
}

export async function setAppLockEnabled(enabled: boolean): Promise<void> {
  if (!lockUserId) return;
  await authStorage.setItem(scoped(LOCK_ENABLED_KEY), enabled ? '1' : '0');
  if (!enabled) {
    await authStorage.removeItem(scoped(PIN_KEY));
    await authStorage.setItem(scoped(BIOMETRIC_KEY), '0');
    unlockedThisSession = true;
  }
}

export async function getAppLockPin(): Promise<string | null> {
  if (!lockUserId) return null;
  return authStorage.getItem(scoped(PIN_KEY));
}

export async function setAppLockPin(pin: string): Promise<void> {
  if (!lockUserId) {
    throw new Error('Sign in (or continue as guest) before setting a PIN.');
  }
  if (!/^\d{4,6}$/.test(pin)) {
    throw new Error('PIN must be 4–6 digits.');
  }
  await authStorage.setItem(scoped(PIN_KEY), pin);
  await authStorage.setItem(scoped(LOCK_ENABLED_KEY), '1');
  unlockedThisSession = true;
}

export async function isBiometricUnlockEnabled(): Promise<boolean> {
  if (!lockUserId) return false;
  const value = await authStorage.getItem(scoped(BIOMETRIC_KEY));
  return value === '1';
}

export async function setBiometricUnlockEnabled(enabled: boolean): Promise<void> {
  if (!lockUserId) return;
  await authStorage.setItem(scoped(BIOMETRIC_KEY), enabled ? '1' : '0');
}

export type BiometricCapability = {
  hardware: boolean;
  enrolled: boolean;
  /** True when the phone can show a fingerprint/face prompt for this app. */
  available: boolean;
  label: string;
};

export async function getBiometricCapability(): Promise<BiometricCapability> {
  if (Platform.OS === 'web') {
    return { hardware: false, enrolled: false, available: false, label: 'Biometrics' };
  }
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const hasFace = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    const hasFinger = types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT);
    let label = 'Biometrics';
    if (hasFinger && hasFace) label = 'Fingerprint / Face ID';
    else if (hasFace) label = Platform.OS === 'ios' ? 'Face ID' : 'Face unlock';
    else if (hasFinger) label = 'Fingerprint';
    return {
      hardware: hasHardware,
      enrolled,
      available: hasHardware && enrolled,
      label,
    };
  } catch {
    return { hardware: false, enrolled: false, available: false, label: 'Biometrics' };
  }
}

export async function deviceSupportsBiometrics(): Promise<boolean> {
  const cap = await getBiometricCapability();
  return cap.available;
}

/**
 * Prompt the OS biometric sheet (fingerprint / face already enrolled on the phone).
 * Does not require the phone’s “App Lock” feature — only an enrolled biometric.
 */
export async function promptBiometric(message: string): Promise<{
  ok: boolean;
  reason?: 'cancel' | 'unavailable' | 'error';
  detail?: string;
}> {
  if (Platform.OS === 'web') {
    return { ok: false, reason: 'unavailable', detail: 'Biometrics are not available on web.' };
  }
  try {
    const cap = await getBiometricCapability();
    if (!cap.hardware) {
      return { ok: false, reason: 'unavailable', detail: 'This device has no fingerprint or face sensor.' };
    }
    if (!cap.enrolled) {
      return {
        ok: false,
        reason: 'unavailable',
        detail:
          'Add a fingerprint (or face) in your phone’s Security settings first. You do not need the phone’s App Lock feature — Expense Tracker uses its own PIN.',
      };
    }
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: message,
      cancelLabel: 'Use PIN',
      disableDeviceFallback: true,
    });
    if (result.success) return { ok: true };
    return { ok: false, reason: 'cancel' };
  } catch (err) {
    return {
      ok: false,
      reason: 'error',
      detail: err instanceof Error ? err.message : 'Biometric prompt failed.',
    };
  }
}

export async function tryBiometricUnlock(): Promise<boolean> {
  if (!(await isBiometricUnlockEnabled())) return false;
  const result = await promptBiometric('Unlock Expense Tracker');
  if (result.ok) {
    unlockedThisSession = true;
    return true;
  }
  return false;
}

/** Confirm biometrics once, then turn on unlock-with-fingerprint for this app. */
export async function enableBiometricUnlock(): Promise<{ ok: boolean; detail?: string }> {
  const result = await promptBiometric('Confirm to enable fingerprint unlock');
  if (!result.ok) {
    return { ok: false, detail: result.detail ?? 'Fingerprint was not confirmed.' };
  }
  await setBiometricUnlockEnabled(true);
  return { ok: true };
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

/** Call once at app root — re-lock when returning from background. */
export function startAppLockBackgroundWatcher() {
  let last: string = AppState.currentState;
  const sub = AppState.addEventListener('change', (next) => {
    const left =
      (last === 'active' && (next === 'background' || next === 'inactive')) ||
      (last === 'inactive' && next === 'background');
    if (left) {
      // Don’t lock during a biometric sheet (often reports inactive).
      // Background is the reliable “left the app” signal.
      if (next === 'background') {
        void isAppLockEnabled().then((on) => {
          if (on) markAppLocked();
        });
      }
    }
    last = next;
  });
  return () => sub.remove();
}
