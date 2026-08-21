import { format, parseISO } from 'date-fns';
import { useRouter, useSegments, useGlobalSearchParams, type Href } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';

import { useAuth } from '@/lib/auth';
import {
  clearOnboardingComplete,
  isOnboardingCompleteLocally,
  isOnboardingPreview,
  subscribeOnboardingChange,
} from '@/lib/onboarding';
import { ensureProfile } from '@/lib/profiles';
import { isWelcomeSeen, markWelcomeSeen } from '@/lib/welcome';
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
  const [welcomeSeen, setWelcomeSeen] = useState<boolean | null>(null);

  useEffect(() => {
    if (!user) {
      setOnboardingDone(null);
      return;
    }
    if (isGuest) {
      setOnboardingDone(true);
      setWelcomeSeen(true);
      return;
    }

    let active = true;

    async function resolve() {
      try {
        const localDone = await isOnboardingCompleteLocally(user!.id);
        if (localDone) {
          if (active) {
            setOnboardingDone(true);
            setWelcomeSeen(true);
            void markWelcomeSeen(user!.id);
          }
          return;
        }
        const profile = await ensureProfile(user!.id);
        if (active) {
          const done = profile?.onboarding_done ?? false;
          setOnboardingDone(done);
          if (done) {
            setWelcomeSeen(true);
            void markWelcomeSeen(user!.id);
          } else {
            setWelcomeSeen(await isWelcomeSeen(user!.id));
          }
        }
      } catch {
        // If profile table is missing, don't trap the user on welcome forever.
        if (active) {
          setOnboardingDone(true);
          setWelcomeSeen(true);
        }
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
    if (session && !isGuest && welcomeSeen === null) return;

    const root = segments[0];
    const inAuthGroup = root === '(auth)';
    const onIndex = root === undefined;
    const onOnboarding = root === 'onboarding';
    const onWelcome = String(root) === 'welcome';
    const onChangePassword = root === 'change-password';

    if (!configured && !isGuest) {
      if (!inAuthGroup) {
        router.replace('/(auth)/login');
      }
      return;
    }

    if (!session && !isGuest && !inAuthGroup) {
      router.replace('/(auth)/login');
      return;
    }

    if (isGuest && onIndex) {
      router.replace('/(tabs)');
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

    if (session && welcomeSeen === false && !onWelcome && !onOnboarding && !isGuest) {
      router.replace('/welcome' as Href);
      return;
    }

    if (session && onboardingDone === false && !onOnboarding && !onWelcome) {
      router.replace('/onboarding');
      return;
    }

    if (session && onboardingDone === true && onOnboarding && !previewOnboarding) {
      router.replace('/(tabs)');
      return;
    }

    if (session && onboardingDone === true && welcomeSeen && (inAuthGroup || onIndex || onWelcome)) {
      router.replace('/(tabs)');
    }
  }, [session, loading, segments, router, configured, onboardingDone, previewOnboarding, isGuest, welcomeSeen]);

  return <>{children}</>;
}

/** Used by Settings → View welcome slides */
export { clearOnboardingComplete };

export function formatMonthLabel(value: string | Date) {
  const date = typeof value === 'string' ? parseISO(value) : value;
  return format(date, 'MMMM yyyy');
}
