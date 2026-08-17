import { format, parseISO } from 'date-fns';
import { useEffect, useState, type ComponentType } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { PopupOverlay } from '@/components/PopupOverlay';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { toDateInputValue } from '@/lib/expenses';
import { useWeekStart } from '@/lib/weekStart';

type CalendarProps = {
  current?: string;
  onDayPress?: (day: { dateString: string }) => void;
  markedDates?: Record<string, { selected?: boolean; selectedColor?: string }>;
  theme?: Record<string, string | undefined>;
  maxDate?: string;
  minDate?: string;
  firstDay?: number;
  disableAllTouchEventsForDisabledDays?: boolean;
  enableSwipeMonths?: boolean;
};

export function CalendarField({
  value,
  onChange,
  onClear,
  label = 'Date',
  clearable = false,
  emptyLabel = 'No date',
  maxDate,
  minDate,
  compact = false,
}: {
  value: string | null;
  onChange: (yyyyMmDd: string) => void;
  onClear?: () => void;
  label?: string;
  clearable?: boolean;
  emptyLabel?: string;
  /** `yyyy-MM-dd` — later days are disabled. */
  maxDate?: string;
  minDate?: string;
  compact?: boolean;
}) {
  const colors = Colors[useColorScheme()];
  const { weekStartsOn } = useWeekStart();
  const [open, setOpen] = useState(false);
  const [Calendar, setCalendar] = useState<ComponentType<CalendarProps> | null>(null);
  const calendarValue = value || toDateInputValue(new Date());

  useEffect(() => {
    if (!open || Calendar) return;
    let alive = true;
    void import('react-native-calendars')
      .then((mod) => {
        if (alive) setCalendar(() => mod.Calendar as ComponentType<CalendarProps>);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, Calendar]);

  return (
    <View style={{ marginBottom: compact ? 0 : 14 }}>
      {compact ? null : <Text style={[styles.label, { color: colors.text }]}>{label}</Text>}
      <Pressable
        onPress={() => setOpen(true)}
        style={[
          styles.field,
          compact && styles.fieldCompact,
          { borderColor: colors.border, backgroundColor: colors.card },
        ]}>
        <Text
          style={{
            color: value ? colors.text : colors.textMuted,
            fontSize: compact ? 13 : 16,
            fontWeight: '600',
          }}>
          {compact
            ? value
              ? `${label} · ${format(parseISO(value), 'MMM d')}`
              : label
            : value
              ? format(parseISO(value), 'EEE, MMM d, yyyy')
              : emptyLabel}
        </Text>
        {compact ? null : (
          <Text style={{ color: colors.primary, fontWeight: '700' }}>Calendar</Text>
        )}
      </Pressable>

      <PopupOverlay
        visible={open}
        onClose={() => setOpen(false)}
        sheetStyle={{ backgroundColor: colors.card }}>
        <Text style={[styles.sheetTitle, { color: colors.text }]}>Pick a date</Text>
        {Calendar ? (
          <Calendar
            current={calendarValue}
            minDate={minDate}
            maxDate={maxDate}
            firstDay={weekStartsOn}
            enableSwipeMonths
            disableAllTouchEventsForDisabledDays
            onDayPress={(day) => {
              if (maxDate && day.dateString > maxDate) return;
              if (minDate && day.dateString < minDate) return;
              onChange(day.dateString);
              setOpen(false);
            }}
            markedDates={
              value ? { [value]: { selected: true, selectedColor: colors.primary } } : undefined
            }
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
        ) : (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.primary} />
          </View>
        )}
        <View style={styles.actions}>
          {clearable ? (
            <Pressable
              onPress={() => {
                onClear?.();
                setOpen(false);
              }}
              style={styles.actionBtn}>
              <Text style={{ color: colors.danger, fontWeight: '700' }}>Remove date</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => setOpen(false)} style={styles.actionBtn}>
            <Text style={{ color: colors.textMuted, fontWeight: '600' }}>Close</Text>
          </Pressable>
        </View>
      </PopupOverlay>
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
  fieldCompact: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginVertical: 8,
  },
  loading: {
    height: 280,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  actionBtn: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: 'center',
  },
});
