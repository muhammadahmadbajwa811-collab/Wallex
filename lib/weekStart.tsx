import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const WEEK_START_KEY = 'expense_tracker_week_starts_on';

/** 0 = Sunday, 1 = Monday (date-fns weekStartsOn). */
export type WeekStartsOn = 0 | 1;

type WeekStartContextValue = {
  weekStartsOn: WeekStartsOn;
  setWeekStartsOn: (value: WeekStartsOn) => Promise<void>;
  weekOptions: { weekStartsOn: WeekStartsOn };
};

const WeekStartContext = createContext<WeekStartContextValue | undefined>(undefined);

export function WeekStartProvider({ children }: { children: React.ReactNode }) {
  const [weekStartsOn, setWeekStartsOnState] = useState<WeekStartsOn>(1);

  useEffect(() => {
    AsyncStorage.getItem(WEEK_START_KEY).then((value) => {
      if (value === '0') setWeekStartsOnState(0);
      else if (value === '1') setWeekStartsOnState(1);
    });
  }, []);

  const setWeekStartsOn = useCallback(async (value: WeekStartsOn) => {
    setWeekStartsOnState(value);
    await AsyncStorage.setItem(WEEK_START_KEY, String(value));
  }, []);

  const value = useMemo(
    () => ({
      weekStartsOn,
      setWeekStartsOn,
      weekOptions: { weekStartsOn },
    }),
    [weekStartsOn, setWeekStartsOn]
  );

  return <WeekStartContext.Provider value={value}>{children}</WeekStartContext.Provider>;
}

export function useWeekStart() {
  const ctx = useContext(WeekStartContext);
  if (!ctx) throw new Error('useWeekStart must be used within WeekStartProvider');
  return ctx;
}
