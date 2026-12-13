import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { GuestLocked } from '@/components/GuestLocked';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ScreenHero } from '@/components/ScreenHero';
import { Card, Field, Label, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import { useFocusedStatusBar } from '@/lib/statusBar';
import {
  addUserBlockedKeyword,
  getAlwaysBlockedKeywords,
  getUserBlockedKeywords,
  removeUserBlockedKeyword,
} from '@/lib/transactionCapture/prefs';
import { showMessage } from '@/lib/uiFeedback';

export default function BlockedKeywordsScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const { user, isGuest } = useAuth();
  const [userWords, setUserWords] = useState<string[]>([]);
  const [alwaysBlocked] = useState(() => getAlwaysBlockedKeywords());
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    if (!user || isGuest) return;
    setUserWords(await getUserBlockedKeywords(user.id));
  }, [user, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  async function onAdd() {
    if (!user || busyRef.current) return;
    const word = draft.trim();
    if (!word) return;
    busyRef.current = true;
    setSaving(true);
    try {
      setUserWords(await addUserBlockedKeyword(word, user.id));
      setDraft('');
      showMessage('Added', 'Alerts with this word will be ignored.');
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }

  async function onRemove(word: string) {
    if (!user || busyRef.current) return;
    busyRef.current = true;
    try {
      setUserWords(await removeUserBlockedKeyword(word, user.id));
    } finally {
      busyRef.current = false;
    }
  }

  if (isGuest) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHero
          title="Blocked keywords"
          subtitle="Skip alerts that are not real spending"
          compact
          showBack
        />
        <GuestLocked
          title="Blocked keywords need an account"
          body="Create a Wallex account to customize transaction capture filters."
        />
      </View>
    );
  }

  return (
    <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
      <ScreenHero
        title="Blocked keywords"
        subtitle="Skip alerts that are not real spending"
        compact
        showBack
      />

      <Text style={[styles.section, { color: colors.text }]}>Your keywords</Text>
      <Card style={styles.card}>
        <Label>Add keyword</Label>
        <Field
          value={draft}
          onChangeText={setDraft}
          placeholder="e.g. OTP, promo"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <PrimaryButton label="Add" onPress={() => void onAdd()} loading={saving} gradient />

        <View style={[styles.wrap, { marginTop: 14 }]}>
          {userWords.length === 0 ? (
            <Text style={{ color: colors.textMuted, lineHeight: 20 }}>
              No custom blocked words yet. Tap a chip below to remove one after you add it.
            </Text>
          ) : (
            userWords.map((word) => (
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

      <Text style={[styles.section, { color: colors.text }]}>Always blocked</Text>
      <Card style={styles.card}>
        <Text style={{ color: colors.textMuted, marginBottom: 10, lineHeight: 20 }}>
          Built-in filters for OTP, promo, and security messages. These cannot be removed.
        </Text>
        <View style={styles.wrap}>
          {alwaysBlocked.map((word) => (
            <View
              key={word}
              style={[
                styles.chip,
                { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
              ]}>
              <Text style={{ color: colors.textMuted, fontWeight: '600', fontSize: 12 }}>
                {word}
              </Text>
            </View>
          ))}
        </View>
      </Card>
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 40 },
  section: {
    marginTop: 18,
    marginHorizontal: 20,
    marginBottom: 8,
    fontSize: 16,
    fontWeight: '800',
  },
  card: { marginHorizontal: 16, marginTop: 4, borderRadius: 18 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
