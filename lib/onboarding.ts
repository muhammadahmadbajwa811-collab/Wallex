import AsyncStorage from '@react-native-async-storage/async-storage';

const listeners = new Set<() => void>();
const memoryDone = new Set<string>();

function storageKey(userId: string) {
  return `onboarding_done:${userId}`;
}

function notify() {
  listeners.forEach((listener) => listener());
}

export function subscribeOnboardingChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Optimistic + persisted flag so AuthGate does not bounce users back to welcome. */
export async function markOnboardingComplete(userId: string) {
  memoryDone.add(userId);
  try {
    await AsyncStorage.setItem(storageKey(userId), '1');
  } catch {
    // memory flag is enough for this session
  }
  notify();
}

export async function clearOnboardingComplete(userId: string) {
  memoryDone.delete(userId);
  try {
    await AsyncStorage.removeItem(storageKey(userId));
  } catch {
    // ignore
  }
  notify();
}

export async function isOnboardingCompleteLocally(userId: string): Promise<boolean> {
  if (memoryDone.has(userId)) return true;
  try {
    return (await AsyncStorage.getItem(storageKey(userId))) === '1';
  } catch {
    return false;
  }
}

/** Lets Settings open the slides without AuthGate bouncing back to Home. */
let previewSession = false;

export function beginOnboardingPreview() {
  previewSession = true;
}

export function endOnboardingPreview() {
  previewSession = false;
}

export function isOnboardingPreview() {
  return previewSession;
}
