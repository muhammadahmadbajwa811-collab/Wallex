import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ButtonStack, ErrorText, Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { PASSWORD_HINT, validatePassword } from '@/lib/password';
import { supabase } from '@/lib/supabase';
import { paramString, safeGoBack, showMessage } from '@/lib/uiFeedback';

export default function ChangePasswordScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const params = useLocalSearchParams<{ recovery?: string | string[] }>();
  const recovery = paramString(params.recovery) === '1';
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSave() {
    setError(null);
    if (!recovery) {
      if (!current) {
        setError('Enter your current password.');
        return;
      }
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
    if (!recovery && current === password) {
      setError('New password must be different from the current one.');
      return;
    }
    setSaving(true);
    try {
      if (!recovery) {
        const email = user?.email?.trim();
        if (!email) throw new Error('Your account has no email on file.');
        const { error: authError } = await supabase.auth.signInWithPassword({
          email,
          password: current,
        });
        if (authError) throw new Error('Current password is incorrect.');
      }
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      safeGoBack();
      showMessage('Saved', 'Your password was updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: recovery ? 'Set new password' : 'Change password' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
        {recovery ? (
          <Label>Choose a new password after the reset link.</Label>
        ) : (
          <>
            <Label>Current password</Label>
            <Field
              value={current}
              onChangeText={setCurrent}
              secureTextEntry
              placeholder="Current password"
              autoComplete="password"
              textContentType="password"
            />
          </>
        )}
        <Label>New password</Label>
        <Field
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          placeholder={PASSWORD_HINT}
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <Label>Confirm password</Label>
        <Field
          value={confirm}
          onChangeText={setConfirm}
          secureTextEntry
          placeholder="Repeat new password"
          style={{ marginBottom: 10 }}
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <ErrorText message={error} />
        <ButtonStack>
          <PrimaryButton
            label={recovery ? 'Save new password' : 'Update password'}
            onPress={onSave}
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
});
