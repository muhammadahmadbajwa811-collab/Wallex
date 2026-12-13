import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { CalendarField } from '@/components/CalendarField';
import { GuestLocked } from '@/components/GuestLocked';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ErrorText, Field, Label, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import { toDateInputValue } from '@/lib/expenses';
import { createGoal, listGoals, updateGoal } from '@/lib/goals';
import { parseMoneyInput } from '@/lib/ledgerMath';
import { friendlyDbError } from '@/lib/profiles';
import { paramString, safeGoBack } from '@/lib/uiFeedback';

export default function GoalFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user, isGuest } = useAuth();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const editId = paramString(params.id);
  const isEdit = Boolean(editId);

  const [title, setTitle] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [savedAmount, setSavedAmount] = useState('');
  const [hasDeadline, setHasDeadline] = useState(false);
  const [deadline, setDeadline] = useState(toDateInputValue(new Date()));
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(isEdit);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!editId) return;
    let active = true;
    listGoals()
      .then((rows) => {
        if (!active) return;
        const found = rows.find((g) => g.id === editId);
        if (!found) {
          setNotFound(true);
          setError('Goal not found.');
          return;
        }
        setTitle(found.title);
        setTargetAmount(String(found.target_amount));
        setSavedAmount(String(found.saved_amount));
        setHasDeadline(Boolean(found.deadline));
        if (found.deadline) setDeadline(found.deadline);
        setNote(found.note ?? '');
      })
      .catch((err) => {
        if (active) setError(friendlyDbError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editId]);

  async function onSave() {
    if (!user || savingRef.current) return;
    setError(null);
    if (!title.trim()) {
      setError('Enter a goal title.');
      return;
    }
    const target = parseMoneyInput(targetAmount);
    if (target == null) {
      setError('Enter a valid target amount.');
      return;
    }
    let saved = 0;
    if (!isEdit && savedAmount.trim()) {
      const parsedSaved = parseMoneyInput(savedAmount, { allowZero: true });
      if (parsedSaved == null) {
        setError('Saved amount must be zero or greater.');
        return;
      }
      saved = parsedSaved;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      if (isEdit && editId) {
        await updateGoal({
          id: editId,
          title,
          target_amount: target,
          deadline: hasDeadline ? deadline : null,
          note: note.trim() || null,
        });
      } else {
        await createGoal({
          userId: user.id,
          title,
          target_amount: target,
          saved_amount: saved,
          deadline: hasDeadline ? deadline : null,
          note: note.trim() || null,
        });
      }
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (isGuest) {
    return (
      <>
        <Stack.Screen options={{ title: 'Goals' }} />
        <GuestLocked
          title="Goals need an account"
          body="Create an account to set and track savings goals."
        />
      </>
    );
  }

  if (loading) return <LoadingView />;

  if (notFound) {
    return (
      <>
        <Stack.Screen options={{ title: 'Goal' }} />
        <View style={[styles.flex, styles.content, { backgroundColor: colors.background }]}>
          <ErrorText message={error ?? 'Goal not found.'} />
          <PrimaryButton label="Go back" onPress={() => safeGoBack()} variant="ghost" />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: isEdit ? 'Edit goal' : 'New goal' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
        <Label>Goal title</Label>
        <Field value={title} onChangeText={setTitle} placeholder="e.g. Emergency fund" />

        <Label>Target amount</Label>
        <Field
          value={targetAmount}
          onChangeText={setTargetAmount}
          keyboardType="decimal-pad"
          placeholder="0"
        />

        {!isEdit ? (
          <>
            <Label>Saved so far (optional)</Label>
            <Field
              value={savedAmount}
              onChangeText={setSavedAmount}
              keyboardType="decimal-pad"
              placeholder="0"
            />
          </>
        ) : null}

        <View style={styles.switchRow}>
          <Text style={{ color: colors.text, fontWeight: '600' }}>Set target date</Text>
          <Switch
            value={hasDeadline}
            onValueChange={setHasDeadline}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor="#fff"
          />
        </View>
        {hasDeadline ? (
          <CalendarField value={deadline} onChange={setDeadline} label="Target date" />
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
        <PrimaryButton
          label={isEdit ? 'Save changes' : 'Save goal'}
          onPress={onSave}
          loading={saving}
          gradient
        />
      </KeyboardScreen>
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
