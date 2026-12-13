import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { GuestLocked } from '@/components/GuestLocked';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ScreenHero } from '@/components/ScreenHero';
import { Card, ErrorText, Field, Label, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { KEYWORD_CATEGORY_ORDER } from '@/constants/notificationKeywords';
import { useAuth } from '@/lib/auth';
import {
  addCustomCategory,
  type CategoryScope,
  type CustomCategory,
} from '@/lib/customCategories';
import { useFocusedStatusBar } from '@/lib/statusBar';
import {
  getEffectiveAtmKeywords,
  getEffectiveCategoryKeywords,
  getEffectiveTransferKeywords,
} from '@/lib/transactionCapture/prefs';
import { useCustomCategories } from '@/lib/useCategories';
import { showMessage } from '@/lib/uiFeedback';

const SCOPES: { key: CategoryScope; label: string }[] = [
  { key: 'both', label: 'Both' },
  { key: 'expense', label: 'Expense' },
  { key: 'income', label: 'Income' },
];

type Row = {
  key: string;
  name: string;
  displayLabel: string;
  count: number;
  icon: 'exchange' | 'money' | 'tag';
  badge?: string;
  custom?: CustomCategory;
};

export default function CaptureKeywordsScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { custom, reload: reloadCustom } = useCustomCategories();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<CategoryScope>('both');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const load = useCallback(async () => {
    if (!user || isGuest) {
      setLoading(false);
      return;
    }
    try {
      const [map, transferWords, atmWords] = await Promise.all([
        getEffectiveCategoryKeywords(user.id),
        getEffectiveTransferKeywords(user.id),
        getEffectiveAtmKeywords(user.id),
      ]);
      const next: Record<string, number> = {
        Transfer: transferWords.length,
        ATM: atmWords.length,
      };
      for (const [cat, list] of Object.entries(map)) {
        next[cat] = list.length;
      }
      setCounts(next);
    } finally {
      setLoading(false);
    }
  }, [user, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load();
      reloadCustom();
    }, [load, reloadCustom])
  );

  if (isGuest) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHero
          title="Categories / Keywords"
          subtitle="Manage labels and words that map bank alerts"
          compact
          showBack
        />
        <GuestLocked
          title="Category keywords need an account"
          body="Create a Wallex account to customize bank alert categories and keywords."
        />
      </View>
    );
  }

  const rows: Row[] = [
    {
      key: 'special:Transfer',
      name: 'Transfer',
      displayLabel: 'Transfer (Send & Receive)',
      count: counts.Transfer ?? 0,
      icon: 'exchange',
      badge: 'Rail',
    },
    {
      key: 'special:ATM',
      name: 'ATM',
      displayLabel: 'Cash Withdrawal & ATM',
      count: counts.ATM ?? 0,
      icon: 'money',
      badge: 'Rail',
    },
    ...KEYWORD_CATEGORY_ORDER.map((cat) => ({
      key: `cat:${cat}`,
      name: cat,
      displayLabel: cat,
      count: counts[cat] ?? 0,
      icon: 'tag' as const,
    })),
    ...custom.map((c) => ({
      key: `custom:${c.id}`,
      name: c.name,
      displayLabel: c.name,
      count: counts[c.name] ?? 0,
      icon: 'tag' as const,
      badge: 'Custom',
      custom: c,
    })),
  ];

  async function onAddCategory() {
    if (savingRef.current) return;
    savingRef.current = true;
    setError(null);
    setSaving(true);
    try {
      await addCustomCategory({ name, scope });
      setName('');
      setScope('both');
      setShowAdd(false);
      reloadCustom();
      await load();
      showMessage('Added', 'Category is ready — tap it to add keywords.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add category.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (loading) return <LoadingView />;

  return (
    <KeyboardScreen backgroundColor={colors.background}>
      <ScreenHero
        title="Categories / Keywords"
        subtitle="Manage labels and words that map bank alerts"
        compact
        showBack
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add category"
            onPress={() => {
              setShowAdd((v) => !v);
              setError(null);
            }}
            hitSlop={10}
            style={({ pressed }) => [styles.addBtn, { opacity: pressed ? 0.75 : 1 }]}>
            <FontAwesome name="plus" size={16} color="#fff" />
          </Pressable>
        }
      />

      <View style={styles.inner}>
        {showAdd ? (
          <Card style={styles.addCard}>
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
            <PrimaryButton
              label="Add category"
              onPress={() => void onAddCategory()}
              loading={saving}
              gradient
            />
          </Card>
        ) : null}

        <Card style={[styles.card, { paddingVertical: 4 }]}>
          {rows.map((row, index) => (
            <Pressable
              key={row.key}
              onPress={() =>
                router.push(
                  `/capture-keyword-detail?category=${encodeURIComponent(row.name)}` as Href
                )
              }
              style={[
                styles.row,
                index < rows.length - 1 && {
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: colors.border,
                },
              ]}>
              <View
                style={[
                  styles.icon,
                  {
                    backgroundColor: row.custom
                      ? `${row.custom.color}22`
                      : colors.primarySoft,
                  },
                ]}>
                <FontAwesome
                  name={row.icon}
                  size={14}
                  color={row.custom?.color ?? colors.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <View style={styles.titleRow}>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>
                    {row.displayLabel}
                  </Text>
                  {row.badge ? (
                    <Text style={[styles.badge, { color: colors.textMuted }]}>{row.badge}</Text>
                  ) : null}
                </View>
                <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 2 }}>
                  {row.count} keyword{row.count === 1 ? '' : 's'}
                </Text>
              </View>
              <Text style={{ color: colors.primary }}>›</Text>
            </Pressable>
          ))}
        </Card>
      </View>
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40, marginTop: -8 },
  addBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCard: { borderRadius: 18, marginBottom: 14 },
  card: { borderRadius: 18 },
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
    paddingVertical: 14,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { fontSize: 11, fontWeight: '700' },
  icon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
