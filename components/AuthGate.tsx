import { format, parseISO } from 'date-fns';
import { useRouter, useSegments } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';

import { useAuth } from '@/lib/auth';
import {
  clearOnboardingComplete,
  isOnboardingCompleteLocally,
  subscribeOnboardingChange,
} from '@/lib/onboarding';
import { ensureProfile } from '@/lib/profiles';

/**
 * Redirects based on auth state, but always renders children so the
 * navigator can mount (important for web).
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { session, loading, configured, user } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);

  useEffect(() => {
    if (!session || !user) {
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
        const profile = await ensureProfile(user!.id);
        if (active) setOnboardingDone(profile?.onboarding_done ?? false);
      } catch {
        // If profile table is missing, don't trap the user on welcome forever.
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
  }, [session, user]);

  useEffect(() => {
    if (loading) return;
    if (session && onboardingDone === null) return;

    const root = segments[0];
    const inAuthGroup = root === '(auth)';
    const onIndex = root === undefined;
    const onOnboarding = root === 'onboarding';

    if (!configured) {
      if (!inAuthGroup) {
        router.replace('/(auth)/login');
      }
      return;
    }

    if (!session && !inAuthGroup) {
      router.replace('/(auth)/login');
      return;
    }

    if (session && onboardingDone === false && !onOnboarding) {
      router.replace('/onboarding');
      return;
    }

    if (session && onboardingDone === true && onOnboarding) {
      router.replace('/(tabs)');
      return;
    }

    if (session && onboardingDone === true && (inAuthGroup || onIndex)) {
      router.replace('/(tabs)');
    }
  }, [session, loading, segments, router, configured, onboardingDone]);

  return <>{children}</>;
}

/** Used by Settings → Reset onboarding */
export { clearOnboardingComplete };

export function formatMonthLabel(value: string | Date) {
  const date = typeof value === 'string' ? parseISO(value) : value;
  return format(date, 'MMMM yyyy');
}
