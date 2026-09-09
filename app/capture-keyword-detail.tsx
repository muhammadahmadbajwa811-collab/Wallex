import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ScreenHero } from '@/components/ScreenHero';
import { Card, Field, Label, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { KEYWORD_CATEGORY_ORDER } from '@/constants/notificationKeywords';
import { removeCustomCategory } from '@/lib/customCategories';
import {
  addCategoryKeyword,
  getEffectiveCategoryKeywords,
  removeCategoryKeyword,
} from '@/lib/transactionCapture/prefs';
import { useCustomCategories } from '@/lib/useCategories';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function asCategoryName(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? 'Other').trim() || 'Other';
}

export default function CaptureKeywordDetailScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const params = useLocalSearchParams<{ category?: string | string[] }>();
  const category = asCategoryName(params.category);
  const { custom, reload } = useCustomCategories();
  const customRow = useMemo(
    () => custom.find((c) => c.name.toLowerCase() === category.toLowerCase()),
    [custom, category]
  );
  const isBuiltIn = (KEYWORD_CATEGORY_ORDER as string[]).includes(category);

  const [words, setWords] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    const map = await getEffectiveCategoryKeywords();
    setWords(map[category] ?? []);
  }, [category]);

  useFocusEffect(
    useCallback(() => {
      void load();
      reload();
    }, [load, reload])
  );

  async function onAdd() {
    const word = draft.trim();
    if (!word) return;
    setSaving(true);
    try {
      setWords(await addCategoryKeyword(category, word));
      setDraft('');
      showMessage('Added', `“${word}” maps to ${category}.`);
    } finally {
      setSaving(false);
    }
  }

  async function onRemove(word: string) {
    setWords(await removeCategoryKeyword(category, word));
  }

  async function onDeleteCategory() {
    if (!customRow) return;
    const ok = await confirmAction(
      'Remove category?',
      `"${customRow.name}" will no longer appear in pickers. Existing transactions keep their category name.`
    );
    if (!ok) return;
    setRemoving(true);
    try {
      await removeCustomCategory(customRow.id);
      reload();
      showMessage('Removed', 'Category deleted.');
      router.back();
    } finally {
      setRemoving(false);
    }
  }

  return (
    <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
      <ScreenHero
        title={category}
        subtitle={
          customRow
            ? 'Add or tap a keyword to remove · custom category'
            : 'Add keywords or tap one to remove'
        }
        compact
        showBack
      />

      <Card style={styles.card}>
        <Label>Add keyword</Label>
        <Field
          value={draft}
          onChangeText={setDraft}
          placeholder="e.g. restaurant, fuel"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <PrimaryButton label="Add" onPress={() => void onAdd()} loading={saving} gradient />

        <View style={[styles.wrap, { marginTop: 16 }]}>
          {words.length === 0 ? (
            <Text style={{ color: colors.textMuted, lineHeight: 20 }}>
              No keywords for this category yet.
            </Text>
          ) : (
            words.map((word) => (
              <Pressable
                key={word}
                onPress={() => void onRemove(word)}
                style={[
                  styles.chip,
                  { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                ]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>{word}</Text>
              </Pressable>
            ))
          )}
        </View>
      </Card>

      {!isBuiltIn && customRow ? (
        <Card style={styles.card}>
          <Text style={{ color: colors.textMuted, lineHeight: 20, marginBottom: 12 }}>
            Removing this category does not change past transactions.
          </Text>
          <PrimaryButton
            label="Delete category"
            onPress={() => void onDeleteCategory()}
            loading={removing}
            variant="danger"
          />
        </Card>
      ) : null}
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40 },
  card: { marginHorizontal: 16, marginTop: 8, borderRadius: 18 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
