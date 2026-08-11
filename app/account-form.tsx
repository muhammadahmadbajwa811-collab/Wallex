import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  ErrorText,
  Field,
  Label,
  PrimaryButton,
} from '@/components/ui';
import { ACCOUNT_PRESETS, type AccountKind } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { createAccount } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { friendlyDbError } from '@/lib/profiles';

export default function AccountFormScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user } = useAuth();
  const [selectedPreset, setSelectedPreset] = useState<string>('Cash');
  const [customName, setCustomName] = useState('');
  const [kind, setKind] = useState<AccountKind>('cash');
  const [balance, setBalance] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function onPresetSelect(name: string, presetKind: AccountKind) {
    setSelectedPreset(name);
    setKind(presetKind);
    if (name !== 'Other / Custom') {
      setCustomName('');
    }
  }

  async function onSave() {
    setError(null);
    const isCustom = selectedPreset === 'Other / Custom';
    const name = isCustom ? customName.trim() : selectedPreset;
    if (!name) {
      setError('Enter an account name.');
      return;
    }
    const bal = balance.trim() ? Number(balance) : 0;
    if (Number.isNaN(bal)) {
      setError('Enter a valid starting balance.');
      return;
    }
    if (!user) {
      setError('You must be logged in.');
      return;
    }

    setSaving(true);
    try {
      await createAccount({
        userId: user.id,
        name,
        kind: isCustom ? kind : ACCOUNT_PRESETS.find((p) => p.name === selectedPreset)?.kind ?? kind,
        balance: bal,
      });
      router.back();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  const kinds: AccountKind[] = ['cash', 'wallet', 'bank', 'custom'];

  return (
    <>
      <Stack.Screen options={{ title: 'Add account' }} />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Label>Choose preset</Label>
          <View style={styles.presetGrid}>
            {ACCOUNT_PRESETS.map((preset) => {
              const selected = selectedPreset === preset.name;
              return (
                <Pressable
                  key={preset.name}
                  onPress={() => onPresetSelect(preset.name, preset.kind)}
                  style={[
                    styles.presetChip,
                    {
                      backgroundColor: selected ? colors.primary : colors.card,
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text
                    style={{ color: selected ? '#fff' : colors.text, fontWeight: '600', fontSize: 13 }}
                    numberOfLines={1}>
                    {preset.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {selectedPreset === 'Other / Custom' ? (
            <>
              <Label>Custom name</Label>
              <Field value={customName} onChangeText={setCustomName} placeholder="Account name" />
              <Label>Kind</Label>
              <View style={styles.kindRow}>
                {kinds.map((k) => {
                  const selected = kind === k;
                  return (
                    <Pressable
                      key={k}
                      onPress={() => setKind(k)}
                      style={[
                        styles.kindChip,
                        {
                          backgroundColor: selected ? colors.primary : colors.card,
                          borderColor: selected ? colors.primary : colors.border,
                        },
                      ]}>
                      <Text style={{ color: selected ? '#fff' : colors.text, fontWeight: '600' }}>
                        {k}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          <Label>Starting balance</Label>
          <Field
            value={balance}
            onChangeText={setBalance}
            keyboardType="decimal-pad"
            placeholder="0"
          />

          <ErrorText message={error} />
          <PrimaryButton label="Create account" onPress={onSave} loading={saving} gradient />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  presetChip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minWidth: '30%',
    flexGrow: 1,
  },
  kindRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  kindChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
});
