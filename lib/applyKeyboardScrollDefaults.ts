/**
 * No-op retained for boot import compatibility.
 * React 19 ignores `defaultProps` on function components; keyboard scrolling behavior
 * is configured explicitly on `KeyboardScreen` and form `ScrollView`s.
 */
export function applyKeyboardScrollDefaults() {
  // Handled explicitly in KeyboardScreen.
}
