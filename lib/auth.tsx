import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { makeRedirectUri } from 'expo-auth-session';
import * as QueryParams from 'expo-auth-session/build/QueryParams';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import { ensureProfile, updateProfile } from '@/lib/profiles';
import {
  loadGuestFlag,
  makeGuestUser,
  setGuestMode,
  GUEST_USER_ID,
} from '@/lib/guest';
import { migrateGuestLedger } from '@/lib/guestMigrate';
import { initGuestLedger, clearGuestLedger } from '@/lib/localLedger';
import { markOnboardingComplete } from '@/lib/onboarding';
import { setOfflineSyncUser, startBackgroundSync } from '@/lib/offline';
import { setAppLockUser } from '@/lib/appLock';
import { setInboxOwner } from '@/lib/notificationInbox';
import { clearSessionCache, setSessionCacheUser } from '@/lib/sessionCache';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';

WebBrowser.maybeCompleteAuthSession();

type AuthContextValue = {
  session: Session | null;
  user: User | null;
  loading: boolean;
  configured: boolean;
  isGuest: boolean;
  enterGuestMode: () => Promise<void>;
  leaveGuestMode: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (
    email: string,
    password: string
  ) => Promise<{ error: string | null; needsEmailConfirmation?: boolean }>;
  verifySignupOtp: (email: string, token: string) => Promise<{ error: string | null }>;
  resendSignupOtp: (email: string) => Promise<{ error: string | null }>;
  signInWithGoogle: () => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function getAuthRedirectUri() {
  // Web must return to http(s)://… — browsers cannot open expensetracker://
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return `${window.location.origin}/`;
  }
  return makeRedirectUri({
    scheme: 'expensetracker',
    path: 'auth/callback',
  });
}

async function createSessionFromUrl(url: string): Promise<Session | null> {
  const { params, errorCode } = QueryParams.getQueryParams(url);
  if (errorCode) throw new Error(errorCode);

  const access_token = params.access_token;
  const refresh_token = params.refresh_token;
  if (!access_token || !refresh_token) return null;

  const { data, error } = await supabase.auth.setSession({
    access_token,
    refresh_token,
  });
  if (error) throw error;
  return data.session;
}

function friendlyAuthError(message: string | undefined | null): string {
  const raw = (message ?? '').trim();
  if (!raw) return 'Something went wrong. Please try again.';
  const lower = raw.toLowerCase();
  if (
    lower.includes('504') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('gateway')
  ) {
    return 'Email service timed out. Check spam in a minute, or try Resend code / Sign up again.';
  }
  if (lower.includes('rate limit') || lower.includes('too many')) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  return raw;
}

async function ensureProfileForSession(session: Session | null) {
  if (!session?.user) return;
  try {
    const meta = session.user.user_metadata ?? {};
    const displayName =
      (typeof meta.full_name === 'string' && meta.full_name) ||
      (typeof meta.name === 'string' && meta.name) ||
      null;
    const profile = await ensureProfile(session.user.id);
    if (displayName && !profile.display_name) {
      await updateProfile(session.user.id, { display_name: displayName }).catch(() => undefined);
    }
  } catch {
    // profile table may not exist yet
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isGuest, setIsGuest] = useState(false);

  useEffect(() => {
    let mounted = true;

    void loadGuestFlag().then((flag) => {
      if (mounted) setIsGuest(flag);
    });

    if (!isSupabaseConfigured) {
      setLoading(false);
      return () => {
        mounted = false;
      };
    }

    // Only stop the spinner on timeout — never wipe a restoring session.
    const timeout = setTimeout(() => {
      if (mounted) setLoading(false);
    }, 12000);

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        clearTimeout(timeout);
        setSession(data.session);
        setLoading(false);
      })
      .catch(() => {
        if (!mounted) return;
        clearTimeout(timeout);
        setLoading(false);
      });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      clearTimeout(timeout);
      setSession(nextSession);
      setLoading(false);
    });

    return () => {
      mounted = false;
      clearTimeout(timeout);
      subscription.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const id = session?.user.id ?? (isGuest ? GUEST_USER_ID : null);
    setSessionCacheUser(id);
    setInboxOwner(id);
    setAppLockUser(session?.user.id ?? null);
    setOfflineSyncUser(session?.user.id ?? null);
    if (session?.user.id) startBackgroundSync();
  }, [session?.user.id, isGuest]);

  useEffect(() => {
    if (!session?.user?.id || !isGuest) return;
    const userId = session.user.id;
    let cancelled = false;
    void (async () => {
      await setGuestMode(false);
      if (!cancelled) setIsGuest(false);
      try {
        await migrateGuestLedger(userId);
      } catch {
        // Guest rows stay on the phone; they can retry after the next launch.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.user.id, isGuest]);

  // Complete OAuth / magic-link / email-confirm when the app is opened via deep link.
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const handleUrl = async (url: string | null) => {
      if (!url) return;
      try {
        // Hash tokens from OAuth / magic links
        if (url.includes('access_token') || url.includes('refresh_token')) {
          const next = await createSessionFromUrl(url);
          if (next) await ensureProfileForSession(next);
          return;
        }

        // Email confirm / OTP links: ?token_hash=...&type=signup|email|recovery
        const { params, errorCode } = QueryParams.getQueryParams(url);
        if (errorCode) return;
        const tokenHash = params.token_hash;
        const type = params.type as
          | 'signup'
          | 'invite'
          | 'magiclink'
          | 'recovery'
          | 'email_change'
          | 'email'
          | undefined;
        if (tokenHash && type) {
          const { data, error } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type,
          });
          if (!error && data.session) {
            await ensureProfileForSession(data.session);
            if (type === 'recovery') {
              await AsyncStorage.setItem('expense_tracker_password_recovery', '1');
            }
          }
          return;
        }

        // PKCE code exchange
        const code = params.code;
        if (code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (!error && data.session) {
            await ensureProfileForSession(data.session);
          }
        }
      } catch {
        // Ignore malformed deep links
      }
    };

    const sub = Linking.addEventListener('url', ({ url }) => {
      void handleUrl(url);
    });
    void Linking.getInitialURL().then((url) => void handleUrl(url));
    return () => sub.remove();
  }, []);

  const enterGuestMode = useCallback(async () => {
    const hadSession = Boolean(session);
    if (session) {
      try {
        const { cancelAllLocalNotifications } = await import('@/lib/notifications');
        await cancelAllLocalNotifications();
      } catch {
        // guest can still continue
      }
      await supabase.auth.signOut();
      setSession(null);
    }
    clearSessionCache();
    setOfflineSyncUser(null);
    setAppLockUser(null);
    if (hadSession) {
      await clearGuestLedger();
    }
    await initGuestLedger();
    await markOnboardingComplete(GUEST_USER_ID);
    await setGuestMode(true);
    setIsGuest(true);
    setSessionCacheUser(GUEST_USER_ID);
    setInboxOwner(GUEST_USER_ID);
  }, [session]);

  const leaveGuestMode = useCallback(async () => {
    await setGuestMode(false);
    setIsGuest(false);
    clearSessionCache();
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add your keys to .env' };
    }
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes('email not confirmed') || msg.includes('confirm')) {
        return {
          error:
            'Email not confirmed yet. Open the verification email or enter the code from Sign up.',
        };
      }
      return { error: friendlyAuthError(error.message) };
    }
    return { error: null };
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add your keys to .env' };
    }
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: getAuthRedirectUri(),
      },
    });
    if (error) return { error: friendlyAuthError(error.message), needsEmailConfirmation: false };
    // No session ⇒ Supabase requires email confirmation / OTP.
    const needsEmailConfirmation = !data.session;
    if (data.session) {
      await ensureProfileForSession(data.session);
    }
    return { error: null, needsEmailConfirmation };
  }, []);

  const verifySignupOtp = useCallback(async (email: string, token: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add your keys to .env' };
    }
    const cleaned = token.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      return { error: 'Enter the 6-digit code from your email.' };
    }
    const { data, error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: cleaned,
      type: 'signup',
    });
    if (error) {
      // Some projects use type "email" for the confirm template.
      const retry = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: cleaned,
        type: 'email',
      });
      if (retry.error) return { error: friendlyAuthError(error.message) };
      if (retry.data.session) await ensureProfileForSession(retry.data.session);
      return { error: null };
    }
    if (data.session) await ensureProfileForSession(data.session);
    return { error: null };
  }, []);

  const resendSignupOtp = useCallback(async (email: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add your keys to .env' };
    }
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: {
        emailRedirectTo: getAuthRedirectUri(),
      },
    });
    return { error: error ? friendlyAuthError(error.message) : null };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add your keys to .env' };
    }

    try {
      const redirectTo = getAuthRedirectUri();

      // Web: full-page OAuth; supabase detectSessionInUrl restores the session on return.
      if (Platform.OS === 'web') {
        const { error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
            queryParams: {
              access_type: 'offline',
              prompt: 'select_account',
            },
          },
        });
        return { error: error ? friendlyAuthError(error.message) : null };
      }

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          },
        },
      });
      if (error) return { error: friendlyAuthError(error.message) };
      if (!data.url) return { error: 'Could not start Google sign-in.' };

      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type !== 'success' || !('url' in result) || !result.url) {
        if (result.type === 'cancel' || result.type === 'dismiss') {
          return { error: null };
        }
        return { error: 'Google sign-in was not completed.' };
      }

      const next = await createSessionFromUrl(result.url);
      await ensureProfileForSession(next);
      return { error: null };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!message || message.toLowerCase() === 'unknown') {
        return {
          error:
            'Google sign-in failed. On web, add http://localhost:8081/ to Supabase Redirect URLs.',
        };
      }
      return { error: friendlyAuthError(message) };
    }
  }, []);

  const signOut = useCallback(async () => {
    if (isGuest && !session) {
      await leaveGuestMode();
      return;
    }
    clearSessionCache();
    setOfflineSyncUser(null);
    await supabase.auth.signOut();
    const { cancelAllLocalNotifications } = await import('@/lib/notifications');
    await cancelAllLocalNotifications().catch(() => undefined);
  }, [isGuest, session, leaveGuestMode]);

  const value = useMemo(
    () => ({
      session,
      user: session?.user ?? (isGuest ? makeGuestUser() : null),
      loading,
      configured: isSupabaseConfigured,
      isGuest,
      enterGuestMode,
      leaveGuestMode,
      signIn,
      signUp,
      verifySignupOtp,
      resendSignupOtp,
      signInWithGoogle,
      signOut,
    }),
    [
      session,
      loading,
      isGuest,
      enterGuestMode,
      leaveGuestMode,
      signIn,
      signUp,
      verifySignupOtp,
      resendSignupOtp,
      signInWithGoogle,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
