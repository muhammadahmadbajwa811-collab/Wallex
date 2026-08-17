import { format } from 'date-fns';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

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
  applyMonthlySplit,
  clearDailyStanding,
  daysInMonth,
  deleteCategoryBudget,
  flexibleSplit,
  getMonthlyBudget,
  getStandingBudget,
  listCategoryBudgets,
  monthKey,
  reservedFromCategories,
  splitMonthlyAmount,
  upsertCategoryBudget,
  upsertMonthlyBudget,
  upsertStandingBudget,
} from '@/lib/budgets';
import { isFixedBudgetCategory } from '@/constants/Categories';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { useCategoryOptions } from '@/lib/useCategories';
import { useWeekStart } from '@/lib/weekStart';
import type { Budget } from '@/types/expense';

function parseOptionalAmount(raw: string, label: string): number | null {
  const value = raw.trim();
  if (!value) return null;
  const amount = Number(value);
  if (Number.isNaN(amount) || amount <= 0) {
    throw new Error(`Enter a valid ${label} amount, or leave it empty.`);
  }
  return amount;
}

function collectedCategories(map: Record<string, string>) {
  const rows: { category: string; amount: number }[] = [];
  for (const [category, raw] of Object.entries(map)) {
    const value = raw.trim();
    if (!value) continue;
    const amount = Number(value);
    if (!Number.isNaN(amount) && amount > 0) rows.push({ category, amount });
  }
  return rows;
}

export default function BudgetFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const { formatMoney } = useCurrency();
  const { weekStartsOn } = useWeekStart();
  const expenseCategories = useCategoryOptions('expense');
  const month = monthKey();
  const cachedMonthly = user
    ? cacheGet<Budget | null>(`budget:month:${user.id}:${month}`)
    : undefined;
  const cachedDaily = user ? cacheGet<Budget | null>(`budget:standing:daily:${user.id}`) : undefined;
  const cachedWeekly = user
    ? cacheGet<Budget | null>(`budget:standing:weekly:${user.id}`)
    : undefined;
  const cachedCats = user ? cacheGet<Budget[]>(`budget:cats:${user.id}:${month}`) : undefined;
  const [monthlyAmount, setMonthlyAmount] = useState(
    cachedMonthly?.amount != null ? String(cachedMonthly.amount) : ''
  );
  const [hasDaily, setHasDaily] = useState(Boolean(cachedDaily?.amount));
  const [hasWeekly, setHasWeekly] = useState(Boolean(cachedWeekly?.amount));
  const [weekdayCap, setWeekdayCap] = useState<number | null>(null);
  const [weekendCap, setWeekendCap] = useState<number | null>(null);
  const [weeklyCap, setWeeklyCap] = useState(cachedWeekly?.amount ?? null);
  const [categoryAmounts, setCategoryAmounts] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const c of cachedCats ?? []) {
      if (c.category) map[c.category] = String(c.amount);
    }
    return map;
  });
  const [loading, setLoading] = useState(
    cachedMonthly === undefined && cachedCats === undefined && cachedDaily === undefined
  );
  const [saving, setSaving] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const monthLabel = format(new Date(), 'MMMM yyyy');
  const days = daysInMonth();
  const weekLabel = weekStartsOn === 1 ? 'Monday–Sunday' : 'Sunday–Saturday';
  const preview = useMemo(() => {
    const monthly = Number(monthlyAmount);
    if (!monthlyAmount.trim() || Number.isNaN(monthly) || monthly <= 0) return null;
    const reserved = reservedFromCategories(collectedCategories(categoryAmounts));
    return flexibleSplit(monthly, reserved);
  }, [monthlyAmount, categoryAmounts]);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setError(null);
      const [monthly, daily, weekday, weekend, weekly, cats] = await Promise.all([
        getMonthlyBudget(user.id),
        getStandingBudget(user.id, 'daily'),
        getStandingBudget(user.id, 'daily-weekday'),
        getStandingBudget(user.id, 'daily-weekend'),
        getStandingBudget(user.id, 'weekly'),
        listCategoryBudgets(user.id),
      ]);
      setMonthlyAmount(monthly ? String(monthly.amount) : '');
      setHasDaily(Boolean(daily?.amount || weekday?.amount || weekend?.amount));
      setHasWeekly(Boolean(weekly?.amount));
      setWeekdayCap(weekday?.amount ?? daily?.amount ?? null);
      setWeekendCap(weekend?.amount ?? daily?.amount ?? null);
      setWeeklyCap(weekly?.amount ?? null);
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

  async function persistMonthly() {
    if (!user) return null;
    const monthly = parseOptionalAmount(monthlyAmount, 'monthly budget');
    if (monthly == null) {
      throw new Error('Enter a monthly budget first.');
    }
    const categories = collectedCategories(categoryAmounts);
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
    return { monthly, categories };
  }

  async function applySplit(kinds: Array<'daily' | 'weekly'>) {
    if (!user || kinds.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await persistMonthly();
      if (!saved) return;
      await applyMonthlySplit(user.id, saved.monthly, saved.categories, kinds);
      const plan = flexibleSplit(saved.monthly, reservedFromCategories(saved.categories));
      setHasDaily(kinds.includes('daily') || hasDaily);
      setHasWeekly(kinds.includes('weekly') || hasWeekly);
      if (kinds.includes('daily')) {
        setWeekdayCap(plan.weekday);
        setWeekendCap(plan.weekend);
      }
      if (kinds.includes('weekly')) setWeeklyCap(plan.weekly);
      setSplitOpen(false);
      const labels = kinds.map((k) => (k === 'daily' ? 'daily' : 'weekly')).join(' and ');
      setSuccess(`Monthly budget saved. ${labels} caps were split from flexible spend.`);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  async function onSave() {
    if (!user) return;
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      const saved = await persistMonthly();
      if (!saved) return;
      const existingKinds: Array<'daily' | 'weekly'> = [
        ...(hasDaily ? (['daily'] as const) : []),
        ...(hasWeekly ? (['weekly'] as const) : []),
      ];
      if (existingKinds.length > 0) {
        await applyMonthlySplit(user.id, saved.monthly, saved.categories, existingKinds);
        const plan = flexibleSplit(saved.monthly, reservedFromCategories(saved.categories));
        if (hasDaily) {
          setWeekdayCap(plan.weekday);
          setWeekendCap(plan.weekend);
        }
        if (hasWeekly) setWeeklyCap(plan.weekly);
        setSuccess('Monthly budget saved. Daily and weekly caps were updated from it.');
      } else {
        setSuccess('Monthly budget saved.');
        setSplitOpen(true);
      }
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  async function removeSplit(kind: 'daily' | 'weekly') {
    if (!user) return;
    setSaving(true);
    setError(null);
    try {
      if (kind === 'daily') {
        await clearDailyStanding(user.id);
        setHasDaily(false);
        setWeekdayCap(null);
        setWeekendCap(null);
      } else {
        await upsertStandingBudget(user.id, 'weekly', null);
        const rows = await listCategoryBudgets(user.id, 'weekly');
        await Promise.all(
          rows.map((row) =>
            row.category ? deleteCategoryBudget(user.id, row.category, 'weekly') : Promise.resolve()
          )
        );
        setHasWeekly(false);
        setWeeklyCap(null);
      }
      setSuccess(`${kind === 'daily' ? 'Daily' : 'Weekly'} budget removed.`);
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
            Set this month’s spending limit first ({monthLabel}). After you save, you can split the
            leftover (after Bills and subscriptions) into daily and weekly caps. Weekends get a
            larger daily amount.
          </Text>

          <Label>Monthly budget</Label>
          <Field
            value={monthlyAmount}
            onChangeText={setMonthlyAmount}
            keyboardType="decimal-pad"
            placeholder={`e.g. 50000 · ${monthLabel}`}
          />
          {preview ? (
            <Text style={[styles.splitHint, { color: colors.textMuted }]}>
              {preview.reserved > 0 ? `Reserved bills ${formatMoney(preview.reserved)} · ` : ''}
              Flexible {formatMoney(preview.flexible)}
              {' · '}
              Weekday {formatMoney(preview.weekday)}
              {' · '}
              Weekend {formatMoney(preview.weekend)}
              {' · '}
              Week {formatMoney(preview.weekly)}
            </Text>
          ) : null}

          {(hasDaily || hasWeekly) ? (
            <View style={[styles.activeCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '800', marginBottom: 8 }}>
                Split from monthly
              </Text>
              {hasDaily ? (
                <View style={styles.activeRow}>
                  <Text style={{ color: colors.textMuted, flex: 1, fontWeight: '600' }}>
                    Daily · weekday {weekdayCap != null ? formatMoney(weekdayCap) : 'on'}
                    {weekendCap != null ? ` · weekend ${formatMoney(weekendCap)}` : ''}
                  </Text>
                  <Pressable onPress={() => void removeSplit('daily')} hitSlop={8}>
                    <Text style={{ color: colors.danger, fontWeight: '800', fontSize: 12 }}>Remove</Text>
                  </Pressable>
                </View>
              ) : null}
              {hasWeekly ? (
                <View style={styles.activeRow}>
                  <Text style={{ color: colors.textMuted, flex: 1, fontWeight: '600' }}>
                    Weekly ({weekLabel}) · {weeklyCap != null ? formatMoney(weeklyCap) : 'on'}
                  </Text>
                  <Pressable onPress={() => void removeSplit('weekly')} hitSlop={8}>
                    <Text style={{ color: colors.danger, fontWeight: '800', fontSize: 12 }}>Remove</Text>
                  </Pressable>
                </View>
              ) : null}
              <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 6 }}>
                Saving the monthly budget updates these automatically.
              </Text>
            </View>
          ) : null}

          <Label>Category budgets (optional, this month)</Label>
          <Text style={[styles.splitHint, { color: colors.textMuted, marginTop: -6 }]}>
            These are also split into daily/weekly if you add those caps.
          </Text>
          {expenseCategories.map((cat) => {
            const raw = categoryAmounts[cat] ?? '';
            const amt = Number(raw);
            const showSplit = raw.trim() && !Number.isNaN(amt) && amt > 0;
            return (
              <View key={cat} style={styles.catBlock}>
                <View style={styles.catRow}>
                  <Text style={[styles.catName, { color: colors.text }]}>{cat}</Text>
                  <Field
                    value={raw}
                    onChangeText={(text) =>
                      setCategoryAmounts((prev) => ({ ...prev, [cat]: text }))
                    }
                    keyboardType="decimal-pad"
                    placeholder="—"
                    style={styles.catField}
                  />
                </View>
                {isFixedBudgetCategory(cat) && showSplit ? (
                  <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '600', marginBottom: 8, marginLeft: 110 }}>
                    Reserved — not split into daily/weekly
                  </Text>
                ) : showSplit ? (
                  <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '600', marginBottom: 8, marginLeft: 110 }}>
                    {formatMoney(splitMonthlyAmount(amt, 'daily'))}/day ·{' '}
                    {formatMoney(splitMonthlyAmount(amt, 'weekly'))}/week
                  </Text>
                ) : null}
              </View>
            );
          })}

          <ErrorText message={error} />
          {success ? (
            <Text style={[styles.success, { color: colors.success }]}>{success}</Text>
          ) : null}
          <PrimaryButton label="Save monthly budget" onPress={onSave} loading={saving} gradient />
      </KeyboardScreen>

      <Modal visible={splitOpen} transparent animationType="fade" onRequestClose={() => setSplitOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setSplitOpen(false)}>
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Add daily or weekly?</Text>
            <Text style={{ color: colors.textMuted, lineHeight: 20, marginTop: 8, fontWeight: '500' }}>
              Bills and subscriptions stay in the monthly plan. We’ll split the leftover across{' '}
              {days} days, with a larger cap on weekends. Weeks follow {weekLabel}.
              {preview
                ? ` Weekday ${formatMoney(preview.weekday)} · weekend ${formatMoney(preview.weekend)}.`
                : ''}
            </Text>
            <View style={styles.modalActions}>
              <PrimaryButton
                label="Daily"
                onPress={() => void applySplit(['daily'])}
                loading={saving}
                gradient
              />
              <PrimaryButton
                label="Weekly"
                onPress={() => void applySplit(['weekly'])}
                loading={saving}
                variant="ghost"
              />
              <PrimaryButton
                label="Both"
                onPress={() => void applySplit(['daily', 'weekly'])}
                loading={saving}
                variant="ghost"
              />
              <Pressable onPress={() => setSplitOpen(false)} style={styles.skipBtn}>
                <Text style={{ color: colors.textMuted, fontWeight: '700' }}>Not now</Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 40 },
  hint: { fontSize: 14, lineHeight: 20, marginBottom: 16 },
  splitHint: { fontSize: 12, lineHeight: 18, marginBottom: 14, fontWeight: '600' },
  activeCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
  },
  activeRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  catBlock: { marginBottom: 2 },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 4,
  },
  catName: { width: 110, fontWeight: '600', fontSize: 14 },
  catField: { flex: 1, marginBottom: 8 },
  success: { marginBottom: 12, fontWeight: '600' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,17,23,0.45)',
    justifyContent: 'center',
    padding: 22,
  },
  modalCard: {
    borderRadius: 22,
    padding: 20,
  },
  modalTitle: { fontSize: 20, fontWeight: '800' },
  modalActions: { marginTop: 18, gap: 8 },
  skipBtn: { alignItems: 'center', paddingVertical: 10 },
});
