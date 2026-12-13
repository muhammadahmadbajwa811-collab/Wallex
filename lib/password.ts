/**
 * Strong password validation aligned with Supabase Auth:
 * 8–72 chars, lowercase, uppercase, digit, and non-whitespace punctuation symbol.
 */
export function validatePassword(password: string): string | null {
  if (password.length < 8) {
    return 'Password must be at least 8 characters.';
  }
  if (password.length > 72) {
    return 'Password must be 72 characters or fewer.';
  }
  if (!/[a-z]/.test(password)) {
    return 'Include at least one lowercase letter.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Include at least one uppercase letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Include at least one number.';
  }
  if (!/[^A-Za-z0-9\s]/.test(password)) {
    return 'Include at least one symbol (e.g. ! @ # $).';
  }
  return null;
}

export const PASSWORD_HINT =
  'Min 8 chars, with upper, lower, number, and symbol';
