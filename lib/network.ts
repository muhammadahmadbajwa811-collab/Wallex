export function errorMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message ?? '');
  }
  return String(err ?? '');
}

/** True when a fetch/Supabase call failed because the device is offline, timed out, or the network dropped. */
export function isNetworkError(err: unknown): boolean {
  const msg = errorMessageOf(err).toLowerCase();
  if (!msg) return false;
  return (
    /network request failed|failed to fetch|networkerror|load failed/.test(msg) ||
    /internet connection appears to be offline|offline|not connected/.test(msg) ||
    /econnrefused|econnreset|etimedout|enotfound|eai_again|socket|abort/.test(msg) ||
    /unable to resolve host|connection reset|failed to connect|broken pipe/.test(msg) ||
    /network error|fetch failed|timeout|timed out/.test(msg)
  );
}

/** True for transient server/auth errors that must be retried later rather than quarantined. */
export function isTransientSyncError(err: unknown): boolean {
  if (isNetworkError(err)) return true;
  const msg = errorMessageOf(err).toLowerCase();
  if (!msg) return false;
  return (
    /\b(401|408|429|500|502|503|504)\b/.test(msg) ||
    /jwt expired|invalid jwt|token.*expired|rate limit|too many requests|service unavailable|bad gateway|gateway timeout|temporarily unavailable|deadlock|could not serialize/.test(
      msg
    )
  );
}
