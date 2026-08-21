import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';

import { AuthGate } from '@/components/AuthGate';
import { AppLockGate } from '@/components/AppLockGate';
import { LaunchSplash } from '@/components/LaunchSplash';
import { ModalHeaderBack } from '@/components/ModalHeaderBack';
import { ToastHost } from '@/components/ToastHost';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { AuthProvider } from '@/lib/auth';
import { CurrencyProvider } from '@/lib/currency';
import { consumeLaunchSplash } from '@/lib/launchSplash';
import { ThemeModeProvider } from '@/lib/theme';
import { WeekStartProvider } from '@/lib/weekStart';

export { ErrorBoundary } from 'expo-router';

if (Platform.OS !== 'web') {
  SplashScreen.preventAutoHideAsync().catch(() => undefined);
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    ...FontAwesome.font,
  });
  const [showLaunch, setShowLaunch] = useState(() => consumeLaunchSplash());

  useEffect(() => {
    if (error) {
      console.warn('Font load error:', error);
    }
  }, [error]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!(loaded || error)) return;
    if (!showLaunch) {
      SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [loaded, error, showLaunch]);

  const ready = Platform.OS === 'web' || loaded || Boolean(error);

  if (!ready) {
    return null;
  }

  return (
    <AuthProvider>
      <ThemeModeProvider>
        <WeekStartProvider>
          <CurrencyProvider>
            <RootLayoutNav launchActive={showLaunch} />
            {showLaunch ? <LaunchSplash onDone={() => setShowLaunch(false)} /> : null}
          </CurrencyProvider>
        </WeekStartProvider>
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
  { name: 'notifications', title: 'Notifications' },
  { name: 'budget-form', title: 'Budget' },
  { name: 'recurring-form', title: 'Recurring' },
  { name: 'goals', title: 'Goals' },
  { name: 'goal-form', title: 'New goal' },
  { name: 'tasks', title: 'Tasks' },
  { name: 'task-form', title: 'New task' },
  { name: 'subscriptions', title: 'Subscriptions' },
  { name: 'categories', title: 'Categories' },
  { name: 'profile', title: 'Profile' },
  { name: 'profile-name', title: 'Update name' },
  { name: 'app-lock', title: 'App lock' },
  { name: 'change-password', title: 'Change password' },
  { name: 'welcome', title: 'Welcome' },
] as const;

const HERO_BACK_SCREENS = new Set(['goals', 'tasks', 'subscriptions']);

function RootLayoutNav({ launchActive }: { launchActive: boolean }) {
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
        <AppLockGate deferPrompt={launchActive}>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="(tabs)" />
            {modalScreens.map((screen) => {
              const useHeroBack = HERO_BACK_SCREENS.has(screen.name);
              const isOnboarding = screen.name === 'onboarding';
              const isWelcome = screen.name === 'welcome';
              return (
                <Stack.Screen
                  key={screen.name}
                  name={screen.name}
                  options={{
                    presentation: isOnboarding || isWelcome ? 'fullScreenModal' : 'modal',
                    headerShown: !useHeroBack && !isOnboarding && !isWelcome,
                    title: screen.title,
                    headerBackTitle: '',
                    headerBackVisible: false,
                    headerTitleAlign: 'center',
                    headerTintColor: colors.text,
                    headerLeft: useHeroBack || isOnboarding || isWelcome ? undefined : () => <ModalHeaderBack />,
                  }}
                />
              );
            })}
          </Stack>
          <ToastHost />
        </AppLockGate>
      </AuthGate>
    </ThemeProvider>
  );
}
