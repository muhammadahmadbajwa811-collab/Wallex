import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  endOfMonth,
  endOfWeek,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';

import type { WeekStartsOn } from '@/lib/weekStart';

export type StatsPeriod = 'daily' | 'weekly' | 'monthly' | 'custom';

export function statsPeriodBounds(
  period: StatsPeriod,
  cursor: Date,
  weekStartsOn: WeekStartsOn,
  customStart?: string,
  customEnd?: string
) {
  const week = { weekStartsOn };
  if (period === 'daily') {
    const day = startOfDay(cursor);
    return { start: day, end: day };
  }
  if (period === 'weekly') {
    return { start: startOfWeek(cursor, week), end: endOfWeek(cursor, week) };
  }
  if (period === 'monthly') {
    return { start: startOfMonth(cursor), end: endOfMonth(cursor) };
  }
  const today = startOfDay(new Date());
  const start = startOfDay(customStart ? new Date(customStart + 'T12:00:00') : startOfMonth(today));
  let end = startOfDay(customEnd ? new Date(customEnd + 'T12:00:00') : today);
  if (end.getTime() < start.getTime()) {
    return { start: end, end: start };
  }
  if (end.getTime() > today.getTime()) end = today;
  return { start, end };
}

export function shiftStatsCursor(period: StatsPeriod, cursor: Date, dir: number) {
  if (period === 'daily') return addDays(cursor, dir);
  if (period === 'weekly') return addWeeks(cursor, dir);
  return addMonths(cursor, dir);
}

export function isFutureStatsPeriod(
  period: StatsPeriod,
  cursor: Date,
  weekStartsOn: WeekStartsOn,
  now = new Date()
) {
  if (period === 'custom') return false;
  return (
    statsPeriodBounds(period, cursor, weekStartsOn).start.getTime() >
    statsPeriodBounds(period, now, weekStartsOn).start.getTime()
  );
}

export function clampStatsCursor(
  period: StatsPeriod,
  cursor: Date,
  weekStartsOn: WeekStartsOn,
  now = new Date()
) {
  if (period === 'custom') return cursor;
  return isFutureStatsPeriod(period, cursor, weekStartsOn, now) ? startOfDay(now) : cursor;
}

export function shiftCustomRange(start: Date, end: Date, dir: number, today: Date) {
  const len = Math.max(1, differenceInCalendarDays(end, start) + 1);
  let nextStart = addDays(start, dir * len);
  let nextEnd = addDays(end, dir * len);
  if (nextEnd.getTime() > today.getTime()) {
    const overflow = differenceInCalendarDays(nextEnd, today);
    nextStart = addDays(nextStart, -overflow);
    nextEnd = today;
  }
  return { start: nextStart, end: nextEnd };
}

export function statsRangeKey(
  period: StatsPeriod,
  cursor: Date,
  weekStartsOn: WeekStartsOn,
  customStart?: string,
  customEnd?: string
) {
  const { start, end } = statsPeriodBounds(period, cursor, weekStartsOn, customStart, customEnd);
  return `${format(start, 'yyyy-MM-dd')}|${format(end, 'yyyy-MM-dd')}`;
}
