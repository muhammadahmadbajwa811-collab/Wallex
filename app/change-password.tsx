import FontAwesome from '@expo/vector-icons/FontAwesome';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { GuestLocked } from '@/components/GuestLocked';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ButtonStack, ErrorText, Field, Label, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { PASSWORD_RECOVERY_KEY, useAuth } from '@/lib/auth';
import { PASSWORD_HINT, validatePassword } from '@/lib/password';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { supabase } from '@/lib/supabase';
import { paramString, safeGoBack, showMessage } from '@/lib/uiFeedback';

export default function ChangePasswordScreen() {
  const scheme = useColorScheme();
  useFocusedStatusBar(scheme === 'dark' ? 'light' : 'dark');
  const colors = Colors[scheme];
  const { user, isGuest } = useAuth();
  const params = useLocalSearchParams<{ recovery?: string | string[] }>();
  const wantsRecovery = paramString(params.recovery) === '1';

  const [checkingRecovery, setCheckingRecovery] = useState(wantsRecovery);
  const [recoveryVerified, setRecoveryVerified] = useState(false);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const isGoogleOnly =
    (user?.app_metadata?.provider || user?.identities?.[0]?.provider) === 'google' &&
    !(user?.identities ?? []).some((id) => id.provider === 'email');

  useEffect(() => {
    if (!wantsRecovery) {
      setRecoveryVerified(false);
      setCheckingRecovery(false);
      return;
    }
    let mounted = true;
    void AsyncStorage.getItem(PASSWORD_RECOVERY_KEY)
      .then((flag) => {
        if (mounted) setRecoveryVerified(flag === '1');
      })
      .finally(() => {
        if (mounted) setCheckingRecovery(false);
      });
    return () => {
      mounted = false;
    };
  }, [wantsRecovery]);

  if (isGuest) {
    return (
      <>
        <Stack.Screen options={{ title: 'Change password' }} />
        <GuestLocked
          title="Password requires an account"
          body="Create an account to set a password and sync your data securely."
        />
      </>
    );
  }

  if (isGoogleOnly && !recoveryVerified) {
    return (
      <>
        <Stack.Screen options={{ title: 'Change password' }} />
        <GuestLocked
          title="Managed by Google"
          body="You signed in with Google. Change your password directly in your Google Account settings."
        />
      </>
    );
  }

  if (checkingRecovery) return <LoadingView />;

  async function onSave() {
    if (savingRef.current) return;
    setError(null);
    if (!recoveryVerified && !current) {
      setError('Enter your current password.');
      return;
    }
    const passwordError = validatePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    if (!recoveryVerified && current === password) {
      setError('New password must be different from the current one.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      if (!recoveryVerified) {
        const email = user?.email?.trim();
        if (!email) throw new Error('Your account has no email on file.');
        const { error: authError } = await supabase.auth.signInWithPassword({
          email,
          password: current,
        });
        if (authError) {
          const msg = authError.message.toLowerCase();
          if (msg.includes('invalid') || msg.includes('credentials') || msg.includes('password')) {
            throw new Error('Current password is incorrect.');
          }
          throw new Error(authError.message || 'Could not verify your current password. Check your connection.');
        }
      }
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      if (recoveryVerified) {
        await AsyncStorage.removeItem(PASSWORD_RECOVERY_KEY).catch(() => undefined);
      }
      safeGoBack();
      showMessage('Saved', 'Your password was updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: recoveryVerified ? 'Set new password' : 'Change password' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
        {recoveryVerified ? (
          <Label>Choose a new password after opening your reset link.</Label>
        ) : (
          <>
            <Label>Current password</Label>
            <View style={styles.pwWrap}>
              <Field
                value={current}
                onChangeText={setCurrent}
                secureTextEntry={!showCurrent}
                placeholder="Current password"
                autoComplete="password"
                textContentType="password"
                style={{ paddingRight: 46 }}
              />
              <Pressable
                accessibilityLabel={showCurrent ? 'Hide current password' : 'Show current password'}
                onPress={() => setShowCurrent((v) => !v)}
                hitSlop={10}
                style={styles.eyeBtn}>
                <FontAwesome
                  name={showCurrent ? 'eye-slash' : 'eye'}
                  size={17}
                  color={colors.textMuted}
                />
              </Pressable>
            </View>
          </>
        )}
        <Label>New password</Label>
        <View style={styles.pwWrap}>
          <Field
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showNew}
            placeholder={PASSWORD_HINT}
            autoComplete="new-password"
            textContentType="newPassword"
            style={{ paddingRight: 46 }}
          />
          <Pressable
            accessibilityLabel={showNew ? 'Hide new password' : 'Show new password'}
            onPress={() => setShowNew((v) => !v)}
            hitSlop={10}
            style={styles.eyeBtn}>
            <FontAwesome name={showNew ? 'eye-slash' : 'eye'} size={17} color={colors.textMuted} />
          </Pressable>
        </View>
        <Label>Confirm password</Label>
        <View style={styles.pwWrap}>
          <Field
            value={confirm}
            onChangeText={setConfirm}
            secureTextEntry={!showConfirm}
            placeholder="Repeat new password"
            style={{ marginBottom: 10, paddingRight: 46 }}
            autoComplete="new-password"
            textContentType="newPassword"
          />
          <Pressable
            accessibilityLabel={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
            onPress={() => setShowConfirm((v) => !v)}
            hitSlop={10}
            style={styles.eyeBtn}>
            <FontAwesome
              name={showConfirm ? 'eye-slash' : 'eye'}
              size={17}
              color={colors.textMuted}
            />
          </Pressable>
        </View>
        <ErrorText message={error} />
        <ButtonStack>
          <PrimaryButton
            label={recoveryVerified ? 'Save new password' : 'Update password'}
            onPress={() => void onSave()}
            loading={saving}
            gradient
          />
        </ButtonStack>
      </KeyboardScreen>
    </>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 20, paddingBottom: 48 },
  pwWrap: { position: 'relative' },
  eyeBtn: { position: 'absolute', right: 14, top: 16, padding: 4 },
});
