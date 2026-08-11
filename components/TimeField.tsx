import { format } from 'date-fns';
import { useMemo, useState } from 'react';
import {
  LayoutChangeEvent,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Circle, G, Line, Text as SvgText } from 'react-native-svg';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';

export function nowTimeValue(): string {
  return format(new Date(), 'HH:mm');
}

export function formatTimeDisplay(value: string): string {
  const { hours24, minutes } = parseTime(value);
  const date = new Date();
  date.setHours(hours24, minutes, 0, 0);
  return format(date, 'h:mm a');
}

function parseTime(value: string): { hours24: number; minutes: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) {
    const now = new Date();
    return { hours24: now.getHours(), minutes: now.getMinutes() };
  }
  const hours24 = Math.min(23, Math.max(0, Number(match[1])));
  const minutes = Math.min(59, Math.max(0, Number(match[2])));
  return { hours24, minutes };
}

function toValue(hours24: number, minutes: number): string {
  return `${String(hours24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function snapMinutes(raw: number, step = 5): number {
  const snapped = Math.round(raw / step) * step;
  return snapped === 60 ? 0 : snapped;
}

type ClockMode = 'hour' | 'minute';

export function TimeField({
  value,
  onChange,
  label = 'Time',
}: {
  value: string;
  onChange: (hhMm: string) => void;
  label?: string;
}) {
  const colors = Colors[useColorScheme()];
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ClockMode>('hour');
  const [size, setSize] = useState(260);

  const { hours24, minutes } = useMemo(() => parseTime(value), [value]);
  const isPm = hours24 >= 12;
  const hour12 = hours24 % 12 === 0 ? 12 : hours24 % 12;

  function setHour12(nextHour12: number, nextIsPm = isPm) {
    const hour = nextHour12 === 12 ? (nextIsPm ? 12 : 0) : nextIsPm ? nextHour12 + 12 : nextHour12;
    onChange(toValue(hour, minutes));
  }

  function setMinutes(next: number) {
    onChange(toValue(hours24, snapMinutes(next)));
  }

  function setAmPm(nextIsPm: boolean) {
    if (nextIsPm === isPm) return;
    const display = hour12;
    const hour = display === 12 ? (nextIsPm ? 12 : 0) : nextIsPm ? display + 12 : display;
    onChange(toValue(hour, minutes));
  }

  function onClockLayout(e: LayoutChangeEvent) {
    const w = e.nativeEvent.layout.width;
    setSize(Math.min(280, Math.max(220, w)));
  }

  function handleClockPress(locationX: number, locationY: number) {
    const cx = size / 2;
    const cy = size / 2;
    const dx = locationX - cx;
    const dy = locationY - cy;
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;

    if (mode === 'hour') {
      let hour = Math.round(deg / 30) % 12;
      if (hour === 0) hour = 12;
      setHour12(hour);
      setMode('minute');
    } else {
      const minute = snapMinutes(Math.round(deg / 6) % 60);
      setMinutes(minute);
    }
  }

  const handAngle =
    mode === 'hour' ? (hour12 % 12) * 30 : (minutes / 60) * 360;
  const radius = size / 2 - 18;
  const handLen = mode === 'hour' ? radius * 0.55 : radius * 0.72;
  const rad = ((handAngle - 90) * Math.PI) / 180;
  const handX = size / 2 + handLen * Math.cos(rad);
  const handY = size / 2 + handLen * Math.sin(rad);

  const ticks = mode === 'hour' ? 12 : 12;

  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <Pressable
        onPress={() => {
          setMode('hour');
          setOpen(true);
        }}
        style={[styles.field, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>
          {formatTimeDisplay(value)}
        </Text>
        <Text style={{ color: colors.primary, fontWeight: '700' }}>Timer</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable
            style={[styles.sheet, { backgroundColor: colors.card }]}
            onPress={() => undefined}>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>Pick a time</Text>

            <View style={styles.digitalRow}>
              <Pressable
                onPress={() => setMode('hour')}
                style={[
                  styles.digitalChip,
                  {
                    backgroundColor: mode === 'hour' ? colors.primarySoft : colors.background,
                    borderColor: mode === 'hour' ? colors.primary : colors.border,
                  },
                ]}>
                <Text
                  style={{
                    color: mode === 'hour' ? colors.primary : colors.text,
                    fontSize: 28,
                    fontWeight: '800',
                  }}>
                  {String(hour12).padStart(2, '0')}
                </Text>
              </Pressable>
              <Text style={{ color: colors.text, fontSize: 28, fontWeight: '800' }}>:</Text>
              <Pressable
                onPress={() => setMode('minute')}
                style={[
                  styles.digitalChip,
                  {
                    backgroundColor: mode === 'minute' ? colors.primarySoft : colors.background,
                    borderColor: mode === 'minute' ? colors.primary : colors.border,
                  },
                ]}>
                <Text
                  style={{
                    color: mode === 'minute' ? colors.primary : colors.text,
                    fontSize: 28,
                    fontWeight: '800',
                  }}>
                  {String(minutes).padStart(2, '0')}
                </Text>
              </Pressable>
              <View style={styles.ampmCol}>
                <Pressable
                  onPress={() => setAmPm(false)}
                  style={[
                    styles.ampmBtn,
                    {
                      backgroundColor: !isPm ? colors.primary : colors.background,
                      borderColor: !isPm ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: !isPm ? '#fff' : colors.text, fontWeight: '800', fontSize: 12 }}>
                    AM
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setAmPm(true)}
                  style={[
                    styles.ampmBtn,
                    {
                      backgroundColor: isPm ? colors.primary : colors.background,
                      borderColor: isPm ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text style={{ color: isPm ? '#fff' : colors.text, fontWeight: '800', fontSize: 12 }}>
                    PM
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.clockWrap} onLayout={onClockLayout}>
              <Pressable
                onPress={(e) =>
                  handleClockPress(e.nativeEvent.locationX, e.nativeEvent.locationY)
                }
                style={{ width: size, height: size, alignSelf: 'center' }}>
                <Svg width={size} height={size}>
                  <Circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius + 8}
                    fill={colors.primarySoft}
                  />
                  <Circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius + 8}
                    stroke={colors.border}
                    strokeWidth={1}
                    fill="none"
                  />
                  {Array.from({ length: ticks }).map((_, i) => {
                    const label =
                      mode === 'hour'
                        ? i === 0
                          ? 12
                          : i
                        : i === 0
                          ? '00'
                          : String(i * 5).padStart(2, '0');
                    const angle = i * 30;
                    const tr = ((angle - 90) * Math.PI) / 180;
                    const tx = size / 2 + radius * 0.78 * Math.cos(tr);
                    const ty = size / 2 + radius * 0.78 * Math.sin(tr);
                    const selected =
                      mode === 'hour'
                        ? hour12 === (i === 0 ? 12 : i)
                        : minutes === (i === 0 ? 0 : i * 5);
                    return (
                      <G key={`${mode}-${i}`}>
                        <Circle
                          cx={tx}
                          cy={ty}
                          r={selected ? 18 : 0}
                          fill={selected ? colors.primary : 'transparent'}
                        />
                        <SvgText
                          x={tx}
                          y={ty + 4}
                          fill={selected ? '#fff' : colors.text}
                          fontSize="13"
                          fontWeight="700"
                          textAnchor="middle">
                          {label}
                        </SvgText>
                      </G>
                    );
                  })}
                  <Line
                    x1={size / 2}
                    y1={size / 2}
                    x2={handX}
                    y2={handY}
                    stroke={colors.primary}
                    strokeWidth={3}
                    strokeLinecap="round"
                  />
                  <Circle cx={size / 2} cy={size / 2} r={7} fill={colors.primary} />
                  <Circle cx={handX} cy={handY} r={10} fill={colors.primary} />
                </Svg>
              </Pressable>
            </View>

            <Text style={[styles.hint, { color: colors.textMuted }]}>
              {mode === 'hour' ? 'Tap the clock to set the hour' : 'Tap to set minutes (5‑min steps)'}
            </Text>

            <Pressable
              onPress={() => setOpen(false)}
              style={[styles.doneBtn, { backgroundColor: colors.primary }]}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>Done</Text>
            </Pressable>
            <Pressable onPress={() => setOpen(false)} style={{ padding: 10, alignItems: 'center' }}>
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
    borderRadius: 24,
    padding: 16,
    overflow: 'hidden',
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 14,
  },
  digitalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 16,
  },
  digitalChip: {
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minWidth: 64,
    alignItems: 'center',
  },
  ampmCol: { gap: 6, marginLeft: 4 },
  ampmBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'center',
  },
  clockWrap: { alignItems: 'center', marginBottom: 8 },
  hint: { textAlign: 'center', fontSize: 12, marginBottom: 12 },
  doneBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
});
