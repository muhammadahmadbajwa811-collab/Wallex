/**
 * The branded arrow intro plays once per process (cold start).
 * Returning from background keeps JS memory, so it will not replay.
 * Force-closing the app starts a new process and plays it again.
 */
let hasPlayed = false;

export function consumeLaunchSplash(): boolean {
  if (hasPlayed) return false;
  hasPlayed = true;
  return true;
}
