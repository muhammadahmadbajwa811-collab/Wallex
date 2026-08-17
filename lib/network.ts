export function errorMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message ?? '');
  }
  return String(err ?? '');
}

/** True when a fetch/Supabase call failed because the device is offline or the network dropped. */
export function isNetworkError(err: unknown): boolean {
  const msg = errorMessageOf(err).toLowerCase();
  if (!msg) return false;
  return (
    /network request failed|failed to fetch|networkerror|load failed/.test(msg) ||
    /internet connection appears to be offline|offline|not connected/.test(msg) ||
    /econnrefused|etimedout|enotfound|eai_again|socket/.test(msg) ||
    /network error|fetch failed|timeout|timed out/.test(msg)
  );
}
