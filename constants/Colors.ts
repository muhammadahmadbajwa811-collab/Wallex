export type ThemeMode = 'light' | 'dark' | 'system';

/** Brand orange from the Home balance card / app wallet logo — primary #FF5B3D */
const light = {
  mode: 'light' as const,
  text: '#1A1D26',
  textMuted: '#5C6378',
  background: '#F5F6FA',
  backgroundAlt: '#EEF0F6',
  card: '#FFFFFF',
  border: '#E5E7EF',
  primary: '#FF5B3D',
  primaryDark: '#E0482E',
  primarySoft: '#FFE8DF',
  accent: '#FF5B3D',
  accentSoft: '#FFE8DF',
  danger: '#DC2626',
  success: '#15803D',
  warning: '#D97706',
  info: '#2563EB',
  gradientFrom: '#FF7A45',
  gradientTo: '#FF4E48',
  tabIconDefault: '#8C92A4',
  tabIconSelected: '#FF5B3D',
  tint: '#FF5B3D',
  chart: ['#FF5B3D', '#16A34A', '#2563EB', '#D97706', '#7C3AED', '#0D9488', '#64748B'],
};

const dark = {
  mode: 'dark' as const,
  text: '#F8FAFC',
  textMuted: '#94A3B8',
  background: '#0F1117',
  backgroundAlt: '#171A22',
  card: '#1C2030',
  border: '#2A3042',
  primary: '#FF5B3D',
  primaryDark: '#FF7A45',
  primarySoft: '#3A2220',
  accent: '#FF7A45',
  accentSoft: '#3A2220',
  danger: '#F87171',
  success: '#4ADE80',
  warning: '#FBBF24',
  info: '#60A5FA',
  gradientFrom: '#FF7A45',
  gradientTo: '#FF4E48',
  tabIconDefault: '#64748B',
  tabIconSelected: '#FF5B3D',
  tint: '#FF5B3D',
  chart: ['#FF5B3D', '#4ADE80', '#60A5FA', '#FBBF24', '#A78BFA', '#2DD4BF', '#94A3B8'],
};

const Colors = { light, dark };

export type AppColors = (typeof Colors)[keyof typeof Colors];

export default Colors;
