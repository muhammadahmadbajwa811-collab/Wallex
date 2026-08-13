import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { KeyboardScreen } from '@/components/KeyboardScreen';
import {
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import {
  getMonthlyBudget,
  listCategoryBudgets,
  monthKey,
  upsertCategoryBudget,
  upsertMonthlyBudget,
} from '@/lib/budgets';
import { useAuth } from '@/lib/auth';
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { useCategoryOptions } from '@/lib/useCategories';
import type { Budget } from '@/types/expense';

export default function BudgetFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const expenseCategories = useCategoryOptions('expense');
  const month = monthKey();
  const cachedMonthly = user
    ? cacheGet<Budget | null>(`budget:month:${user.id}:${month}`)
    : undefined;
  const cachedCats = user ? cacheGet<Budget[]>(`budget:cats:${user.id}:${month}`) : undefined;
  const [monthlyAmount, setMonthlyAmount] = useState(
    cachedMonthly?.amount != null ? String(cachedMonthly.amount) : ''
  );
  const [categoryAmounts, setCategoryAmounts] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const c of cachedCats ?? []) {
      if (c.category) map[c.category] = String(c.amount);
    }
    return map;
  });
  const [loading, setLoading] = useState(cachedMonthly === undefined && cachedCats === undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setError(null);
      const monthly = await getMonthlyBudget(user.id);
      if (monthly) setMonthlyAmount(String(monthly.amount));

      const cats = await listCategoryBudgets(user.id);
      const map: Record<string, string> = {};
      for (const c of cats) {
        if (c.category) map[c.category] = String(c.amount);
      }
      setCategoryAmounts(map);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  async function onSave() {
    if (!user) return;
    setError(null);
    setSuccess(null);
    const monthly = Number(monthlyAmount);
    if (!monthlyAmount.trim() || Number.isNaN(monthly) || monthly <= 0) {
      setError('Enter a valid monthly budget amount.');
      return;
    }

    setSaving(true);
    try {
      await upsertMonthlyBudget(user.id, monthly);

      for (const cat of expenseCategories) {
        const raw = categoryAmounts[cat]?.trim();
        if (raw) {
          const amt = Number(raw);
          if (!Number.isNaN(amt) && amt > 0) {
            await upsertCategoryBudget(user.id, cat, amt);
          }
        }
      }

      setSuccess('Budget saved.');
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingView />;

  return (
    <>
      <Stack.Screen options={{ title: 'Budget' }} />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
          <Text style={[styles.hint, { color: colors.textMuted }]}>
            Set your overall monthly spending limit. Optional per-category caps below.
          </Text>

          <Label>Monthly budget</Label>
          <Field
            value={monthlyAmount}
            onChangeText={setMonthlyAmount}
            keyboardType="decimal-pad"
            placeholder="e.g. 50000"
          />

          <Label>Category budgets (optional)</Label>
          {expenseCategories.map((cat) => (
            <View key={cat} style={styles.catRow}>
              <Text style={[styles.catName, { color: colors.text }]}>{cat}</Text>
              <Field
                value={categoryAmounts[cat] ?? ''}
                onChangeText={(text) =>
                  setCategoryAmounts((prev) => ({ ...prev, [cat]: text }))
                }
                keyboardType="decimal-pad"
                placeholder="—"
                style={styles.catField}
              />
            </View>
          ))}

          <ErrorText message={error} />
          {success ? (
            <Text style={[styles.success, { color: colors.success }]}>{success}</Text>
          ) : null}
          <PrimaryButton label="Save budget" onPress={onSave} loading={saving} gradient />
      </KeyboardScreen>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 40 },
  hint: { fontSize: 14, lineHeight: 20, marginBottom: 16 },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 4,
  },
  catName: { width: 110, fontWeight: '600', fontSize: 14 },
  catField: { flex: 1, marginBottom: 8 },
  success: { marginBottom: 12, fontWeight: '600' },
});
