import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';

import { AuthGate } from '@/components/AuthGate';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { AuthProvider } from '@/lib/auth';
import { CurrencyProvider } from '@/lib/currency';
import { ThemeModeProvider } from '@/lib/theme';

export { ErrorBoundary } from 'expo-router';

if (Platform.OS !== 'web') {
  SplashScreen.preventAutoHideAsync().catch(() => undefined);
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
    ...FontAwesome.font,
  });

  useEffect(() => {
    if (error) {
      console.warn('Font load error:', error);
    }
  }, [error]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (loaded || error) {
      SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [loaded, error]);

  const ready = Platform.OS === 'web' || loaded || Boolean(error);

  if (!ready) {
    return null;
  }

  return (
    <AuthProvider>
      <ThemeModeProvider>
        <CurrencyProvider>
          <RootLayoutNav />
        </CurrencyProvider>
      </ThemeModeProvider>
    </AuthProvider>
  );
}

const modalScreens = [
  { name: 'expense-form', title: 'Transaction' },
  { name: 'account-form', title: 'Account' },
  { name: 'loan-form', title: 'Loan' },
  { name: 'transfer-form', title: 'Transfer' },
  { name: 'onboarding', title: 'Welcome' },
  { name: 'search', title: 'Search' },
  { name: 'budget-form', title: 'Budget' },
  { name: 'recurring-form', title: 'Recurring' },
  { name: 'goals', title: 'Goals' },
  { name: 'goal-form', title: 'New goal' },
  { name: 'tasks', title: 'Tasks' },
  { name: 'task-form', title: 'New task' },
  { name: 'subscriptions', title: 'Subscriptions' },
] as const;

function RootLayoutNav() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme];

  const navTheme =
    colorScheme === 'dark'
      ? {
          ...DarkTheme,
          colors: {
            ...DarkTheme.colors,
            primary: colors.primary,
            background: colors.background,
            card: colors.card,
            text: colors.text,
            border: colors.border,
          },
        }
      : {
          ...DefaultTheme,
          colors: {
            ...DefaultTheme.colors,
            primary: colors.primary,
            background: colors.background,
            card: colors.card,
            text: colors.text,
            border: colors.border,
          },
        };

  return (
    <ThemeProvider value={navTheme}>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      <AuthGate>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="(tabs)" />
          {modalScreens.map((screen) => (
            <Stack.Screen
              key={screen.name}
              name={screen.name}
              options={{
                presentation: screen.name === 'onboarding' ? 'fullScreenModal' : 'modal',
                headerShown: true,
                title: screen.title,
              }}
            />
          ))}
        </Stack>
      </AuthGate>
    </ThemeProvider>
  );
}
