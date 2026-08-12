import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { Card, ErrorText, Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import {
  deviceSupportsBiometrics,
  getAppLockPin,
  isAppLockEnabled,
  isBiometricUnlockEnabled,
  setAppLockEnabled,
  setAppLockPin,
  setBiometricUnlockEnabled,
} from '@/lib/appLock';
import { showMessage } from '@/lib/uiFeedback';

export default function AppLockScreen() {
  const colors = Colors[useColorScheme()];
  const [enabled, setEnabled] = useState(false);
  const [biometric, setBiometric] = useState(false);
  const [canBiometric, setCanBiometric] = useState(false);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [hasPin, setHasPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      setEnabled(await isAppLockEnabled());
      setBiometric(await isBiometricUnlockEnabled());
      setCanBiometric(await deviceSupportsBiometrics());
      const existing = await getAppLockPin();
      setHasPin(Boolean(existing));
    })();
  }, []);

  async function onSavePin() {
    setError(null);
    if (!/^\d{4,6}$/.test(pin)) {
      setError('PIN must be 4–6 digits.');
      return;
    }
    if (pin !== confirmPin) {
      setError('PINs do not match.');
      return;
    }
    setSaving(true);
    try {
      await setAppLockPin(pin);
      setEnabled(true);
      setHasPin(true);
      setPin('');
      setConfirmPin('');
      showMessage('Saved', 'App lock PIN is on.');
    } finally {
      setSaving(false);
    }
  }

  async function onToggleLock(next: boolean) {
    if (next && !hasPin) {
      setError('Set a PIN first, then turn lock on.');
      setEnabled(false);
      return;
    }
    setEnabled(next);
    await setAppLockEnabled(next);
    if (!next) {
      setBiometric(false);
      setHasPin(false);
      showMessage('App lock off', 'PIN lock has been disabled.');
    }
  }

  async function onToggleBiometric(next: boolean) {
    if (next && !enabled) {
      showMessage('Turn on app lock first', 'Set a PIN before enabling fingerprint.');
      return;
    }
    setBiometric(next);
    await setBiometricUnlockEnabled(next);
  }

  return (
    <>
      <Stack.Screen options={{ title: 'App lock' }} />
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Card>
          <View style={styles.row}>
            <Text style={{ color: colors.text, flex: 1, fontWeight: '600' }}>Require PIN to open app</Text>
            <Switch value={enabled} onValueChange={onToggleLock} trackColor={{ true: colors.primary }} />
          </View>
          {canBiometric ? (
            <View style={styles.row}>
              <Text style={{ color: colors.text, flex: 1, fontWeight: '600' }}>
                Unlock with fingerprint / Face ID
              </Text>
              <Switch
                value={biometric}
                onValueChange={onToggleBiometric}
                trackColor={{ true: colors.primary }}
              />
            </View>
          ) : (
            <Text style={{ color: colors.textMuted, marginTop: 8, fontSize: 13 }}>
              Biometrics are not available on this device.
            </Text>
          )}
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>
          {hasPin ? 'Change PIN' : 'Set PIN'}
        </Text>
        <Label>New PIN (4–6 digits)</Label>
        <Field
          value={pin}
          onChangeText={setPin}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={6}
          placeholder="••••"
        />
        <Label>Confirm PIN</Label>
        <Field
          value={confirmPin}
          onChangeText={setConfirmPin}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={6}
          placeholder="••••"
          style={{ marginBottom: 10 }}
        />
        <ErrorText message={error} />
        <PrimaryButton label="Save PIN" onPress={onSavePin} loading={saving} gradient />

        <Pressable onPress={() => undefined}>
          <Text style={[styles.hint, { color: colors.textMuted }]}>
            After you close the app, you’ll need your PIN (or biometrics) to open it again.
          </Text>
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
  },
  section: { marginTop: 24, marginBottom: 10, fontSize: 18, fontWeight: '800' },
  hint: { marginTop: 16, fontSize: 13, lineHeight: 18 },
});
