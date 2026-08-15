import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import {
  isAppLockEnabled,
  isAppUnlockedThisSession,
  isBiometricUnlockEnabled,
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
  const { session } = useAuth();
  const [checking, setChecking] = useState(true);
  const [locked, setLocked] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [biometricOn, setBiometricOn] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!session) {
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
      if (!unlocked && bio && !deferPrompt) {
        const ok = await tryBiometricUnlock();
        if (active && ok) setLocked(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [session, deferPrompt]);

  async function onUnlock() {
    setError(null);
    const ok = await verifyPin(pin);
    if (!ok) {
      setError('Wrong PIN');
      return;
    }
    setPin('');
    setLocked(false);
  }

  async function onBiometric() {
    const ok = await tryBiometricUnlock();
    if (ok) setLocked(false);
  }

  if (checking) return null;
  if (!locked) return <>{children}</>;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Text style={[styles.title, { color: colors.text }]}>App locked</Text>
      <Text style={[styles.sub, { color: colors.textMuted }]}>Enter your PIN to continue</Text>
      <TextInput
        value={pin}
        onChangeText={setPin}
        keyboardType="number-pad"
        secureTextEntry
        maxLength={6}
        placeholder="••••"
        placeholderTextColor={colors.textMuted}
        style={[
          styles.input,
          { color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
        ]}
      />
      {error ? <Text style={{ color: colors.danger, marginBottom: 10 }}>{error}</Text> : null}
      <PrimaryButton label="Unlock" onPress={onUnlock} gradient />
      {biometricOn ? (
        <View style={{ marginTop: 10 }}>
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
  },
  title: { fontSize: 28, fontWeight: '800', textAlign: 'center' },
  sub: { textAlign: 'center', marginTop: 8, marginBottom: 24 },
  input: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 22,
    letterSpacing: 8,
    textAlign: 'center',
    marginBottom: 12,
  },
});
