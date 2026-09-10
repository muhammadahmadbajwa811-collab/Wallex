import { format, parseISO } from 'date-fns';
import { useRouter, useSegments, useGlobalSearchParams, type Href } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';

import { useAuth } from '@/lib/auth';
import { loadSavedLanguage } from '@/lib/i18n';
import { startTransactionCaptureBridge } from '@/lib/transactionCapture';
import {
  clearOnboardingComplete,
  isOnboardingCompleteLocally,
  isOnboardingPreview,
  subscribeOnboardingChange,
} from '@/lib/onboarding';
import { ensureProfile } from '@/lib/profiles';
import { markWelcomeSeen } from '@/lib/welcome';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Redirects based on auth state, but always renders children so the
 * navigator can mount (important for web).
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { session, loading, configured, user, isGuest } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const search = useGlobalSearchParams<{ preview?: string | string[] }>();
  const previewOnboarding =
    isOnboardingPreview() ||
    (Array.isArray(search.preview) ? search.preview[0] : search.preview) === '1';
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);

  useEffect(() => {
    void loadSavedLanguage();
  }, []);

  useEffect(() => {
    return startTransactionCaptureBridge(() =>
      isGuest || !user?.id ? null : user.id
    );
  }, [user?.id, isGuest]);

  useEffect(() => {
    if (!user) {
      setOnboardingDone(null);
      return;
    }

    let active = true;

    async function resolve() {
      try {
        const localDone = await isOnboardingCompleteLocally(user!.id);
        if (localDone) {
          if (active) setOnboardingDone(true);
          return;
        }
        if (isGuest) {
          if (active) setOnboardingDone(false);
          return;
        }
        const profile = await ensureProfile(user!.id);
        if (active) {
          const done = profile?.onboarding_done ?? false;
          setOnboardingDone(done);
          if (done) void markWelcomeSeen(user!.id);
        }
      } catch {
        // If profile table is missing, don't trap the user on setup forever.
        if (active) setOnboardingDone(true);
      }
    }

    void resolve();
    const unsubscribe = subscribeOnboardingChange(() => {
      void resolve();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [session, user, isGuest]);

  useEffect(() => {
    if (loading) return;
    if ((session || isGuest) && onboardingDone === null) return;

    const root = segments[0];
    const inAuthGroup = root === '(auth)';
    const onIndex = root === undefined;
    const onOnboarding = root === 'onboarding';
    const onWelcome = String(root) === 'welcome';
    const onChangePassword = root === 'change-password';
    const onAuthCallback = root === 'auth';
    const onNotFound = String(root) === '+not-found';

    if (!configured && !isGuest) {
      if (!inAuthGroup) {
        router.replace('/(auth)/login');
      }
      return;
    }

    if (!session && !isGuest && !inAuthGroup && !onAuthCallback) {
      router.replace('/(auth)/login');
      return;
    }

    if (session && !onChangePassword) {
      void AsyncStorage.getItem('expense_tracker_password_recovery').then((flag) => {
        if (flag === '1') {
          void AsyncStorage.removeItem('expense_tracker_password_recovery');
          router.replace({ pathname: '/change-password', params: { recovery: '1' } } as Href);
        }
      });
    }

    if (session && onChangePassword) {
      return;
    }

    if ((session || isGuest) && onboardingDone === false && !onOnboarding) {
      // Guests on login/signup are upgrading — don't pull them back to onboarding.
      if (!(isGuest && !session && inAuthGroup)) {
        router.replace('/onboarding');
        return;
      }
    }

    if ((session || isGuest) && onboardingDone === true && onOnboarding && !previewOnboarding) {
      router.replace('/(tabs)');
      return;
    }

    // Guests may open login/signup to create a real account. Only bounce them
    // from the root/welcome screens — not from the auth group.
    if (
      (session || isGuest) &&
      onboardingDone === true &&
      (onIndex || onWelcome || onAuthCallback || onNotFound)
    ) {
      router.replace('/(tabs)');
      return;
    }

    if (session && onboardingDone === true && inAuthGroup) {
      router.replace('/(tabs)');
    }
  }, [
    session,
    loading,
    segments,
    router,
    configured,
    onboardingDone,
    previewOnboarding,
    isGuest,
  ]);

  return <>{children}</>;
}

/** Used by Settings → How it works */
export { clearOnboardingComplete };

export function formatMonthLabel(value: string | Date) {
  const date = typeof value === 'string' ? parseISO(value) : value;
  return format(date, 'MMMM yyyy');
}
