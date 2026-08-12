/**
 * Matches Supabase Auth password policy:
 * min 6 chars + lowercase + uppercase + digit + symbol.
 */
export function validatePassword(password: string): string | null {
  if (password.length < 6) {
    return 'Password must be at least 6 characters.';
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
  if (!/[^A-Za-z0-9]/.test(password)) {
    return 'Include at least one symbol (e.g. ! @ # $).';
  }
  return null;
}

export const PASSWORD_HINT =
  'Min 6 chars, with upper, lower, number, and symbol';
