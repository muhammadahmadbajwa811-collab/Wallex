import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { ErrorText, Field, Label, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import { DEFAULT_CATEGORIES } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import {
  addCustomCategory,
  removeCustomCategory,
  type CategoryScope,
} from '@/lib/customCategories';
import { useCustomCategories } from '@/lib/useCategories';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

const SCOPES: { key: CategoryScope; label: string }[] = [
  { key: 'both', label: 'Both' },
  { key: 'expense', label: 'Expense' },
  { key: 'income', label: 'Income' },
];

export default function CategoriesScreen() {
  const colors = Colors[useColorScheme()];
  const { custom, reload } = useCustomCategories();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<CategoryScope>('both');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const builtIn = useMemo(() => DEFAULT_CATEGORIES.map((c) => c.name), []);

  async function onAdd() {
    setError(null);
    setSaving(true);
    try {
      if (builtIn.some((c) => c.toLowerCase() === name.trim().toLowerCase())) {
        throw new Error('That built-in category already exists.');
      }
      await addCustomCategory({ name, scope });
      setName('');
      setScope('both');
      reload();
      showMessage('Added', 'Category is ready to use on new transactions.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add category.');
    } finally {
      setSaving(false);
    }
  }

  async function onDelete(id: string, label: string) {
    const ok = await confirmAction(
      'Remove category?',
      `"${label}" will no longer appear in pickers. Existing transactions keep their category name.`
    );
    if (!ok) return;
    try {
      await removeCustomCategory(id);
      reload();
    } catch {
      Alert.alert('Could not remove', 'Try again in a moment.');
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Categories' }} />
      <ScrollView
        style={[styles.container, { backgroundColor: colors.background }]}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
        <ScreenHero title="Categories" subtitle="Add your own labels like Rent or Fuel" compact showBack />

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Label>New category</Label>
          <Field
            value={name}
            onChangeText={setName}
            placeholder="e.g. Rent, Fuel, Tuition"
            autoCapitalize="words"
          />

          <Label>Use for</Label>
          <View style={styles.scopeRow}>
            {SCOPES.map((s) => {
              const active = scope === s.key;
              return (
                <Pressable
                  key={s.key}
                  onPress={() => setScope(s.key)}
                  style={[
                    styles.scopeChip,
                    {
                      backgroundColor: active ? colors.primary : colors.background,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '700' }}>
                    {s.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ErrorText message={error} />
          <PrimaryButton label="Add category" onPress={onAdd} loading={saving} gradient />
        </View>

        <Text style={[styles.section, { color: colors.text }]}>Your categories</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {custom.length === 0 ? (
            <Text style={{ color: colors.textMuted, lineHeight: 20 }}>
              No custom categories yet. Add one above — it will show in expense/income pickers.
            </Text>
          ) : (
            custom.map((item, index) => (
              <View
                key={item.id}
                style={[
                  styles.row,
                  index < custom.length - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.border,
                  },
                ]}>
                <View style={[styles.dot, { backgroundColor: item.color }]} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>{item.name}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                    {item.scope === 'both'
                      ? 'Expense & income'
                      : item.scope === 'expense'
                        ? 'Expense only'
                        : 'Income only'}
                  </Text>
                </View>
                <Pressable onPress={() => onDelete(item.id, item.name)} hitSlop={8}>
                  <Text style={{ color: colors.danger, fontWeight: '700' }}>Remove</Text>
                </Pressable>
              </View>
            ))
          )}
        </View>

        <Text style={[styles.section, { color: colors.text }]}>Built-in</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={{ color: colors.textMuted, marginBottom: 10, lineHeight: 20 }}>
            These come with the app and can’t be deleted.
          </Text>
          <View style={styles.builtInWrap}>
            {DEFAULT_CATEGORIES.map((c) => (
              <View
                key={c.name}
                style={[
                  styles.builtInChip,
                  { backgroundColor: c.color + '22', borderColor: c.color },
                ]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>{c.name}</Text>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 40 },
  card: {
    marginHorizontal: 16,
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
  },
  section: {
    marginTop: 22,
    marginHorizontal: 20,
    fontSize: 16,
    fontWeight: '800',
  },
  scopeRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  scopeChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  dot: { width: 12, height: 12, borderRadius: 6 },
  builtInWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  builtInChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
