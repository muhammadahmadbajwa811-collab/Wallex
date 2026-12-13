import AsyncStorage from '@react-native-async-storage/async-storage';
import { format, parseISO } from 'date-fns';
import { useGlobalSearchParams, useRouter, useSegments, type Href } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';

import { useAuth } from '@/lib/auth';
import {
  clearOnboardingComplete,
  isOnboardingCompleteLocally,
  isOnboardingPreview,
  subscribeOnboardingChange,
} from '@/lib/onboarding';
import { ensureProfile } from '@/lib/profiles';
import { startTransactionCaptureBridge } from '@/lib/transactionCapture';

/**
 * Redirects based on auth state, while always rendering children so the
 * navigator can mount (important for web and deep links).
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
  const [recoveryPending, setRecoveryPending] = useState<boolean | null>(null);

  useEffect(() => {
    if (loading || isGuest || !user?.id) return;
    return startTransactionCaptureBridge(user.id);
  }, [loading, user?.id, isGuest]);

  useEffect(() => {
    if (!session) {
      setRecoveryPending(false);
      return;
    }
    let active = true;
    void AsyncStorage.getItem('wallex_password_recovery')
      .then((flag) => {
        if (active) setRecoveryPending(flag === '1');
      })
      .catch(() => {
        if (active) setRecoveryPending(false);
      });
    return () => {
      active = false;
    };
  }, [session?.user.id, segments[0]]);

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
          setOnboardingDone(profile?.onboarding_done ?? false);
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
  }, [session?.user.id, user?.id, isGuest]);

  useEffect(() => {
    if (loading) return;
    if ((session || isGuest) && onboardingDone === null) return;
    if (session && recoveryPending === null) return;

    const root = segments[0];
    const inAuthGroup = root === '(auth)';
    const onIndex = root === undefined;
    const onOnboarding = root === 'onboarding';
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

    if (session && recoveryPending && !onChangePassword) {
      router.replace({ pathname: '/change-password', params: { recovery: '1' } } as Href);
      return;
    }

    if (session && onChangePassword) {
      return;
    }

    if ((session || isGuest) && onboardingDone === false && !onOnboarding) {
      if (!(isGuest && !session && inAuthGroup)) {
        router.replace('/onboarding');
        return;
      }
    }

    if ((session || isGuest) && onboardingDone === true && onOnboarding && !previewOnboarding) {
      router.replace('/(tabs)');
      return;
    }

    if (
      (session || isGuest) &&
      onboardingDone === true &&
      (onIndex || onAuthCallback || onNotFound)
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
    recoveryPending,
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
