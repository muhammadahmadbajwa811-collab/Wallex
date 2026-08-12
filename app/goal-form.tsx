import { Stack } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { CalendarField } from '@/components/CalendarField';
import { ErrorText, Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { createGoal } from '@/lib/goals';
import { toDateInputValue } from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { safeGoBack } from '@/lib/uiFeedback';

export default function GoalFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const [title, setTitle] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [savedAmount, setSavedAmount] = useState('');
  const [hasDeadline, setHasDeadline] = useState(false);
  const [deadline, setDeadline] = useState(toDateInputValue(new Date()));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSave() {
    if (!user) return;
    setError(null);
    const target = Number(targetAmount);
    if (!title.trim()) {
      setError('Enter a goal title.');
      return;
    }
    if (!targetAmount.trim() || Number.isNaN(target) || target <= 0) {
      setError('Enter a valid target amount.');
      return;
    }
    const saved = savedAmount.trim() ? Number(savedAmount) : 0;
    if (savedAmount.trim() && (Number.isNaN(saved) || saved < 0)) {
      setError('Saved amount must be zero or greater.');
      return;
    }

    setSaving(true);
    try {
      await createGoal({
        userId: user.id,
        title,
        target_amount: target,
        saved_amount: saved,
        deadline: hasDeadline ? deadline : null,
        note: note.trim() || null,
      });
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'New goal' }} />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content}>
          <Label>Goal title</Label>
          <Field value={title} onChangeText={setTitle} placeholder="e.g. Emergency fund" />

          <Label>Target amount</Label>
          <Field
            value={targetAmount}
            onChangeText={setTargetAmount}
            keyboardType="decimal-pad"
            placeholder="0"
          />

          <Label>Saved so far (optional)</Label>
          <Field
            value={savedAmount}
            onChangeText={setSavedAmount}
            keyboardType="decimal-pad"
            placeholder="0"
          />

          <View style={styles.switchRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Set deadline</Text>
            <Switch
              value={hasDeadline}
              onValueChange={setHasDeadline}
              trackColor={{ true: colors.primary }}
            />
          </View>
          {hasDeadline ? (
            <CalendarField value={deadline} onChange={setDeadline} label="Deadline" />
          ) : null}

          <Label>Note (optional)</Label>
          <Field
            value={note}
            onChangeText={setNote}
            placeholder="Why this goal matters"
            multiline
            style={{ minHeight: 80, textAlignVertical: 'top' }}
          />

          <ErrorText message={error} />
          <PrimaryButton label="Save goal" onPress={onSave} loading={saving} gradient />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
});
