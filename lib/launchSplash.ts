/**
 * The branded splash intro plays once per process (cold start).
 * Separating read from mark keeps React 19 StrictMode double-init safe.
 */
let hasPlayed = false;

export function shouldPlayLaunchSplash(): boolean {
  return !hasPlayed;
}

export function markLaunchSplashPlayed(): void {
  hasPlayed = true;
}

/** @deprecated Prefer shouldPlayLaunchSplash + markLaunchSplashPlayed */
export function consumeLaunchSplash(): boolean {
  if (hasPlayed) return false;
  hasPlayed = true;
  return true;
}
