export type ThemeMode = 'light' | 'dark' | 'system';

/** Budge-inspired coral finance UI — primary #FF6B5B */
const light = {
  mode: 'light' as const,
  text: '#1A1D26',
  textMuted: '#8B90A0',
  background: '#F5F6FA',
  backgroundAlt: '#EEF0F6',
  card: '#FFFFFF',
  border: '#E8EAF0',
  primary: '#FF6B5B',
  primaryDark: '#E85A4B',
  primarySoft: '#FFE8E5',
  accent: '#FF6B5B',
  accentSoft: '#FFE8E5',
  danger: '#B42318',
  success: '#22C55E',
  warning: '#F59E0B',
  info: '#3B82F6',
  gradientFrom: '#FF6B5B',
  gradientTo: '#FF8F7A',
  tabIconDefault: '#B0B5C3',
  tabIconSelected: '#FF6B5B',
  tint: '#FF6B5B',
  chart: ['#FF6B5B', '#22C55E', '#3B82F6', '#F59E0B', '#A78BFA', '#14B8A6', '#64748B'],
};

const dark = {
  mode: 'dark' as const,
  text: '#F8FAFC',
  textMuted: '#94A3B8',
  background: '#0F1117',
  backgroundAlt: '#171A22',
  card: '#1C2030',
  border: '#2A3042',
  primary: '#FF6B5B',
  primaryDark: '#FF8F7A',
  primarySoft: '#3A2220',
  accent: '#FF8F7A',
  accentSoft: '#3A2220',
  danger: '#FECACA',
  success: '#4ADE80',
  warning: '#FBBF24',
  info: '#60A5FA',
  gradientFrom: '#FF6B5B',
  gradientTo: '#FF8F7A',
  tabIconDefault: '#64748B',
  tabIconSelected: '#FF6B5B',
  tint: '#FF6B5B',
  chart: ['#FF6B5B', '#4ADE80', '#60A5FA', '#FBBF24', '#A78BFA', '#2DD4BF', '#94A3B8'],
};

const Colors = { light, dark };

export type AppColors = (typeof Colors)[keyof typeof Colors];

export default Colors;
