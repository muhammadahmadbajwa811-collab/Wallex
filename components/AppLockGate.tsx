import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PinPad } from '@/components/PinPad';
import { PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import {
  clearAppLockForUser,
  getAppLockPinLength,
  getBiometricCapability,
  getPinLockoutRemainingMs,
  isAppLockEnabled,
  isAppLockEnabledSync,
  isAppUnlockedThisSession,
  isBiometricUnlockEnabled,
  startAppLockBackgroundWatcher,
  tryBiometricUnlock,
  verifyPinWithStatus,
} from '@/lib/appLock';
import { useAuth } from '@/lib/auth';
import { confirmAction } from '@/lib/uiFeedback';

export function AppLockGate({
  children,
  deferPrompt = false,
}: {
  children: React.ReactNode;
  /** Skip the biometric sheet until the cold-start splash has finished. */
  deferPrompt?: boolean;
}) {
  const colors = Colors[useColorScheme()];
  const { session, isGuest, user, loading: authLoading, signOut } = useAuth();
  const [checking, setChecking] = useState(true);
  const [hasUnlockedOnce, setHasUnlockedOnce] = useState(false);
  const [locked, setLocked] = useState(false);
  const [privacyVeil, setPrivacyVeil] = useState(false);
  const [pin, setPin] = useState('');
  const [pinLength, setPinLength] = useState(6);
  const [error, setError] = useState<string | null>(null);
  const [biometricOn, setBiometricOn] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState('Fingerprint / Face ID');
  const [busy, setBusy] = useState(false);
  const [lockoutSec, setLockoutSec] = useState(0);

  const promptedRef = useRef(false);
  const biometricBusyRef = useRef(false);
  const lastUserKeyRef = useRef<string | null>(null);

  const signedIn = Boolean(session || isGuest || user);
  const identityKey = user?.id ?? (isGuest ? 'guest-local' : null);

  useEffect(() => startAppLockBackgroundWatcher(), []);

  useEffect(() => {
    if (lockoutSec <= 0) return;
    const t = setTimeout(() => setLockoutSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [lockoutSec]);

  const runBiometric = useCallback(async () => {
    if (biometricBusyRef.current) return false;
    biometricBusyRef.current = true;
    try {
      const res = await tryBiometricUnlock();
      if (res.ok) {
        setLocked(false);
        setHasUnlockedOnce(true);
        setPin('');
        setError(null);
        setLockoutSec(0);
        return true;
      }
      if (res.detail) setError(res.detail);
      return false;
    } finally {
      // Short cooldown so Android/iOS biometric sheet dismissal inactive→active doesn't re-trigger.
      setTimeout(() => {
        biometricBusyRef.current = false;
      }, 600);
    }
  }, []);

  useEffect(() => {
    // Wait until BOTH auth AND the cold-start splash tick animation finish before touching
    // Android Keystore (SecureStore) or BiometricManager — otherwise Keystore/Biometrics IPC
    // stalls the Android UI thread right during the 850ms splash animation!
    if (authLoading || deferPrompt) {
      setChecking(true);
      return;
    }

    let active = true;
    const identityChanged = lastUserKeyRef.current !== identityKey;
    if (identityChanged) {
      lastUserKeyRef.current = identityKey;
      promptedRef.current = false;
      setHasUnlockedOnce(false);
      setChecking(true);
    }

    (async () => {
      if (!signedIn) {
        if (active) {
          setLocked(false);
          setPrivacyVeil(false);
          setHasUnlockedOnce(true);
          setChecking(false);
        }
        return;
      }

      const enabled = await isAppLockEnabled();
      if (!enabled) {
        if (active) {
          setLocked(false);
          setHasUnlockedOnce(true);
          setChecking(false);
        }
        return;
      }

      const [unlocked, bio, len, cap, remMs] = await Promise.all([
        isAppUnlockedThisSession(),
        isBiometricUnlockEnabled(),
        getAppLockPinLength(),
        getBiometricCapability(),
        getPinLockoutRemainingMs(),
      ]);

      if (!active) return;
      setBiometricOn(bio && cap.available);
      if (cap.label) setBiometricLabel(cap.label);
      setPinLength(len);
      setLockoutSec(remMs > 0 ? Math.ceil(remMs / 1000) : 0);
      setLocked(!unlocked);
      if (unlocked) setHasUnlockedOnce(true);
      setChecking(false);

      if (!unlocked && bio && cap.available && !deferPrompt && !promptedRef.current) {
        promptedRef.current = true;
        await runBiometric();
      }
    })();

    return () => {
      active = false;
    };
  }, [authLoading, signedIn, identityKey, deferPrompt, runBiometric]);

  // Privacy veil on background/inactive (blocks Recent Apps screenshots) + re-lock on resume.
  useEffect(() => {
    let active = true;
    const sub = AppState.addEventListener('change', (next) => {
      if (!signedIn) return;
      if (next === 'background' || next === 'inactive') {
        if (isAppLockEnabledSync() && !biometricBusyRef.current) {
          setPrivacyVeil(true);
        }
        return;
      }
      if (next === 'active') {
        setPrivacyVeil(false);
        if (biometricBusyRef.current) return;
        void (async () => {
          const enabled = await isAppLockEnabled();
          if (!active || !enabled) return;
          const unlocked = await isAppUnlockedThisSession();
          if (!active || unlocked) return;
          const [bio, len, cap, remMs] = await Promise.all([
            isBiometricUnlockEnabled(),
            getAppLockPinLength(),
            getBiometricCapability(),
            getPinLockoutRemainingMs(),
          ]);
          if (!active) return;
          setLocked(true);
          setPin('');
          setError(null);
          setPinLength(len);
          setLockoutSec(remMs > 0 ? Math.ceil(remMs / 1000) : 0);
          setBiometricOn(bio && cap.available);
          if (cap.label) setBiometricLabel(cap.label);
          if (bio && cap.available && !deferPrompt && !biometricBusyRef.current) {
            await runBiometric();
          }
        })();
      }
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [signedIn, deferPrompt, runBiometric]);

  async function unlockWithPin(candidate: string) {
    if (candidate.length < 4 || busy || lockoutSec > 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await verifyPinWithStatus(candidate);
      if (!res.ok) {
        setPin('');
        if (res.lockoutMs && res.lockoutMs > 0) {
          const secs = Math.ceil(res.lockoutMs / 1000);
          setLockoutSec(secs);
          setError(`Too many attempts. Try again in ${secs}s.`);
        } else if (res.attemptsRemaining != null) {
          setError(`Wrong PIN (${res.attemptsRemaining} left before cooldown).`);
        } else {
          setError('Wrong PIN');
        }
        return;
      }
      setPin('');
      setLocked(false);
      setHasUnlockedOnce(true);
      setLockoutSec(0);
    } finally {
      setBusy(false);
    }
  }

  async function onForgotPin() {
    if (!session || isGuest || !user?.id) return;
    const ok = await confirmAction(
      'Reset App Lock by signing out?',
      'Signing out clears your Wallex PIN on this phone. Sign back in with your email or Google to access your cloud account.',
      { confirmLabel: 'Sign out', destructive: true }
    );
    if (!ok) return;
    await clearAppLockForUser(user.id);
    setLocked(false);
    setPin('');
    setError(null);
    await signOut();
  }

  if (checking) {
    return <View style={[styles.veil, { backgroundColor: colors.background }]} />;
  }

  // Before first unlock on cold start, withhold children completely so balances never render underneath.
  const canRenderChildren = !locked || hasUnlockedOnce;

  return (
    <View style={styles.root}>
      {canRenderChildren ? children : null}

      {privacyVeil && !locked ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.overlay, { backgroundColor: colors.background }]}
        />
      ) : null}

      {locked ? (
        <SafeAreaView
          accessibilityViewIsModal
          style={[styles.overlay, { backgroundColor: colors.background }]}>
          <ScrollView
            contentContainerStyle={styles.screen}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <Text
              style={resolveAppTextStyle({
                color: colors.text,
                fontSize: 28,
                fontWeight: '800',
                textAlign: 'center',
              })}>
              App locked
            </Text>
            <Text
              style={resolveAppTextStyle({
                color: colors.textMuted,
                textAlign: 'center',
                marginTop: 8,
                marginBottom: 28,
                fontWeight: '500',
                fontSize: 14,
              })}>
              Enter your Wallex PIN
            </Text>
            <PinPad
              value={pin}
              onChange={(v) => {
                setError(null);
                setPin(v);
              }}
              maxLength={pinLength}
              onFilled={(v) => void unlockWithPin(v)}
              disabled={busy || lockoutSec > 0}
              hint={
                lockoutSec > 0
                  ? `Locked for ${lockoutSec}s`
                  : null
              }
            />
            {error ? (
              <Text
                accessibilityRole="alert"
                style={resolveAppTextStyle({
                  color: colors.danger,
                  marginTop: 12,
                  fontWeight: '600',
                  textAlign: 'center',
                })}>
                {error}
              </Text>
            ) : null}
            {pin.length >= 4 && pin.length < pinLength && lockoutSec === 0 ? (
              <View style={{ marginTop: 16, width: '100%' }}>
                <PrimaryButton
                  label="Unlock"
                  onPress={() => void unlockWithPin(pin)}
                  loading={busy}
                  gradient
                />
              </View>
            ) : null}
            {biometricOn ? (
              <View style={{ marginTop: 10, width: '100%' }}>
                <PrimaryButton
                  label={`Use ${biometricLabel}`}
                  onPress={() => void runBiometric()}
                  variant="ghost"
                />
              </View>
            ) : null}
            {session && !isGuest ? (
              <Pressable
                onPress={() => void onForgotPin()}
                accessibilityRole="button"
                style={styles.forgotBtn}>
                <Text
                  style={resolveAppTextStyle({
                    color: colors.primary,
                    fontSize: 14,
                    fontWeight: '700',
                  })}>
                  Forgot PIN? Sign out
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  veil: { flex: 1 },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 90,
    elevation: 90,
  },
  screen: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
    alignItems: 'center',
  },
  forgotBtn: {
    marginTop: 22,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
});
