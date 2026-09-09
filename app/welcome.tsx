import { useRouter, type Href } from 'expo-router';
import { useEffect } from 'react';

import { LoadingView } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { isOnboardingCompleteLocally } from '@/lib/onboarding';
import { markWelcomeSeen } from '@/lib/welcome';

/** Legacy route — first-run now goes to setup. Keep this so old links don't trap people. */
export default function WelcomeScreen() {
  const router = useRouter();
  const { user } = useAuth();

  useEffect(() => {
    let active = true;
    void (async () => {
      if (user) await markWelcomeSeen(user.id);
      const done = user ? await isOnboardingCompleteLocally(user.id) : true;
      if (!active) return;
      router.replace((done ? '/(tabs)' : '/onboarding') as Href);
    })();
    return () => {
      active = false;
    };
  }, [router, user]);

  return <LoadingView />;
}
