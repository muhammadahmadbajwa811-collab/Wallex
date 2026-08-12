/** Days in a calendar month (1–12). Handles leap years. */
export function daysInMonth(year: number, month1to12: number): number {
  return new Date(year, month1to12, 0).getDate();
}

/** Clamp a preferred billing day into a valid day for that month (Netflix/Spotify style). */
export function clampDayOfMonth(year: number, month1to12: number, day: number): number {
  const max = daysInMonth(year, month1to12);
  const d = Math.floor(day);
  if (!Number.isFinite(d) || d < 1) return 1;
  return Math.min(d, max);
}

/** `yyyy-MM-dd` for a preferred day of month, clamped to month length. */
export function dueDateForMonth(year: number, month1to12: number, preferredDay: number): string {
  const day = clampDayOfMonth(year, month1to12, preferredDay);
  const mm = String(month1to12).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

/** True if today is on or after the clamped due day for the given preferred day. */
export function shouldPostToday(preferredDay: number, today = new Date()): boolean {
  const due = clampDayOfMonth(today.getFullYear(), today.getMonth() + 1, preferredDay);
  return today.getDate() >= due;
}

export function clampDayInput(day: number): number {
  const d = Math.floor(day);
  if (!Number.isFinite(d)) return 1;
  return Math.min(31, Math.max(1, d));
}
