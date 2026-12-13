import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { GuestLocked } from '@/components/GuestLocked';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ScreenHero } from '@/components/ScreenHero';
import { Card, Field, Label, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { KEYWORD_CATEGORY_ORDER } from '@/constants/notificationKeywords';
import { useAuth } from '@/lib/auth';
import { removeCustomCategory } from '@/lib/customCategories';
import { useFocusedStatusBar } from '@/lib/statusBar';
import {
  addCategoryKeyword,
  getEffectiveAtmKeywords,
  getEffectiveCategoryKeywords,
  getEffectiveTransferKeywords,
  removeCategoryKeyword,
  resetCategoryKeywordsToDefault,
} from '@/lib/transactionCapture/prefs';
import { useCustomCategories } from '@/lib/useCategories';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function asCategoryName(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? 'Other').trim() || 'Other';
}

export default function CaptureKeywordDetailScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const params = useLocalSearchParams<{ category?: string | string[] }>();
  const category = asCategoryName(params.category);
  const { custom, reload } = useCustomCategories();
  const customRow = useMemo(
    () => custom.find((c) => c.name.toLowerCase() === category.toLowerCase()),
    [custom, category]
  );
  const isSpecial = category === 'Transfer' || category === 'ATM';
  const isBuiltIn = isSpecial || (KEYWORD_CATEGORY_ORDER as string[]).includes(category);

  const [words, setWords] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    if (!user || isGuest) return;
    if (category === 'Transfer') {
      setWords(await getEffectiveTransferKeywords(user.id));
      return;
    }
    if (category === 'ATM') {
      setWords(await getEffectiveAtmKeywords(user.id));
      return;
    }
    const map = await getEffectiveCategoryKeywords(user.id);
    setWords(map[category] ?? []);
  }, [category, user, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load();
      reload();
    }, [load, reload])
  );

  const visibleWords = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return words;
    return words.filter((w) => w.toLowerCase().includes(q));
  }, [words, filter]);

  const displayTitle =
    category === 'Transfer'
      ? 'Transfer (Send & Receive)'
      : category === 'ATM'
        ? 'Cash Withdrawal & ATM'
        : category;

  if (isGuest) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHero title={displayTitle} subtitle="Category keywords" compact showBack />
        <GuestLocked
          title="Category keywords need an account"
          body="Create a Wallex account to customize bank alert keywords."
        />
      </View>
    );
  }

  async function onAdd() {
    if (!user || busyRef.current) return;
    const word = draft.trim();
    if (!word) return;
    busyRef.current = true;
    setSaving(true);
    try {
      setWords(await addCategoryKeyword(category, word, user.id));
      setDraft('');
      showMessage('Added', `“${word}” maps to ${category}.`);
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }

  async function onRemove(word: string) {
    if (!user || busyRef.current) return;
    busyRef.current = true;
    try {
      setWords(await removeCategoryKeyword(category, word, user.id));
    } finally {
      busyRef.current = false;
    }
  }

  async function onResetDefaults() {
    if (!user || busyRef.current) return;
    const ok = await confirmAction(
      'Reset keywords?',
      `Restore the built-in default keywords for ${category}?`,
      { confirmLabel: 'Reset' }
    );
    if (!ok) return;
    busyRef.current = true;
    try {
      setWords(await resetCategoryKeywordsToDefault(category, user.id));
      showMessage('Reset', `Default keywords restored for ${category}.`);
    } finally {
      busyRef.current = false;
    }
  }

  async function onDeleteCategory() {
    if (!customRow || busyRef.current) return;
    const ok = await confirmAction(
      'Delete category?',
      `"${customRow.name}" will no longer appear in pickers. Existing transactions keep their category name.`,
      { confirmLabel: 'Delete', destructive: true }
    );
    if (!ok) return;
    busyRef.current = true;
    setRemoving(true);
    try {
      await removeCustomCategory(customRow.id);
      reload();
      showMessage('Removed', 'Category deleted.');
      router.back();
    } finally {
      busyRef.current = false;
      setRemoving(false);
    }
  }

  return (
    <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
      <ScreenHero
        title={displayTitle}
        subtitle={
          customRow
            ? 'Add or tap a keyword to remove · custom category'
            : `${words.length} keywords · whole-word matched`
        }
        compact
        showBack
      />

      <Card style={styles.card}>
        <Label>Add keyword</Label>
        <Field
          value={draft}
          onChangeText={setDraft}
          placeholder="e.g. foodpanda, lesco, shell"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <PrimaryButton label="Add" onPress={() => void onAdd()} loading={saving} gradient />

        {words.length > 10 ? (
          <View style={{ marginTop: 14 }}>
            <Field
              value={filter}
              onChangeText={setFilter}
              placeholder="Filter keywords…"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
        ) : null}

        <View style={[styles.wrap, { marginTop: 14 }]}>
          {visibleWords.length === 0 ? (
            <Text style={{ color: colors.textMuted, lineHeight: 20 }}>
              {words.length === 0
                ? 'No keywords for this category yet.'
                : 'No keywords match your filter.'}
            </Text>
          ) : (
            visibleWords.map((word) => (
              <Pressable
                key={word}
                onPress={() => void onRemove(word)}
                style={[
                  styles.chip,
                  { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                ]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>
                  {word} ×
                </Text>
              </Pressable>
            ))
          )}
        </View>
      </Card>

      {isBuiltIn ? (
        <View style={{ marginHorizontal: 16, marginTop: 12 }}>
          <PrimaryButton
            label="Reset to defaults"
            onPress={() => void onResetDefaults()}
            variant="ghost"
          />
        </View>
      ) : null}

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
  container: { flex: 1 },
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
