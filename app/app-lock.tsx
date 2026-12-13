import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PinPad } from '@/components/PinPad';
import { Card, ErrorText, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import {
  enableBiometricUnlock,
  getAppLockPinLength,
  getBiometricCapability,
  hasAppLockPin,
  isAppLockEnabled,
  isBiometricUnlockEnabled,
  setAppLockEnabled,
  setAppLockPin,
  setBiometricUnlockEnabled,
  tryBiometricUnlock,
  verifyPinWithStatus,
  type BiometricCapability,
} from '@/lib/appLock';
import { languageWantsRtl, useLanguage } from '@/lib/i18n';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

type Step = 'home' | 'verify-change' | 'verify-disable' | 'create' | 'confirm' | 'change';

export default function AppLockScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const { t, code } = useLanguage();
  const rtl = languageWantsRtl(code);

  const [enabled, setEnabled] = useState(false);
  const [biometric, setBiometric] = useState(false);
  const [cap, setCap] = useState<BiometricCapability | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [existingLen, setExistingLen] = useState(6);
  const [step, setStep] = useState<Step>('home');
  const [draftPin, setDraftPin] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const savingRef = useRef(false);
  const bioBusyRef = useRef(false);

  const refresh = useCallback(async () => {
    const [on, bio, capability, pinSet, pinLen] = await Promise.all([
      isAppLockEnabled(),
      isBiometricUnlockEnabled(),
      getBiometricCapability(),
      hasAppLockPin(),
      getAppLockPinLength(),
    ]);
    setEnabled(on);
    setBiometric(bio);
    setCap(capability);
    setHasPin(pinSet);
    setExistingLen(pinLen);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  function resetToHome() {
    setStep('home');
    setPin('');
    setDraftPin('');
    setError(null);
  }

  function startCreate() {
    setError(null);
    setDraftPin('');
    setPin('');
    setStep('create');
  }

  async function startChange() {
    setError(null);
    setDraftPin('');
    setPin('');
    if (hasPin) {
      setStep('verify-change');
    } else {
      setStep('create');
    }
  }

  function onCreateFilled(next: string) {
    if (next.length < 4) return;
    setDraftPin(next);
    setPin('');
    setError(null);
    setStep('confirm');
  }

  async function savePin(finalPin: string) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await setAppLockPin(finalPin);
      setEnabled(true);
      setHasPin(true);
      setExistingLen(finalPin.length);
      resetToHome();
      showMessage('PIN saved', 'Wallex will ask for this PIN when you open the app.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save PIN.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function performDisableLock() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await setAppLockEnabled(false);
      setEnabled(false);
      setBiometric(false);
      setHasPin(false);
      resetToHome();
      showMessage('App lock off', 'PIN lock has been disabled.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disable app lock.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function onVerifyExisting(candidate: string) {
    if (savingRef.current || candidate.length < 4) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const res = await verifyPinWithStatus(candidate);
      if (!res.ok) {
        setPin('');
        if (res.lockoutMs) {
          setError(`Too many attempts. Try again in ${Math.ceil(res.lockoutMs / 1000)}s.`);
        } else {
          setError('Wrong current PIN.');
        }
        return;
      }
      setPin('');
      if (step === 'verify-change') {
        setStep('change');
      } else if (step === 'verify-disable') {
        savingRef.current = false;
        setSaving(false);
        await performDisableLock();
        return;
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function verifyWithBiometricForAction(targetStep: 'verify-change' | 'verify-disable') {
    if (bioBusyRef.current) return;
    bioBusyRef.current = true;
    try {
      const res = await tryBiometricUnlock();
      if (!res.ok) {
        if (res.detail) setError(res.detail);
        return;
      }
      setError(null);
      setPin('');
      if (targetStep === 'verify-change') {
        setStep('change');
      } else {
        await performDisableLock();
      }
    } finally {
      bioBusyRef.current = false;
    }
  }

  async function onConfirmFilled(next: string) {
    if (savingRef.current) return;
    if (next !== draftPin) {
      setError('PINs do not match. Try again.');
      setPin('');
      return;
    }
    await savePin(next);
  }

  async function onSaveFromPad() {
    if (savingRef.current) return;
    if (step === 'verify-change' || step === 'verify-disable') {
      if (pin.length < 4) {
        setError('Enter your current PIN.');
        return;
      }
      await onVerifyExisting(pin);
      return;
    }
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
    setError(null);
    if (next) {
      if (!hasPin) {
        startCreate();
        return;
      }
      try {
        await setAppLockEnabled(true);
        setEnabled(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not enable app lock.');
      }
      return;
    }
    const ok = await confirmAction(
      'Turn off app lock?',
      'Verify your current PIN to disable app lock and remove your saved PIN.',
      { confirmLabel: 'Continue', destructive: true }
    );
    if (!ok) return;
    setPin('');
    setDraftPin('');
    setStep('verify-disable');
  }

  async function onToggleBiometric(next: boolean) {
    if (bioBusyRef.current) return;
    bioBusyRef.current = true;
    setError(null);
    const bioLabel = cap?.label ?? 'Biometrics';
    try {
      if (!next) {
        await setBiometricUnlockEnabled(false);
        setBiometric(false);
        return;
      }
      if (!hasPin || !enabled) {
        setError(`Create an app PIN first. ${bioLabel} is an optional unlock method on top of your PIN.`);
        return;
      }
      const result = await enableBiometricUnlock(bioLabel);
      if (!result.ok) {
        setBiometric(false);
        setError(result.detail ?? `Could not enable ${bioLabel.toLowerCase()}.`);
        return;
      }
      setBiometric(true);
      showMessage(`${bioLabel} on`, `You can unlock with ${bioLabel.toLowerCase()} or your app PIN.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update biometric unlock.');
    } finally {
      bioBusyRef.current = false;
    }
  }

  const bioLabel = cap?.label ?? 'Biometrics';

  if (step !== 'home') {
    const isVerifyStep = step === 'verify-change' || step === 'verify-disable';
    const title =
      step === 'verify-change'
        ? 'Enter current PIN'
        : step === 'verify-disable'
          ? 'Confirm current PIN'
          : step === 'confirm'
            ? 'Confirm PIN'
            : step === 'change'
              ? 'New PIN'
              : 'Create PIN';
    const subtitle =
      step === 'verify-change'
        ? 'Verify your current PIN before choosing a new one'
        : step === 'verify-disable'
          ? 'Verify your current PIN to turn off App lock'
          : step === 'confirm'
            ? 'Enter the same PIN again'
            : 'This PIN is only for Wallex — not your phone lock';

    const maxLen = isVerifyStep
      ? existingLen
      : step === 'confirm'
        ? draftPin.length || 6
        : 6;

    return (
      <>
        <Stack.Screen options={{ title: t('screens.appLock', 'App lock') }} />
        <ScrollView
          style={{ flex: 1, backgroundColor: colors.background }}
          contentContainerStyle={[
            styles.container,
            { paddingBottom: Math.max(insets.bottom, 16) + 24 },
          ]}
          keyboardShouldPersistTaps="handled">
          <Text
            style={resolveAppTextStyle({
              color: colors.text,
              fontSize: 24,
              fontWeight: '800',
              letterSpacing: -0.3,
              textAlign: 'center',
            })}>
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
              textAlign: 'center',
            })}>
            {subtitle}
          </Text>
          <PinPad
            value={pin}
            onChange={(v) => {
              setError(null);
              setPin(v);
            }}
            maxLength={maxLen}
            onFilled={
              isVerifyStep
                ? (v) => void onVerifyExisting(v)
                : step === 'confirm'
                  ? (v) => void onConfirmFilled(v)
                  : undefined
            }
            disabled={saving}
            hint={
              isVerifyStep
                ? 'Enter your current PIN'
                : step === 'confirm'
                  ? 'Re-enter the same PIN'
                  : 'Choose 4–6 digits, then tap Continue'
            }
          />
          <ErrorText message={error} />
          <View style={{ marginTop: 18, width: '100%' }}>
            <PrimaryButton
              label={
                isVerifyStep
                  ? 'Verify'
                  : step === 'confirm'
                    ? 'Confirm & save'
                    : 'Continue'
              }
              onPress={onSaveFromPad}
              loading={saving}
              gradient
            />
            {isVerifyStep && biometric && cap?.available ? (
              <PrimaryButton
                label={`Verify with ${bioLabel}`}
                variant="ghost"
                onPress={() => void verifyWithBiometricForAction(step)}
              />
            ) : null}
            <PrimaryButton label="Cancel" variant="ghost" onPress={resetToHome} />
          </View>
        </ScrollView>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: t('screens.appLock', 'App lock') }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: Math.max(insets.bottom, 16) + 28 },
        ]}>
        <Text
          style={resolveAppTextStyle({
            color: colors.textMuted,
            fontSize: 14,
            fontWeight: '500',
            lineHeight: 20,
            marginBottom: 16,
          })}>
          Wallex uses its own encrypted PIN screen stored in your phone’s secure keystore.
          {cap?.available ? ` ${bioLabel} uses the one already saved on this phone.` : ''}
        </Text>

        <Card>
          <View style={styles.row}>
            <View style={{ flex: 1, paddingEnd: 12 }}>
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
                  ? 'PIN is set. Lock is asked when you open or return to Wallex.'
                  : 'Turn on to create a 4–6 digit PIN in the app.'}
              </Text>
            </View>
            <Switch
              value={enabled && hasPin}
              onValueChange={(v) => void onToggleLock(v)}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#fff"
            />
          </View>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.row}>
            <View style={{ flex: 1, paddingEnd: 12 }}>
              <Text style={resolveAppTextStyle({ color: colors.text, fontWeight: '700', fontSize: 15 })}>
                {bioLabel} unlock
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
                    ? 'Add a fingerprint or face in phone Security settings first, then enable here.'
                    : hasPin && enabled
                      ? `Uses your phone’s ${bioLabel.toLowerCase()}. Optional — PIN still works.`
                      : `Set a PIN first, then enable ${bioLabel.toLowerCase()}.`}
              </Text>
            </View>
            <Switch
              value={biometric}
              disabled={!cap?.available || !hasPin || !enabled}
              onValueChange={(v) => void onToggleBiometric(v)}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#fff"
            />
          </View>
        </Card>

        <ErrorText message={error} />

        {hasPin ? (
          <Pressable
            onPress={() => void startChange()}
            accessibilityRole="button"
            style={[
              styles.actionRow,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <FontAwesome name="lock" size={16} color={colors.primary} />
            <Text style={resolveAppTextStyle({ color: colors.text, fontWeight: '700', flex: 1 })}>
              Change PIN
            </Text>
            <FontAwesome
              name={rtl ? 'chevron-left' : 'chevron-right'}
              size={12}
              color={colors.primary}
            />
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
    flexGrow: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { padding: 20 },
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
