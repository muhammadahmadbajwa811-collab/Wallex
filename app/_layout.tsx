import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';

import { AuthGate } from '@/components/AuthGate';
import { AppLockGate } from '@/components/AppLockGate';
import { LaunchSplash } from '@/components/LaunchSplash';
import { ConfirmDialogHost } from '@/components/ConfirmDialogHost';
import { ModalHeaderBack } from '@/components/ModalHeaderBack';
import { ToastHost } from '@/components/ToastHost';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { applyAppFont } from '@/lib/applyAppFont';
import { applyKeyboardScrollDefaults } from '@/lib/applyKeyboardScrollDefaults';
import { AuthProvider } from '@/lib/auth';
import { CurrencyProvider } from '@/lib/currency';
import { LanguageProvider, languageWantsRtl, useLanguage } from '@/lib/i18n';
import { consumeLaunchSplash } from '@/lib/launchSplash';
import { ThemeModeProvider } from '@/lib/theme';
import { WeekStartProvider } from '@/lib/weekStart';

export { ErrorBoundary } from 'expo-router';

// Keep a second call for safety if entry ever bypasses index.js.
applyAppFont();
applyKeyboardScrollDefaults();

if (Platform.OS !== 'web') {
  SplashScreen.preventAutoHideAsync().catch(() => undefined);
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    ...FontAwesome.font,
    Pacifico: require('../assets/fonts/Pacifico-Regular.ttf'),
  });
  const [showLaunch, setShowLaunch] = useState(() => consumeLaunchSplash());

  useEffect(() => {
    if (error) {
      // Font timeouts are common on slow web preview — app still runs with fallbacks.
      if (__DEV__) {
        console.warn('Font load warning:', error.message || error);
      }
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
      <LanguageProvider>
        <ThemeModeProvider>
          <WeekStartProvider>
            <CurrencyProvider>
              <RootLayoutNav launchActive={showLaunch} />
              {showLaunch ? <LaunchSplash onDone={() => setShowLaunch(false)} /> : null}
            </CurrencyProvider>
          </WeekStartProvider>
        </ThemeModeProvider>
      </LanguageProvider>
    </AuthProvider>
  );
}

type ModalScreen = { name: string; titleKey: string; titleFallback: string };

const modalScreens: ModalScreen[] = [
  { name: 'expense-form', titleKey: 'screens.transaction', titleFallback: 'Transaction' },
  { name: 'transaction-detail', titleKey: 'screens.transaction', titleFallback: 'Transaction' },
  { name: 'account-form', titleKey: 'screens.account', titleFallback: 'Account' },
  { name: 'loan-form', titleKey: 'screens.loan', titleFallback: 'Loan' },
  { name: 'transfer-form', titleKey: 'screens.transfer', titleFallback: 'Transfer' },
  { name: 'onboarding', titleKey: 'screens.welcome', titleFallback: 'Welcome' },
  { name: 'search', titleKey: 'screens.search', titleFallback: 'Search' },
  { name: 'search-results', titleKey: 'screens.search', titleFallback: 'Results' },
  { name: 'notifications', titleKey: 'screens.notifications', titleFallback: 'Notifications' },
  { name: 'budget-form', titleKey: 'screens.goals', titleFallback: 'Budget' },
  { name: 'recurring-form', titleKey: 'screens.recurring', titleFallback: 'Recurring' },
  { name: 'goals', titleKey: 'screens.goals', titleFallback: 'Goals' },
  { name: 'goal-form', titleKey: 'screens.goals', titleFallback: 'New goal' },
  { name: 'tasks', titleKey: 'screens.tasks', titleFallback: 'Tasks' },
  { name: 'task-form', titleKey: 'screens.tasks', titleFallback: 'New task' },
  { name: 'subscriptions', titleKey: 'screens.subscriptions', titleFallback: 'Subscriptions' },
  { name: 'categories', titleKey: 'screens.categories', titleFallback: 'Categories' },
  { name: 'profile', titleKey: 'screens.profile', titleFallback: 'Profile' },
  { name: 'profile-name', titleKey: 'screens.profile', titleFallback: 'Update name' },
  { name: 'app-lock', titleKey: 'screens.appLock', titleFallback: 'App lock' },
  { name: 'change-password', titleKey: 'screens.changePassword', titleFallback: 'Change password' },
  { name: 'account-activity', titleKey: 'wallet.activity', titleFallback: 'Activity' },
  { name: 'transactions', titleKey: 'stats.transactions', titleFallback: 'Transactions' },
  { name: 'welcome', titleKey: 'screens.welcome', titleFallback: 'Welcome' },
  { name: 'transaction-capture', titleKey: 'capture.title', titleFallback: 'Transaction capture' },
  { name: 'balance-checks', titleKey: 'balance.title', titleFallback: 'Balance checks' },
  { name: 'blocked-keywords', titleKey: 'settings.blockedKeywords', titleFallback: 'Blocked keywords' },
  { name: 'capture-keywords', titleKey: 'settings.captureKeywords', titleFallback: 'Categories / Keywords' },
  { name: 'capture-keyword-detail', titleKey: 'settings.captureKeywords', titleFallback: 'Keywords' },
  { name: 'help-centre', titleKey: 'help.title', titleFallback: 'Help centre' },
  { name: 'privacy-policy', titleKey: 'privacy.title', titleFallback: 'Privacy policy' },
  { name: 'erase-data', titleKey: 'erase.title', titleFallback: 'Erase data' },
  { name: 'language', titleKey: 'screens.language', titleFallback: 'Language' },
  { name: 'storage', titleKey: 'screens.storage', titleFallback: 'Storage' },
];

const HERO_BACK_SCREENS = new Set([
  'goals',
  'tasks',
  'subscriptions',
  'transaction-capture',
  'transaction-detail',
  'balance-checks',
  'blocked-keywords',
  'capture-keywords',
  'capture-keyword-detail',
  'help-centre',
  'privacy-policy',
  'erase-data',
  'language',
  'storage',
  'search-results',
  'account-activity',
  'transactions',
]);

function RootLayoutNav({ launchActive }: { launchActive: boolean }) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme];
  const { t, code } = useLanguage();
  const rtl = languageWantsRtl(code);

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
      {/* Remount + CSS direction so LTR/RTL can't stick after language flips (esp. web). */}
      <View key={`dir-${rtl ? 'rtl' : 'ltr'}-${code}`} style={{ flex: 1, direction: rtl ? 'rtl' : 'ltr' }}>
        <AuthGate>
          <AppLockGate deferPrompt={launchActive}>
            <Stack
              screenOptions={{
                headerShown: false,
                headerTitleStyle: resolveAppTextStyle({
                  fontWeight: '700',
                }),
                headerBackTitleStyle: resolveAppTextStyle({
                  fontWeight: '500',
                }),
              }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="auth" options={{ headerShown: false }} />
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
                      title: t(screen.titleKey, screen.titleFallback),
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
            <ConfirmDialogHost />
          </AppLockGate>
        </AuthGate>
      </View>
    </ThemeProvider>
  );
}
