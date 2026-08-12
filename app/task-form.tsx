import { Stack } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
} from 'react-native';

import { CalendarField } from '@/components/CalendarField';
import { ErrorText, Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import { createTask } from '@/lib/tasks';
import { toDateInputValue } from '@/lib/expenses';
import { friendlyDbError } from '@/lib/profiles';
import { safeGoBack } from '@/lib/uiFeedback';

export default function TaskFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(toDateInputValue(new Date()));
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSave() {
    if (!user) return;
    setError(null);
    if (!title.trim()) {
      setError('Enter a task title.');
      return;
    }
    let amountVal: number | null = null;
    if (amount.trim()) {
      amountVal = Number(amount);
      if (Number.isNaN(amountVal) || amountVal <= 0) {
        setError('Enter a valid amount or leave blank.');
        return;
      }
    }

    setSaving(true);
    try {
      await createTask({
        userId: user.id,
        title,
        due_date: dueDate,
        amount: amountVal,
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
      <Stack.Screen options={{ title: 'New task' }} />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content}>
          <Label>Title</Label>
          <Field value={title} onChangeText={setTitle} placeholder="e.g. Pay electricity bill" />

          <CalendarField value={dueDate} onChange={setDueDate} label="Due date" />

          <Label>Amount (optional)</Label>
          <Field
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            placeholder="0"
          />

          <Label>Note (optional)</Label>
          <Field
            value={note}
            onChangeText={setNote}
            placeholder="Extra details"
            multiline
            style={{ minHeight: 80, textAlignVertical: 'top' }}
          />

          <ErrorText message={error} />
          <PrimaryButton label="Save task" onPress={onSave} loading={saving} gradient />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
});
