import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ErrorText, Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { PASSWORD_HINT, validatePassword } from '@/lib/password';
import { supabase } from '@/lib/supabase';
import { safeGoBack, showMessage } from '@/lib/uiFeedback';

export default function ChangePasswordScreen() {
  const colors = Colors[useColorScheme()];
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSave() {
    setError(null);
    const passwordError = validatePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setSaving(true);
    try {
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
      <Stack.Screen options={{ title: 'Change password' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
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
            placeholder="Repeat password"
            style={{ marginBottom: 10 }}
            autoComplete="new-password"
            textContentType="newPassword"
          />
          <ErrorText message={error} />
          <PrimaryButton label="Update password" onPress={onSave} loading={saving} gradient />
      </KeyboardScreen>
    </>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 20, paddingBottom: 48 },
});
