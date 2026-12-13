import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import { AppState, Platform } from 'react-native';

import { authStorage, secretStorage } from '@/lib/secureStore';

const LOCK_ENABLED_KEY = 'wallex_app_lock_enabled';
const PIN_KEY = 'wallex_app_lock_pin';
const BIOMETRIC_KEY = 'wallex_app_lock_biometric';
const FAIL_META_KEY = 'wallex_app_lock_fails';
const HASH_PREFIX = 'v2:';
const HASH_ROUNDS = 24;

type FailMeta = {
  attempts: number;
  lockedUntil: number;
};

/** In-memory state — lock again after cold start or leaving the app. */
let unlockedThisSession = false;
let lockUserId: string | null = null;
/** Synchronous cache of whether lock is enabled for active user (prevents background race). */
let lockEnabledCache = false;

export function setAppLockUser(userId: string | null) {
  if (lockUserId === userId) return;
  lockUserId = userId;
  unlockedThisSession = false;
  lockEnabledCache = false;
}

export function isAppLockEnabledSync(): boolean {
  return Boolean(lockUserId) && lockEnabledCache;
}

function scoped(base: string, explicitUserId?: string | null) {
  const id = explicitUserId ?? lockUserId;
  return id ? `${base}:${id}` : base;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function randomSaltHex(): string {
  const bytes = Crypto.getRandomBytes(16);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

async function stretchPinHash(salt: string, pin: string): Promise<string> {
  let acc = `${salt}:${pin}:wallex-pin-v2`;
  for (let i = 0; i < HASH_ROUNDS; i++) {
    acc = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `${acc}:${salt}:${i}`
    );
  }
  return acc;
}

async function encodePinHash(pin: string): Promise<string> {
  const salt = randomSaltHex();
  const digest = await stretchPinHash(salt, pin);
  return `${HASH_PREFIX}${salt}:${pin.length}:${digest}`;
}

function parsePinRecord(raw: string | null): {
  version: 'v2' | 'legacy';
  salt?: string;
  length: number;
  digest: string;
} | null {
  if (!raw) return null;
  if (raw.startsWith(HASH_PREFIX)) {
    const parts = raw.slice(HASH_PREFIX.length).split(':');
    if (parts.length === 3) {
      const [salt, lenStr, digest] = parts;
      const length = Number(lenStr);
      if (salt && digest && Number.isInteger(length) && length >= 4 && length <= 6) {
        return { version: 'v2', salt, length, digest };
      }
    }
    return null;
  }
  if (/^\d{4,6}$/.test(raw)) {
    return { version: 'legacy', length: raw.length, digest: raw };
  }
  return null;
}

async function readRawPinRecord(): Promise<string | null> {
  if (!lockUserId) return null;
  const key = scoped(PIN_KEY);
  const fromSecret = await secretStorage.getItem(key);
  if (fromSecret) return fromSecret;
  // One-time seamless migration from older plaintext AsyncStorage key
  const legacyPlain = await authStorage.getItem(key);
  if (legacyPlain && /^\d{4,6}$/.test(legacyPlain)) {
    const encoded = await encodePinHash(legacyPlain);
    await secretStorage.setItem(key, encoded);
    await authStorage.removeItem(key);
    return encoded;
  }
  return null;
}

async function readFailMeta(): Promise<FailMeta> {
  if (!lockUserId) return { attempts: 0, lockedUntil: 0 };
  try {
    const raw = await secretStorage.getItem(scoped(FAIL_META_KEY));
    if (!raw) return { attempts: 0, lockedUntil: 0 };
    const parsed = JSON.parse(raw) as Partial<FailMeta>;
    return {
      attempts: typeof parsed.attempts === 'number' && parsed.attempts > 0 ? parsed.attempts : 0,
      lockedUntil: typeof parsed.lockedUntil === 'number' && parsed.lockedUntil > 0 ? parsed.lockedUntil : 0,
    };
  } catch {
    return { attempts: 0, lockedUntil: 0 };
  }
}

async function writeFailMeta(meta: FailMeta): Promise<void> {
  if (!lockUserId) return;
  if (meta.attempts === 0 && meta.lockedUntil === 0) {
    await secretStorage.removeItem(scoped(FAIL_META_KEY));
    return;
  }
  await secretStorage.setItem(scoped(FAIL_META_KEY), JSON.stringify(meta));
}

export async function getPinLockoutRemainingMs(): Promise<number> {
  const meta = await readFailMeta();
  const rem = meta.lockedUntil - Date.now();
  return rem > 0 ? rem : 0;
}

export async function hasAppLockPin(): Promise<boolean> {
  const raw = await readRawPinRecord();
  return parsePinRecord(raw) !== null;
}

export async function getAppLockPinLength(): Promise<number> {
  const raw = await readRawPinRecord();
  const parsed = parsePinRecord(raw);
  return parsed?.length ?? 6;
}

export async function isAppLockEnabled(): Promise<boolean> {
  if (!lockUserId) {
    lockEnabledCache = false;
    return false;
  }
  const value = await authStorage.getItem(scoped(LOCK_ENABLED_KEY));
  if (value === '1') {
    const pinExists = await hasAppLockPin();
    if (!pinExists) {
      // Auto-heal deadlocked lock state when flag is set without a valid PIN.
      await authStorage.setItem(scoped(LOCK_ENABLED_KEY), '0');
      lockEnabledCache = false;
      unlockedThisSession = true;
      return false;
    }
    lockEnabledCache = true;
    return true;
  }
  lockEnabledCache = false;
  return false;
}

export async function setAppLockEnabled(enabled: boolean): Promise<void> {
  if (!lockUserId) return;
  if (enabled) {
    const pinExists = await hasAppLockPin();
    if (!pinExists) {
      throw new Error('Create a PIN before turning on App lock.');
    }
    await authStorage.setItem(scoped(LOCK_ENABLED_KEY), '1');
    lockEnabledCache = true;
    return;
  }
  await authStorage.setItem(scoped(LOCK_ENABLED_KEY), '0');
  await secretStorage.removeItem(scoped(PIN_KEY));
  await authStorage.removeItem(scoped(PIN_KEY));
  await authStorage.setItem(scoped(BIOMETRIC_KEY), '0');
  await writeFailMeta({ attempts: 0, lockedUntil: 0 });
  lockEnabledCache = false;
  unlockedThisSession = true;
}

export async function clearAppLockForUser(userId: string): Promise<void> {
  await secretStorage.removeItem(scoped(PIN_KEY, userId));
  await secretStorage.removeItem(scoped(FAIL_META_KEY, userId));
  await authStorage.removeItem(scoped(LOCK_ENABLED_KEY, userId));
  await authStorage.removeItem(scoped(PIN_KEY, userId));
  await authStorage.removeItem(scoped(BIOMETRIC_KEY, userId));
  if (lockUserId === userId) {
    lockEnabledCache = false;
    unlockedThisSession = false;
  }
}

export async function setAppLockPin(pin: string): Promise<void> {
  if (!lockUserId) {
    throw new Error('Sign in (or continue as guest) before setting a PIN.');
  }
  if (!/^\d{4,6}$/.test(pin)) {
    throw new Error('PIN must be 4–6 digits.');
  }
  const encoded = await encodePinHash(pin);
  await secretStorage.setItem(scoped(PIN_KEY), encoded);
  await authStorage.removeItem(scoped(PIN_KEY));
  await authStorage.setItem(scoped(LOCK_ENABLED_KEY), '1');
  await writeFailMeta({ attempts: 0, lockedUntil: 0 });
  lockEnabledCache = true;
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

export async function promptBiometric(message: string): Promise<{
  ok: boolean;
  reason?: 'cancel' | 'unavailable' | 'lockout' | 'error';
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
          'Add a fingerprint or face in your phone’s Security settings first. Wallex uses its own PIN.',
      };
    }
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: message,
      cancelLabel: 'Use PIN',
      disableDeviceFallback: true,
    });
    if (result.success) return { ok: true };
    const code = 'error' in result ? String(result.error ?? '') : '';
    if (code === 'lockout' || code === 'lockout_permanent') {
      return {
        ok: false,
        reason: 'lockout',
        detail: 'Biometrics temporarily locked by your phone. Enter your Wallex PIN instead.',
      };
    }
    if (code === 'user_cancel' || code === 'system_cancel' || code === 'app_cancel' || code === 'user_fallback') {
      return { ok: false, reason: 'cancel' };
    }
    return {
      ok: false,
      reason: 'error',
      detail: 'Could not verify biometrics. Enter your Wallex PIN instead.',
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'error',
      detail: err instanceof Error ? err.message : 'Biometric prompt failed.',
    };
  }
}

export async function tryBiometricUnlock(): Promise<{
  ok: boolean;
  detail?: string;
}> {
  if (!(await isBiometricUnlockEnabled())) return { ok: false };
  const result = await promptBiometric('Unlock Wallex');
  if (result.ok) {
    await writeFailMeta({ attempts: 0, lockedUntil: 0 });
    unlockedThisSession = true;
    return { ok: true };
  }
  return { ok: false, detail: result.reason === 'lockout' || result.reason === 'error' ? result.detail : undefined };
}

export async function enableBiometricUnlock(label = 'biometrics'): Promise<{ ok: boolean; detail?: string }> {
  const result = await promptBiometric(`Confirm to enable ${label.toLowerCase()} unlock`);
  if (!result.ok) {
    return { ok: false, detail: result.detail ?? `${label} was not confirmed.` };
  }
  await setBiometricUnlockEnabled(true);
  return { ok: true };
}

export type VerifyPinResult = {
  ok: boolean;
  lockoutMs?: number;
  attemptsRemaining?: number;
};

export async function verifyPinWithStatus(pin: string): Promise<VerifyPinResult> {
  const meta = await readFailMeta();
  const now = Date.now();
  if (meta.lockedUntil > now) {
    return { ok: false, lockoutMs: meta.lockedUntil - now };
  }

  const raw = await readRawPinRecord();
  const parsed = parsePinRecord(raw);
  if (!parsed) return { ok: false };

  let matched = false;
  if (parsed.version === 'v2' && parsed.salt) {
    const candidate = await stretchPinHash(parsed.salt, pin);
    matched = constantTimeEqual(candidate, parsed.digest);
  } else {
    matched = constantTimeEqual(pin, parsed.digest);
    if (matched) {
      // Upgrade legacy plaintext PIN immediately on successful verify
      const encoded = await encodePinHash(pin);
      await secretStorage.setItem(scoped(PIN_KEY), encoded);
      await authStorage.removeItem(scoped(PIN_KEY));
    }
  }

  if (matched) {
    await writeFailMeta({ attempts: 0, lockedUntil: 0 });
    unlockedThisSession = true;
    return { ok: true };
  }

  const nextAttempts = meta.attempts + 1;
  let lockoutMs = 0;
  if (nextAttempts >= 10) lockoutMs = 5 * 60 * 1000;
  else if (nextAttempts >= 8) lockoutMs = 2 * 60 * 1000;
  else if (nextAttempts >= 5) lockoutMs = 30 * 1000;

  await writeFailMeta({
    attempts: nextAttempts,
    lockedUntil: lockoutMs > 0 ? now + lockoutMs : 0,
  });

  return {
    ok: false,
    lockoutMs: lockoutMs > 0 ? lockoutMs : undefined,
    attemptsRemaining: nextAttempts < 5 ? 5 - nextAttempts : undefined,
  };
}

export async function verifyPin(pin: string): Promise<boolean> {
  const res = await verifyPinWithStatus(pin);
  return res.ok;
}

export function markAppLocked(): void {
  unlockedThisSession = false;
}

export async function isAppUnlockedThisSession(): Promise<boolean> {
  if (!(await isAppLockEnabled())) return true;
  return unlockedThisSession;
}

/** Call once at app root — synchronously re-locks when the app goes to background. */
export function startAppLockBackgroundWatcher() {
  let last: string = AppState.currentState;
  const sub = AppState.addEventListener('change', (next) => {
    if (next === 'background' && last !== 'background') {
      if (isAppLockEnabledSync()) {
        markAppLocked();
      } else {
        void isAppLockEnabled().then((on) => {
          if (on) markAppLocked();
        });
      }
    }
    last = next;
  });
  return () => sub.remove();
}
