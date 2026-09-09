import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { PinPad } from '@/components/PinPad';
import { PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import {
  isAppLockEnabled,
  isAppUnlockedThisSession,
  isBiometricUnlockEnabled,
  startAppLockBackgroundWatcher,
  tryBiometricUnlock,
  verifyPin,
} from '@/lib/appLock';

export function AppLockGate({
  children,
  deferPrompt = false,
}: {
  children: React.ReactNode;
  /** Skip the biometric sheet until the cold-start splash has finished. */
  deferPrompt?: boolean;
}) {
  const colors = Colors[useColorScheme()];
  const { session, isGuest, user } = useAuth();
  const [checking, setChecking] = useState(true);
  const [locked, setLocked] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [biometricOn, setBiometricOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const promptedRef = useRef(false);

  const signedIn = Boolean(session || isGuest || user);

  useEffect(() => startAppLockBackgroundWatcher(), []);

  useEffect(() => {
    let active = true;
    promptedRef.current = false;
    (async () => {
      if (!signedIn) {
        if (active) {
          setLocked(false);
          setChecking(false);
        }
        return;
      }
      const enabled = await isAppLockEnabled();
      if (!enabled) {
        if (active) {
          setLocked(false);
          setChecking(false);
        }
        return;
      }
      const unlocked = await isAppUnlockedThisSession();
      const bio = await isBiometricUnlockEnabled();
      if (active) {
        setBiometricOn(bio);
        setLocked(!unlocked);
        setChecking(false);
      }
      if (!unlocked && bio && !deferPrompt && !promptedRef.current) {
        promptedRef.current = true;
        const ok = await tryBiometricUnlock();
        if (active && ok) {
          setLocked(false);
          setPin('');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [signedIn, session?.user?.id, user?.id, isGuest, deferPrompt]);

  // When returning from background, show lock again if enabled.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !signedIn) return;
      void (async () => {
        const enabled = await isAppLockEnabled();
        if (!enabled) return;
        const unlocked = await isAppUnlockedThisSession();
        if (unlocked) return;
        setLocked(true);
        setPin('');
        setError(null);
        const bio = await isBiometricUnlockEnabled();
        setBiometricOn(bio);
        if (bio && !deferPrompt) {
          const ok = await tryBiometricUnlock();
          if (ok) setLocked(false);
        }
      })();
    });
    return () => sub.remove();
  }, [signedIn, deferPrompt]);

  async function unlockWithPin(candidate: string) {
    if (candidate.length < 4 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await verifyPin(candidate);
      if (!ok) {
        setError('Wrong PIN');
        setPin('');
        return;
      }
      setPin('');
      setLocked(false);
    } finally {
      setBusy(false);
    }
  }

  async function onBiometric() {
    setError(null);
    const ok = await tryBiometricUnlock();
    if (ok) {
      setLocked(false);
      setPin('');
    }
  }

  if (checking) return null;
  if (!locked) return <>{children}</>;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Text style={resolveAppTextStyle({ color: colors.text, fontSize: 28, fontWeight: '800', textAlign: 'center' })}>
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
        Enter your Expense Tracker PIN
      </Text>
      <PinPad
        value={pin}
        onChange={(v) => {
          setError(null);
          setPin(v);
        }}
        maxLength={6}
        onFilled={(v) => void unlockWithPin(v)}
        disabled={busy}
        hint={null}
      />
      {error ? (
        <Text style={resolveAppTextStyle({ color: colors.danger, marginTop: 12, fontWeight: '600' })}>
          {error}
        </Text>
      ) : null}
      {pin.length >= 4 && pin.length < 6 ? (
        <View style={{ marginTop: 16, width: '100%' }}>
          <PrimaryButton label="Unlock" onPress={() => void unlockWithPin(pin)} loading={busy} gradient />
        </View>
      ) : null}
      {biometricOn ? (
        <View style={{ marginTop: 10, width: '100%' }}>
          <PrimaryButton label="Use fingerprint / Face ID" onPress={onBiometric} variant="ghost" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    justifyContent: 'center',
    padding: 28,
    alignItems: 'center',
  },
});
