import { useTheme } from '@/lib/theme';

export function useColorScheme(): 'light' | 'dark' {
  return useTheme().resolved;
}
