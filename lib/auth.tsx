import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session, User } from '@supabase/supabase-js';
import { makeRedirectUri } from 'expo-auth-session';
import * as QueryParams from 'expo-auth-session/build/QueryParams';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';

import { applyClientIdentity, resetClientIdentityMarker } from '@/lib/clientMode';
import {
  isGuest as readGuestFlag,
  loadGuestDisplayName,
  makeGuestUser,
  setGuestMode,
} from '@/lib/guest';
import { initGuestLedger } from '@/lib/localLedger';
import { ensureLocalHydrated, requestSync, startBackgroundSync } from '@/lib/offline';
import { ensureProfile, updateProfile } from '@/lib/profiles';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

WebBrowser.maybeCompleteAuthSession();

export const PASSWORD_RECOVERY_KEY = 'wallex_password_recovery';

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

/** Deduplicates PKCE/token callback URLs handled simultaneously by WebBrowser, Linking, and callback screen. */
const inFlightAuthUrls = new Map<string, Promise<Session | null>>();
const handledAuthUrls = new Set<string>();

export function getAuthRedirectUri() {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return `${window.location.origin}/auth/callback`;
  }
  return makeRedirectUri({
    scheme: 'wallex',
    path: 'auth/callback',
  });
}

async function createSessionFromUrl(url: string): Promise<Session | null> {
  const { params, errorCode } = QueryParams.getQueryParams(url);
  if (errorCode) throw new Error(errorCode);

  const typeParam = typeof params.type === 'string' ? params.type.toLowerCase() : undefined;
  if (typeParam === 'recovery') {
    await AsyncStorage.setItem(PASSWORD_RECOVERY_KEY, '1').catch(() => undefined);
  }

  const access_token = params.access_token;
  const refresh_token = params.refresh_token;
  if (access_token && refresh_token) {
    const { data, error } = await supabase.auth.setSession({
      access_token,
      refresh_token,
    });
    if (error) throw error;
    return data.session;
  }

  const tokenHash = params.token_hash;
  const type = typeParam as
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
    if (error) throw error;
    if (type === 'recovery') {
      await AsyncStorage.setItem(PASSWORD_RECOVERY_KEY, '1').catch(() => undefined);
    }
    return data.session;
  }

  const code = params.code;
  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) throw error;
    return data.session;
  }

  return null;
}

/** Finish OAuth / magic-link / recovery from a deep link or browser return URL (idempotent). */
export async function completeAuthFromUrl(url: string | null | undefined): Promise<Session | null> {
  if (!url || !isSupabaseConfigured) return null;
  if (
    !url.includes('access_token') &&
    !url.includes('refresh_token') &&
    !url.includes('code=') &&
    !url.includes('token_hash')
  ) {
    const { data } = await supabase.auth.getSession();
    return data.session;
  }

  if (handledAuthUrls.has(url)) {
    const { data } = await supabase.auth.getSession();
    return data.session;
  }

  const existing = inFlightAuthUrls.get(url);
  if (existing) return existing;

  const task = (async () => {
    try {
      const next = await createSessionFromUrl(url);
      if (next) {
        handledAuthUrls.add(url);
        if (handledAuthUrls.size > 30) handledAuthUrls.clear();
        await ensureProfileForSession(next);
      }
      return next;
    } finally {
      inFlightAuthUrls.delete(url);
    }
  })();

  inFlightAuthUrls.set(url, task);
  return task;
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
    return 'Email service timed out. Check your spam folder in a moment, or try Resend code.';
  }
  if (lower.includes('rate limit') || lower.includes('too many')) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  if (lower.includes('user already registered') || lower.includes('already exists')) {
    return 'An account with this email already exists. Log in instead.';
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
  const authEventSeenRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    authEventSeenRef.current = false;

    if (!isSupabaseConfigured) {
      void (async () => {
        const { loadGuestFlag } = await import('@/lib/guest');
        const flag = await loadGuestFlag();
        if (!mounted) return;
        setIsGuest(flag);
        applyClientIdentity(flag ? 'guest' : 'none');
        setLoading(false);
      })();
      return () => {
        mounted = false;
      };
    }

    const timeout = setTimeout(() => {
      if (mounted) setLoading(false);
    }, 12000);

    const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      authEventSeenRef.current = true;
      clearTimeout(timeout);
      void (async () => {
        if (event === 'PASSWORD_RECOVERY') {
          await AsyncStorage.setItem(PASSWORD_RECOVERY_KEY, '1').catch(() => undefined);
        }
        if (nextSession?.user) {
          await setGuestMode(false);
          if (!mounted) return;
          resetClientIdentityMarker();
          applyClientIdentity('account', nextSession.user.id);
          setIsGuest(false);
          setSession(nextSession);
        } else {
          setSession(null);
          if (!readGuestFlag()) {
            applyClientIdentity('none');
          }
        }
        setLoading(false);
      })();
    });

    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!mounted || authEventSeenRef.current) return;
        clearTimeout(timeout);
        if (data.session?.user) {
          await setGuestMode(false);
          if (!mounted || authEventSeenRef.current) return;
          setIsGuest(false);
          setSession(data.session);
          applyClientIdentity('account', data.session.user.id);
        } else {
          const { loadGuestFlag } = await import('@/lib/guest');
          const flag = await loadGuestFlag();
          if (!mounted || authEventSeenRef.current) return;
          setIsGuest(flag);
          setSession(null);
          applyClientIdentity(flag ? 'guest' : 'none');
        }
      } catch {
        if (!mounted) return;
        clearTimeout(timeout);
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
      clearTimeout(timeout);
      subscription.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (session?.user.id && !isGuest) {
      applyClientIdentity('account', session.user.id);
      startBackgroundSync();
      void ensureLocalHydrated(session.user.id).then(() => requestSync(session.user.id));
      return;
    }
    if (!session && isGuest) {
      applyClientIdentity('guest');
      return;
    }
    if (!session && !isGuest) {
      applyClientIdentity('none');
    }
  }, [session?.user.id, isGuest]);

  // Complete OAuth / magic-link / email-confirm / recovery when opened via deep link.
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const handleUrl = async (url: string | null) => {
      if (!url) return;
      try {
        await completeAuthFromUrl(url);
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
    await setGuestMode(true);
    resetClientIdentityMarker();
    applyClientIdentity('guest');
    setIsGuest(true);
    await initGuestLedger();
    await loadGuestDisplayName();
  }, [session]);

  const leaveGuestMode = useCallback(async () => {
    await setGuestMode(false);
    setIsGuest(false);
    resetClientIdentityMarker();
    applyClientIdentity('none');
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

    // Supabase returns a fake user with empty identities array when email already exists.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return {
        error: 'An account with this email already exists. Log in instead.',
        needsEmailConfirmation: false,
      };
    }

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
      const retry = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: cleaned,
        type: 'email',
      });
      if (retry.error) return { error: friendlyAuthError(error.message) };
      if (!retry.data.session) {
        return { error: 'Code accepted, but no session was created. Try signing in.' };
      }
      await ensureProfileForSession(retry.data.session);
      return { error: null };
    }
    if (!data.session) {
      return { error: 'Code accepted, but no session was created. Try signing in.' };
    }
    await ensureProfileForSession(data.session);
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

      const next = await completeAuthFromUrl(result.url);
      if (!next) {
        return { error: 'Google sign-in finished, but no session was created. Try again.' };
      }
      return { error: null };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!message || message.toLowerCase() === 'unknown') {
        return {
          error:
            'Google sign-in failed. On web, add your callback URL to Supabase Redirect URLs.',
        };
      }
      return { error: friendlyAuthError(message) };
    }
  }, []);

  const signOut = useCallback(async () => {
    await AsyncStorage.removeItem(PASSWORD_RECOVERY_KEY).catch(() => undefined);
    if (isGuest && !session) {
      await leaveGuestMode();
      return;
    }
    await setGuestMode(false);
    setIsGuest(false);
    setSession(null);
    resetClientIdentityMarker();
    applyClientIdentity('none');
    await supabase.auth.signOut().catch(() => undefined);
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
