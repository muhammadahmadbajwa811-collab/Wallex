import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { getCategoryColor } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { useCategoryOptions, useCustomCategoryColors } from '@/lib/useCategories';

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

  return (
    <View style={styles.wrap}>
      {options.map((category) => {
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
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
