import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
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
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import { AccountIcon } from '@/components/AccountIcon';
import { ACCOUNT_PRESETS, type AccountKind } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { createAccount, getAccount, updateAccount } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { friendlyDbError } from '@/lib/profiles';
import { paramString, safeGoBack } from '@/lib/uiFeedback';

export default function AccountFormScreen() {
  const colors = Colors[useColorScheme()];
  const { user } = useAuth();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const editId = paramString(params.id);
  const isEdit = Boolean(editId);

  const [selectedPreset, setSelectedPreset] = useState<string>('Cash Wallet');
  const [customName, setCustomName] = useState('');
  const [kind, setKind] = useState<AccountKind>('cash');
  const [balance, setBalance] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editId) return;
    let active = true;
    getAccount(editId)
      .then((account) => {
        if (!active) return;
        if (!account) {
          setError('Account not found.');
          return;
        }
        const preset = ACCOUNT_PRESETS.find(
          (p) => p.name.toLowerCase() === account.name.toLowerCase()
        );
        if (preset && preset.name !== 'Other / Custom') {
          setSelectedPreset(preset.name);
          setKind(preset.kind);
          setCustomName('');
        } else {
          setSelectedPreset('Other / Custom');
          setCustomName(account.name);
          setKind(account.kind);
        }
        setBalance(String(account.balance));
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

  function onPresetSelect(name: string, presetKind: AccountKind) {
    if (isEdit) return; // Keep brand fixed while editing; rename via custom
    setSelectedPreset(name);
    setKind(presetKind);
    if (name !== 'Other / Custom') setCustomName('');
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
      setError('Enter a valid balance.');
      return;
    }
    if (!user) {
      setError('You must be logged in.');
      return;
    }

    setSaving(true);
    try {
      const resolvedKind = isCustom
        ? kind
        : ACCOUNT_PRESETS.find((p) => p.name === selectedPreset)?.kind ?? kind;

      if (isEdit && editId) {
        await updateAccount({
          id: editId,
          name,
          kind: resolvedKind,
          balance: bal,
        });
      } else {
        await createAccount({
          userId: user.id,
          name,
          kind: resolvedKind,
          balance: bal,
        });
      }
      safeGoBack();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  const kinds: AccountKind[] = ['cash', 'wallet', 'bank', 'custom'];

  if (loading) return <LoadingView />;

  return (
    <>
      <Stack.Screen options={{ title: isEdit ? 'Edit account' : 'Add account' }} />
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {!isEdit ? (
            <>
              <Label>Choose bank or wallet</Label>
              <View style={styles.presetGrid}>
                {ACCOUNT_PRESETS.map((preset) => {
                  const selected = selectedPreset === preset.name;
                  const isCustom = preset.name === 'Other / Custom';
                  return (
                    <Pressable
                      key={preset.name}
                      onPress={() => onPresetSelect(preset.name, preset.kind)}
                      style={[
                        styles.presetChip,
                        {
                          backgroundColor: selected ? colors.primarySoft : colors.card,
                          borderColor: selected ? colors.primary : colors.border,
                        },
                      ]}>
                      {isCustom ? (
                        <View
                          style={[
                            styles.customIcon,
                            { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                          ]}>
                          <Text style={{ color: colors.textMuted, fontWeight: '800' }}>+</Text>
                        </View>
                      ) : (
                        <AccountIcon name={preset.name} kind={preset.kind} size={36} />
                      )}
                      <Text
                        style={{
                          color: selected ? colors.primaryDark : colors.text,
                          fontWeight: '700',
                          fontSize: 12,
                          marginTop: 8,
                          textAlign: 'center',
                        }}
                        numberOfLines={2}>
                        {preset.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : (
            <View style={[styles.editHeader, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <AccountIcon
                name={selectedPreset === 'Other / Custom' ? customName || 'Account' : selectedPreset}
                kind={kind}
                size={52}
              />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontWeight: '800', fontSize: 17 }}>
                  {selectedPreset === 'Other / Custom' ? customName || 'Account' : selectedPreset}
                </Text>
                <Text style={{ color: colors.textMuted, marginTop: 4, fontSize: 13 }}>
                  Update name or balance. This corrects the balance only — it doesn’t add a transaction.
                </Text>
              </View>
            </View>
          )}

          {selectedPreset === 'Other / Custom' || isEdit ? (
            <>
              <Label>{isEdit ? 'Account name' : 'Custom name'}</Label>
              <Field
                value={
                  isEdit && selectedPreset !== 'Other / Custom'
                    ? selectedPreset
                    : customName
                }
                onChangeText={(t) => {
                  if (isEdit && selectedPreset !== 'Other / Custom') {
                    setSelectedPreset('Other / Custom');
                  }
                  setCustomName(t);
                }}
                placeholder="Account name"
              />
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

          <Label>{isEdit ? 'Current balance' : 'Starting balance'}</Label>
          <Field
            value={balance}
            onChangeText={setBalance}
            keyboardType="decimal-pad"
            placeholder="0"
          />

          <ErrorText message={error} />
          <PrimaryButton
            label={isEdit ? 'Save changes' : 'Create account'}
            onPress={onSave}
            loading={saving}
            gradient
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  editHeader: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 14,
    marginBottom: 16,
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  presetChip: {
    borderWidth: 1.5,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 12,
    width: '30%',
    flexGrow: 1,
    minWidth: 100,
    maxWidth: '48%',
    alignItems: 'center',
  },
  customIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kindRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  kindChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
});
