import { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { useColorScheme } from '@/components/useColorScheme';
import { ACCOUNT_PRESETS, type AccountKind } from '@/constants/Banks';
import Colors from '@/constants/Colors';

const PRESET_BANKS = ACCOUNT_PRESETS.filter((p) => p.name !== 'Other / Custom');

type ListItem =
  | { key: string; kind: 'preset'; name: string; accountKind: AccountKind }
  | { key: string; kind: 'clear' };

type Props = {
  visible: boolean;
  title?: string;
  selected: string | null;
  onClose: () => void;
  onSelect: (bankName: string | null) => void;
};

function isKnownPreset(name: string | null) {
  if (!name) return false;
  return PRESET_BANKS.some((p) => p.name === name);
}

export function BankPickerModal({
  visible,
  title = 'Select bank / wallet',
  selected,
  onClose,
  onSelect,
}: Props) {
  const colors = Colors[useColorScheme()];
  const [query, setQuery] = useState('');
  const [otherMode, setOtherMode] = useState(false);
  const [customName, setCustomName] = useState('');

  useEffect(() => {
    if (!visible) return;
    setQuery('');
    if (selected && !isKnownPreset(selected)) {
      setOtherMode(true);
      setCustomName(selected);
    } else {
      setOtherMode(false);
      setCustomName('');
    }
  }, [visible, selected]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const presets = !q
      ? PRESET_BANKS
      : PRESET_BANKS.filter((p) => p.name.toLowerCase().includes(q));

    const rows: ListItem[] = presets.map((p) => ({
      key: p.name,
      kind: 'preset' as const,
      name: p.name,
      accountKind: p.kind,
    }));

    if (selected) {
      rows.unshift({ key: '__clear__', kind: 'clear' });
    }
    return rows;
  }, [query, selected]);

  const otherActive = Boolean(selected && !isKnownPreset(selected));

  function handleClose() {
    setQuery('');
    setOtherMode(false);
    setCustomName('');
    onClose();
  }

  function commitCustom() {
    const name = customName.trim();
    if (!name) return;
    onSelect(name);
    handleClose();
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
      statusBarTranslucent
      navigationBarTranslucent>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel="Close bank picker"
        />
        <View style={[styles.sheet, { backgroundColor: colors.card }]}>
          <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            {selected ? `Selected: ${selected}` : 'Optional — tap to choose'}
          </Text>

          {!otherMode ? (
            <>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search banks or wallets…"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.search,
                  {
                    color: colors.text,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
              />

              <Pressable
                onPress={() => {
                  setOtherMode(true);
                  setCustomName(otherActive ? selected ?? '' : '');
                }}
                style={[
                  styles.otherPinned,
                  {
                    backgroundColor: otherActive ? colors.primarySoft : colors.background,
                    borderColor: otherActive ? colors.primary : colors.border,
                  },
                ]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: otherActive ? colors.primaryDark : colors.text }]}>
                    Other
                  </Text>
                  <Text style={[styles.rowSub, { color: colors.textMuted }]}>
                    {otherActive ? selected : 'Type a custom bank or wallet name'}
                  </Text>
                </View>
                <Text style={{ color: colors.primary, fontWeight: '800' }}>
                  {otherActive ? 'Edit' : 'Add'}
                </Text>
              </Pressable>

              <FlatList
                data={filtered}
                keyExtractor={(item) => item.key}
                keyboardShouldPersistTaps="always"
                keyboardDismissMode="none"
                style={styles.list}
                contentContainerStyle={styles.listContent}
                ListEmptyComponent={
                  <Text style={[styles.empty, { color: colors.textMuted }]}>No banks found</Text>
                }
                renderItem={({ item }) => {
                  if (item.kind === 'clear') {
                    return (
                      <Pressable
                        onPress={() => {
                          onSelect(null);
                          handleClose();
                        }}
                        style={[styles.row, { borderBottomColor: colors.border }]}>
                        <Text style={[styles.rowTitle, { color: colors.danger }]}>Clear selection</Text>
                      </Pressable>
                    );
                  }

                  if (item.kind !== 'preset') return null;

                  const isSelected = selected === item.name;
                  return (
                    <Pressable
                      onPress={() => {
                        onSelect(item.name);
                        handleClose();
                      }}
                      style={[
                        styles.row,
                        {
                          backgroundColor: isSelected ? colors.primarySoft : 'transparent',
                          borderBottomColor: colors.border,
                        },
                      ]}>
                      <AccountIcon name={item.name} kind={item.accountKind} size={32} />
                      <View style={[styles.rowMain, { marginLeft: 10 }]}>
                        <Text style={[styles.rowTitle, { color: colors.text }]}>{item.name}</Text>
                        <Text style={[styles.rowSub, { color: colors.textMuted }]}>
                          {item.accountKind === 'wallet'
                            ? 'Mobile wallet'
                            : item.accountKind === 'cash'
                              ? 'Cash'
                              : 'Bank'}
                        </Text>
                      </View>
                      {isSelected ? (
                        <Text style={{ color: colors.primary, fontWeight: '800' }}>✓</Text>
                      ) : null}
                    </Pressable>
                  );
                }}
              />
            </>
          ) : (
            <View style={styles.otherWrap}>
              <Text style={[styles.rowSub, { color: colors.textMuted, marginBottom: 8 }]}>
                Type the bank or wallet name
              </Text>
              <TextInput
                value={customName}
                onChangeText={setCustomName}
                placeholder="e.g. Meezan Islamic, UBL Omni"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="words"
                autoFocus
                style={[
                  styles.search,
                  {
                    color: colors.text,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
                onSubmitEditing={commitCustom}
              />
              <Pressable
                onPress={commitCustom}
                disabled={!customName.trim()}
                style={[
                  styles.primaryBtn,
                  {
                    backgroundColor: customName.trim() ? colors.primary : colors.border,
                  },
                ]}>
                <Text style={styles.primaryBtnText}>Use this bank</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setOtherMode(false);
                  setCustomName('');
                }}
                style={styles.backBtn}>
                <Text style={{ color: colors.primary, fontWeight: '700' }}>Back to list</Text>
              </Pressable>
            </View>
          )}

          <Pressable onPress={handleClose} style={styles.closeBtn}>
            <Text style={{ color: colors.textMuted, fontWeight: '700' }}>Close</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  sheet: {
    borderRadius: 20,
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 12,
    maxHeight: '80%',
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
    elevation: 14,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
  },
  subtitle: {
    marginTop: 4,
    marginBottom: 12,
    fontSize: 13,
  },
  search: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    marginBottom: 8,
  },
  otherPinned: {
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  list: {
    maxHeight: 340,
  },
  listContent: {
    paddingBottom: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
    borderRadius: 10,
  },
  rowMain: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  rowSub: {
    marginTop: 2,
    fontSize: 12,
  },
  empty: {
    textAlign: 'center',
    paddingVertical: 28,
    fontSize: 14,
  },
  otherWrap: {
    paddingBottom: 8,
  },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 15,
  },
  backBtn: {
    alignItems: 'center',
    paddingVertical: 14,
  },
  closeBtn: {
    alignItems: 'center',
    paddingVertical: 10,
  },
});
