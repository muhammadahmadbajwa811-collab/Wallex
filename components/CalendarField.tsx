import { format, parseISO } from 'date-fns';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Calendar } from 'react-native-calendars';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';

export function CalendarField({
  value,
  onChange,
  label = 'Date',
}: {
  value: string;
  onChange: (yyyyMmDd: string) => void;
  label?: string;
}) {
  const colors = Colors[useColorScheme()];
  const [open, setOpen] = useState(false);

  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <Pressable
        onPress={() => setOpen(true)}
        style={[styles.field, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>
          {format(parseISO(value), 'EEE, MMM d, yyyy')}
        </Text>
        <Text style={{ color: colors.primary, fontWeight: '700' }}>Calendar</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.card }]} onPress={() => undefined}>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>Pick a date</Text>
            <Calendar
              current={value}
              onDayPress={(day) => {
                onChange(day.dateString);
                setOpen(false);
              }}
              markedDates={{
                [value]: { selected: true, selectedColor: colors.primary },
              }}
              theme={{
                backgroundColor: colors.card,
                calendarBackground: colors.card,
                dayTextColor: colors.text,
                monthTextColor: colors.text,
                textDisabledColor: colors.textMuted,
                todayTextColor: colors.accent,
                arrowColor: colors.primary,
                selectedDayBackgroundColor: colors.primary,
                selectedDayTextColor: '#fff',
              }}
            />
            <Pressable onPress={() => setOpen(false)} style={{ padding: 12, alignItems: 'center' }}>
              <Text style={{ color: colors.textMuted, fontWeight: '600' }}>Close</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  field: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  sheet: {
    borderRadius: 20,
    padding: 12,
    overflow: 'hidden',
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginVertical: 8,
  },
});
