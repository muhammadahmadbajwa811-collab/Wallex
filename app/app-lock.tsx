import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { PinPad } from '@/components/PinPad';
import { Card, ErrorText, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { useColorScheme } from '@/components/useColorScheme';
import {
  enableBiometricUnlock,
  getAppLockPin,
  getBiometricCapability,
  isAppLockEnabled,
  isBiometricUnlockEnabled,
  setAppLockEnabled,
  setAppLockPin,
  setBiometricUnlockEnabled,
  type BiometricCapability,
} from '@/lib/appLock';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

type Step = 'home' | 'create' | 'confirm' | 'change';

export default function AppLockScreen() {
  const colors = Colors[useColorScheme()];
  const [enabled, setEnabled] = useState(false);
  const [biometric, setBiometric] = useState(false);
  const [cap, setCap] = useState<BiometricCapability | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [step, setStep] = useState<Step>('home');
  const [draftPin, setDraftPin] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    setEnabled(await isAppLockEnabled());
    setBiometric(await isBiometricUnlockEnabled());
    setCap(await getBiometricCapability());
    const existing = await getAppLockPin();
    setHasPin(Boolean(existing));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function startCreate() {
    setError(null);
    setDraftPin('');
    setPin('');
    setStep('create');
  }

  function startChange() {
    setError(null);
    setDraftPin('');
    setPin('');
    setStep('change');
  }

  function onCreateFilled(next: string) {
    if (next.length < 4) return;
    setDraftPin(next);
    setPin('');
    setError(null);
    setStep('confirm');
  }

  async function savePin(finalPin: string) {
    setSaving(true);
    setError(null);
    try {
      await setAppLockPin(finalPin);
      setEnabled(true);
      setHasPin(true);
      setPin('');
      setDraftPin('');
      setStep('home');
      showMessage('PIN saved', 'Expense Tracker will ask for this PIN when you open the app.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save PIN.');
    } finally {
      setSaving(false);
    }
  }

  async function onConfirmFilled(next: string) {
    if (next !== draftPin) {
      setError('PINs do not match. Try again.');
      setPin('');
      return;
    }
    await savePin(next);
  }

  async function onSaveFromPad() {
    if (step === 'create' || step === 'change') {
      if (!/^\d{4,6}$/.test(pin)) {
        setError('Enter 4–6 digits.');
        return;
      }
      onCreateFilled(pin);
      return;
    }
    if (step === 'confirm') {
      if (pin.length < 4) {
        setError('Enter your PIN again.');
        return;
      }
      await onConfirmFilled(pin);
    }
  }

  async function onToggleLock(next: boolean) {
    if (next) {
      if (!hasPin) {
        startCreate();
        return;
      }
      setEnabled(true);
      await setAppLockEnabled(true);
      return;
    }
    const ok = await confirmAction(
      'Turn off app lock?',
      'Your PIN will be removed. You can set a new one anytime.'
    );
    if (!ok) return;
    setEnabled(false);
    setBiometric(false);
    setHasPin(false);
    await setAppLockEnabled(false);
    showMessage('App lock off', 'PIN lock has been disabled.');
  }

  async function onToggleBiometric(next: boolean) {
    setError(null);
    if (!next) {
      setBiometric(false);
      await setBiometricUnlockEnabled(false);
      return;
    }
    if (!hasPin || !enabled) {
      setError('Create an app PIN first. Fingerprint is an optional unlock method on top of your PIN.');
      return;
    }
    const result = await enableBiometricUnlock();
    if (!result.ok) {
      setBiometric(false);
      setError(result.detail ?? 'Could not enable fingerprint.');
      return;
    }
    setBiometric(true);
    showMessage('Fingerprint on', 'You can unlock with your fingerprint or your app PIN.');
  }

  if (step === 'create' || step === 'confirm' || step === 'change') {
    const title =
      step === 'confirm' ? 'Confirm PIN' : step === 'change' ? 'New PIN' : 'Create PIN';
    const subtitle =
      step === 'confirm'
        ? 'Enter the same PIN again'
        : 'This PIN is only for Expense Tracker — not your phone lock';

    return (
      <>
        <Stack.Screen options={{ title: 'App lock' }} />
        <View style={[styles.container, { backgroundColor: colors.background }]}>
          <Text style={resolveAppTextStyle({ color: colors.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.3 })}>
            {title}
          </Text>
          <Text
            style={resolveAppTextStyle({
              color: colors.textMuted,
              marginTop: 8,
              marginBottom: 28,
              fontSize: 14,
              fontWeight: '500',
              lineHeight: 20,
            })}>
            {subtitle}
          </Text>
          <PinPad
            value={pin}
            onChange={(v) => {
              setError(null);
              setPin(v);
            }}
            maxLength={step === 'confirm' ? draftPin.length || 6 : 6}
            onFilled={step === 'confirm' ? (v) => void onConfirmFilled(v) : undefined}
            disabled={saving}
            hint={step === 'confirm' ? 'Re-enter the same PIN' : 'Choose 4–6 digits, then Continue'}
          />
          <ErrorText message={error} />
          <View style={{ marginTop: 18, width: '100%' }}>
            <PrimaryButton
              label={step === 'confirm' ? 'Confirm & save' : 'Continue'}
              onPress={onSaveFromPad}
              loading={saving}
              gradient
            />
            <View style={{ height: 8 }} />
            <PrimaryButton
              label="Cancel"
              variant="ghost"
              onPress={() => {
                setStep('home');
                setPin('');
                setDraftPin('');
                setError(null);
              }}
            />
          </View>
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'App lock' }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={styles.scroll}>
        <Text
          style={resolveAppTextStyle({
            color: colors.textMuted,
            fontSize: 14,
            fontWeight: '500',
            lineHeight: 20,
            marginBottom: 16,
          })}>
          Expense Tracker uses its own PIN screen. You do not need your phone’s App Lock feature.
          Fingerprint uses the one already saved on this phone.
        </Text>

        <Card>
          <View style={styles.row}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={resolveAppTextStyle({ color: colors.text, fontWeight: '700', fontSize: 15 })}>
                Require PIN to open
              </Text>
              <Text
                style={resolveAppTextStyle({
                  color: colors.textMuted,
                  fontSize: 12,
                  fontWeight: '500',
                  marginTop: 4,
                  lineHeight: 17,
                })}>
                {hasPin
                  ? 'PIN is set. Lock is asked when you open the app.'
                  : 'Turn on to create a 4–6 digit PIN in the app.'}
              </Text>
            </View>
            <Switch
              value={enabled && hasPin}
              onValueChange={onToggleLock}
              trackColor={{ true: colors.primary }}
            />
          </View>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.row}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={resolveAppTextStyle({ color: colors.text, fontWeight: '700', fontSize: 15 })}>
                {cap?.label ?? 'Fingerprint'} unlock
              </Text>
              <Text
                style={resolveAppTextStyle({
                  color: colors.textMuted,
                  fontSize: 12,
                  fontWeight: '500',
                  marginTop: 4,
                  lineHeight: 17,
                })}>
                {!cap?.hardware
                  ? 'No fingerprint or face sensor on this device.'
                  : !cap.enrolled
                    ? 'Add a fingerprint in phone Security settings (not App Lock), then enable here.'
                    : hasPin && enabled
                      ? 'Uses your existing phone fingerprint. Optional — PIN still works.'
                      : 'Set a PIN first, then enable fingerprint.'}
              </Text>
            </View>
            <Switch
              value={biometric}
              disabled={!cap?.available || !hasPin || !enabled}
              onValueChange={onToggleBiometric}
              trackColor={{ true: colors.primary }}
            />
          </View>
        </Card>

        <ErrorText message={error} />

        {hasPin ? (
          <Pressable
            onPress={startChange}
            style={[
              styles.actionRow,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <FontAwesome name="lock" size={16} color={colors.primary} />
            <Text style={resolveAppTextStyle({ color: colors.text, fontWeight: '700', flex: 1 })}>
              Change PIN
            </Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Pressable>
        ) : (
          <PrimaryButton label="Create PIN" onPress={startCreate} gradient />
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { padding: 20, paddingBottom: 40 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
  },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 6 },
  actionRow: {
    marginTop: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
});
