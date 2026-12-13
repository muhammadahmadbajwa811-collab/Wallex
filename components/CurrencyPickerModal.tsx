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

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { CURRENCIES, getCurrencyInfo, type CurrencyCode } from '@/lib/currency';

type Props = {
  visible: boolean;
  selected: CurrencyCode;
  onClose: () => void;
  onSelect: (code: CurrencyCode) => void;
};

export function CurrencyPickerModal({ visible, selected, onClose, onSelect }: Props) {
  const colors = Colors[useColorScheme()];
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (visible) setQuery('');
  }, [visible]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CURRENCIES;
    return CURRENCIES.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.label.toLowerCase().includes(q) ||
        c.symbol.toLowerCase().includes(q)
    );
  }, [query]);

  function handleClose() {
    setQuery('');
    onClose();
  }

  function handleSelect(code: CurrencyCode) {
    setQuery('');
    onSelect(code);
  }

  const selectedInfo = getCurrencyInfo(selected);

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
          accessibilityLabel="Close currency picker"
        />
        <View style={[styles.sheet, { backgroundColor: colors.card }]}>
          <Text style={[styles.title, { color: colors.text }]}>Currency</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            Selected: {selected}
            {selectedInfo ? ` · ${selectedInfo.label}` : ''}
          </Text>

          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search currencies…"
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

          <FlatList
            data={filtered}
            keyExtractor={(item) => item.code}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="none"
            style={styles.list}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text style={[styles.empty, { color: colors.textMuted }]}>No currencies found</Text>
            }
            renderItem={({ item }) => {
              const isSelected = item.code === selected;
              return (
                <Pressable
                  onPress={() => handleSelect(item.code)}
                  style={[
                    styles.row,
                    {
                      backgroundColor: isSelected ? colors.primarySoft : 'transparent',
                      borderBottomColor: colors.border,
                    },
                  ]}>
                  <View style={styles.rowMain}>
                    <Text style={[styles.code, { color: colors.text }]}>{item.code}</Text>
                    <Text style={[styles.label, { color: colors.textMuted }]} numberOfLines={1}>
                      {item.label}
                    </Text>
                  </View>
                  <Text style={[styles.symbol, { color: isSelected ? colors.primary : colors.text }]}>
                    {item.symbol}
                  </Text>
                </Pressable>
              );
            }}
          />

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
  list: {
    maxHeight: 380,
  },
  listContent: {
    paddingBottom: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
    borderRadius: 10,
  },
  rowMain: {
    flex: 1,
    marginRight: 12,
  },
  code: {
    fontSize: 15,
    fontWeight: '800',
  },
  label: {
    marginTop: 2,
    fontSize: 13,
  },
  symbol: {
    fontSize: 16,
    fontWeight: '700',
  },
  empty: {
    textAlign: 'center',
    paddingVertical: 28,
    fontSize: 14,
  },
  closeBtn: {
    alignItems: 'center',
    paddingVertical: 10,
  },
});
