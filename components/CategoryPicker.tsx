import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';

import { useColorScheme } from '@/components/useColorScheme';
import { getCategoryColor } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { useCategoryOptions, useCustomCategoryColors } from '@/lib/useCategories';

/** Roughly two wrap lines of chips on a phone; extras go under “More”. */
const VISIBLE_COUNT = 14;

export function CategoryPicker({
  value,
  onChange,
  type = 'expense',
}: {
  value: string;
  onChange: (category: string) => void;
  type?: 'expense' | 'income' | 'all';
}) {
  const colors = Colors[useColorScheme()];
  const options = useCategoryOptions(type);
  const customColors = useCustomCategoryColors();
  const [moreOpen, setMoreOpen] = useState(false);

  const { primary, more } = useMemo(() => {
    const head = options.slice(0, VISIBLE_COUNT);
    const rest = options.slice(VISIBLE_COUNT);
    // Keep the selected category visible even if it lived in “More”.
    if (value && rest.includes(value)) {
      const promoted = [value, ...head.filter((c) => c !== value)].slice(0, VISIBLE_COUNT);
      const demoted = options.filter((c) => !promoted.includes(c));
      return { primary: promoted, more: demoted };
    }
    return { primary: head, more: rest };
  }, [options, value]);

  function renderChip(category: string) {
    const selected = value === category;
    const accent = customColors[category] ?? getCategoryColor(category);
    return (
      <Pressable
        key={category}
        onPress={() => onChange(category)}
        style={[
          styles.chip,
          {
            backgroundColor: selected ? accent : colors.card,
            borderColor: selected ? accent : colors.border,
          },
        ]}>
        <Text style={[styles.chipText, { color: selected ? '#fff' : colors.text }]}>
          {category}
        </Text>
      </Pressable>
    );
  }

  return (
    <View style={styles.wrap}>
      {primary.map(renderChip)}
      {more.length > 0 ? (
        <>
          <Pressable
            onPress={() => setMoreOpen((v) => !v)}
            style={[
              styles.moreChip,
              {
                backgroundColor: colors.background,
                borderColor: colors.border,
              },
            ]}>
            <Text style={[styles.chipText, { color: colors.text }]}>
              {moreOpen ? 'Less' : `More (${more.length})`}
            </Text>
            <FontAwesome
              name={moreOpen ? 'chevron-up' : 'chevron-down'}
              size={11}
              color={colors.textMuted}
            />
          </Pressable>
          {moreOpen ? more.map(renderChip) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  moreChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
