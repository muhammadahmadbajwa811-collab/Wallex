import { format } from 'date-fns';
import { useMemo, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import Svg, { Circle, G, Line, Text as SvgText } from 'react-native-svg';

import { PopupOverlay } from '@/components/PopupOverlay';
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
  const match = /^(\d{1,2}):(\d{2})$/.exec((value || '').trim());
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
  const [draft, setDraft] = useState(value);
  const [mode, setMode] = useState<ClockMode>('hour');
  const [size, setSize] = useState(240);
  const [dragAngle, setDragAngle] = useState<number | null>(null);

  const activeValue = open ? draft : value;
  const { hours24, minutes } = useMemo(() => parseTime(activeValue), [activeValue]);
  const isPm = hours24 >= 12;
  const hour12 = hours24 % 12 === 0 ? 12 : hours24 % 12;

  const clockRef = useRef<View>(null);
  const originRef = useRef({ x: 0, y: 0, ready: false });
  const modeRef = useRef(mode);
  const hoursRef = useRef(hours24);
  const minutesRef = useRef(minutes);
  const isPmRef = useRef(isPm);
  const sizeRef = useRef(size);
  const setDraftRef = useRef(setDraft);
  const setModeRef = useRef(setMode);
  const setDragAngleRef = useRef(setDragAngle);
  modeRef.current = mode;
  hoursRef.current = hours24;
  minutesRef.current = minutes;
  isPmRef.current = isPm;
  sizeRef.current = size;
  setDraftRef.current = setDraft;
  setModeRef.current = setMode;
  setDragAngleRef.current = setDragAngle;

  function openPicker() {
    setDraft(value);
    setMode('hour');
    setDragAngle(null);
    originRef.current.ready = false;
    setOpen(true);
  }

  function closeCancel() {
    setDragAngle(null);
    setOpen(false);
  }

  function commitDone() {
    setDragAngle(null);
    onChange(draft);
    setOpen(false);
  }

  function setHour12(nextHour12: number, nextIsPm = isPmRef.current) {
    const hour = nextHour12 === 12 ? (nextIsPm ? 12 : 0) : nextIsPm ? nextHour12 + 12 : nextHour12;
    setDraftRef.current(toValue(hour, minutesRef.current));
  }

  function setAmPm(nextIsPm: boolean) {
    if (nextIsPm === isPm) return;
    const display = hour12;
    const hour = display === 12 ? (nextIsPm ? 12 : 0) : nextIsPm ? display + 12 : display;
    setDraft(toValue(hour, minutes));
  }

  function onClockLayout(e: LayoutChangeEvent) {
    const w = e.nativeEvent.layout.width;
    setSize(Math.min(260, Math.max(200, w)));
  }

  function applyFromTouch(evt: GestureResponderEvent) {
    const s = sizeRef.current;
    const { locationX, locationY, pageX, pageY } = evt.nativeEvent;
    const origin = originRef.current;
    const x = origin.ready ? pageX - origin.x : locationX;
    const y = origin.ready ? pageY - origin.y : locationY;
    const cx = s / 2;
    const cy = s / 2;
    const dx = x - cx;
    const dy = y - cy;
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    if (!Number.isFinite(deg)) return;
    if (deg < 0) deg += 360;
    setDragAngleRef.current(deg);

    if (modeRef.current === 'hour') {
      let hour = Math.round(deg / 30) % 12;
      if (hour === 0) hour = 12;
      setHour12(hour);
    } else {
      const minute = Math.round(deg / 6) % 60;
      setDraftRef.current(toValue(hoursRef.current, minute));
    }
  }

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: (evt) => {
        clockRef.current?.measureInWindow((ox, oy) => {
          originRef.current = { x: ox, y: oy, ready: true };
        });
        applyFromTouch(evt);
      },
      onPanResponderMove: (evt) => {
        applyFromTouch(evt);
      },
      onPanResponderRelease: () => {
        setDragAngleRef.current(null);
        if (modeRef.current === 'hour') {
          setModeRef.current('minute');
        }
      },
      onPanResponderTerminate: () => {
        setDragAngleRef.current(null);
      },
    })
  ).current;

  const snappedAngle = mode === 'hour' ? (hour12 % 12) * 30 : (minutes / 60) * 360;
  const handAngle = dragAngle ?? snappedAngle;
  const radius = size / 2 - 18;
  // Same hand length for hour + minute so the tip never collides with dial numbers.
  const handLen = radius * 0.55;
  const rad = ((handAngle - 90) * Math.PI) / 180;
  const handX = size / 2 + handLen * Math.cos(rad);
  const handY = size / 2 + handLen * Math.sin(rad);

  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <Pressable
        onPress={openPicker}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${formatTimeDisplay(value)}`}
        style={[styles.field, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>
          {formatTimeDisplay(value)}
        </Text>
        <Text style={{ color: colors.primary, fontWeight: '700' }}>Time</Text>
      </Pressable>

      <PopupOverlay
        visible={open}
        onClose={closeCancel}
        sheetStyle={{ backgroundColor: colors.card, borderRadius: 24, padding: 16 }}>
        <Text style={[styles.sheetTitle, { color: colors.text }]}>Pick a time</Text>

        {/* Force LTR so HH:MM stays in natural order in RTL languages like Urdu */}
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
          <View
            ref={clockRef}
            collapsable={false}
            {...panResponder.panHandlers}
            onLayout={() => {
              clockRef.current?.measureInWindow((ox, oy) => {
                originRef.current = { x: ox, y: oy, ready: true };
              });
            }}
            style={{ width: size, height: size, alignSelf: 'center' }}>
            <Svg width={size} height={size} pointerEvents="none">
              <Circle cx={size / 2} cy={size / 2} r={radius + 8} fill={colors.primarySoft} />
              <Circle
                cx={size / 2}
                cy={size / 2}
                r={radius + 8}
                stroke={colors.border}
                strokeWidth={1}
                fill="none"
              />
              {Array.from({ length: 12 }).map((_, i) => {
                const tickLabel =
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
                const minuteTick = i === 0 ? 0 : i * 5;
                const nearestMinute = Math.round(minutes / 5) * 5;
                const selected =
                  mode === 'hour'
                    ? hour12 === (i === 0 ? 12 : i)
                    : (nearestMinute === 60 ? 0 : nearestMinute) === minuteTick;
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
                      {tickLabel}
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
          </View>
        </View>

        <Text style={[styles.hint, { color: colors.textMuted }]}>
          {mode === 'hour'
            ? 'Drag around the clock to set the hour'
            : 'Keep dragging to set minutes'}
        </Text>

        <View style={styles.actionRow}>
          <Pressable
            onPress={closeCancel}
            style={[
              styles.cancelBtn,
              { backgroundColor: colors.background, borderColor: colors.border },
            ]}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>Cancel</Text>
          </Pressable>
          <Pressable
            onPress={commitDone}
            style={[styles.doneBtn, { backgroundColor: colors.primary }]}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 15 }}>Done</Text>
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
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 14,
  },
  digitalRow: {
    direction: 'ltr',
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
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  cancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  doneBtn: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
});
