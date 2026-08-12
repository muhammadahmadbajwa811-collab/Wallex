import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
} from 'react-native';

import { ErrorText, Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { ensureProfile, updateProfile, friendlyDbError } from '@/lib/profiles';
import { safeGoBack, showMessage } from '@/lib/uiFeedback';

export default function ProfileNameScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!user) return;
      try {
        const profile = await ensureProfile(user.id);
        if (active) setDisplayName(profile?.display_name ?? '');
      } catch {
        // profile table may not exist yet
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

  async function onSave() {
    if (!user) return;
    setError(null);
    setSaving(true);
    try {
      await ensureProfile(user.id);
      await updateProfile(user.id, { display_name: displayName.trim() || null });
      safeGoBack();
      showMessage('Saved', 'Your display name was updated.');
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Update name' }} />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content}>
          <Label>Display name</Label>
          <Field
            value={displayName}
            onChangeText={setDisplayName}
            placeholder="Your name"
            autoFocus
            style={{ marginBottom: 10 }}
          />
          <ErrorText message={error} />
          <PrimaryButton label="Save name" onPress={onSave} loading={saving} gradient />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
});
