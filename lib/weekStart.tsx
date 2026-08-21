import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { useAuth } from '@/lib/auth';
import { isGuestUserId } from '@/lib/guest';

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
  const { user } = useAuth();
  const [weekStartsOn, setWeekStartsOnState] = useState<WeekStartsOn>(1);

  useEffect(() => {
    const key = user?.id ? `${WEEK_START_KEY}:${user.id}` : WEEK_START_KEY;
    AsyncStorage.getItem(key).then(async (value) => {
      if (value === '0' || value === '1') {
        setWeekStartsOnState(Number(value) as WeekStartsOn);
        return;
      }
      if (user?.id && !isGuestUserId(user.id)) {
        const legacy = await AsyncStorage.getItem(WEEK_START_KEY);
        if (legacy === '0' || legacy === '1') {
          setWeekStartsOnState(Number(legacy) as WeekStartsOn);
          await AsyncStorage.setItem(key, legacy);
          return;
        }
      }
      setWeekStartsOnState(1);
    });
  }, [user?.id]);

  const setWeekStartsOn = useCallback(async (value: WeekStartsOn) => {
    setWeekStartsOnState(value);
    await AsyncStorage.setItem(user?.id ? `${WEEK_START_KEY}:${user.id}` : WEEK_START_KEY, String(value));
  }, [user?.id]);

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
