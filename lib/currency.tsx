import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { WORLD_CURRENCIES, type WorldCurrencyCode } from '@/constants/WorldCurrencies';
import { useAuth } from '@/lib/auth';
import { isGuestUserId } from '@/lib/guest';
import { currencyFromDeviceLocale } from '@/lib/localeCurrency';
import { supabase } from '@/lib/supabase';

const CURRENCY_KEY = 'expense_tracker_currency';

export const CURRENCIES = WORLD_CURRENCIES;
export type CurrencyCode = WorldCurrencyCode;

export type CurrencyInfo = {
  code: CurrencyCode;
  symbol: string;
  label: string;
};

type CurrencyContextValue = {
  currency: CurrencyCode;
  symbol: string;
  setCurrency: (code: CurrencyCode) => Promise<void>;
  formatMoney: (amount: number) => string;
};

const CurrencyContext = createContext<CurrencyContextValue | undefined>(undefined);

export function getCurrencyInfo(code: string): CurrencyInfo | undefined {
  return CURRENCIES.find((c) => c.code === code) as CurrencyInfo | undefined;
}

function getSymbol(code: string) {
  return getCurrencyInfo(code)?.symbol ?? code;
}

function isCurrencyCode(value: string): value is CurrencyCode {
  return CURRENCIES.some((c) => c.code === value);
}

function storageKey(userId: string | null | undefined) {
  return userId ? `${CURRENCY_KEY}:${userId}` : CURRENCY_KEY;
}

export function CurrencyProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [currency, setCurrencyState] = useState<CurrencyCode>(() => currencyFromDeviceLocale());

  useEffect(() => {
    const id = user?.id ?? null;
    const fallback = currencyFromDeviceLocale();
    AsyncStorage.getItem(storageKey(id)).then((value) => {
      if (value && isCurrencyCode(value)) {
        setCurrencyState(value);
        return;
      }
      if (id && !isGuestUserId(id)) {
        AsyncStorage.getItem(CURRENCY_KEY).then((legacy) => {
          if (legacy && isCurrencyCode(legacy)) {
            setCurrencyState(legacy);
            void AsyncStorage.setItem(storageKey(id), legacy);
            return;
          }
          setCurrencyState(fallback);
        });
        return;
      }
      setCurrencyState(fallback);
    });
  }, [user?.id]);

  useEffect(() => {
    if (!user || isGuestUserId(user.id)) return;
    supabase
      .from('profiles')
      .select('currency')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.currency && isCurrencyCode(String(data.currency))) {
          setCurrencyState(data.currency as CurrencyCode);
          void AsyncStorage.setItem(storageKey(user.id), data.currency);
        }
      });
  }, [user]);

  const setCurrency = useCallback(async (code: CurrencyCode) => {
    setCurrencyState(code);
    await AsyncStorage.setItem(storageKey(user?.id), code);
  }, [user?.id]);

  const formatMoney = useCallback(
    (amount: number) => {
      const symbol = getSymbol(currency);
      const value = Number.isFinite(amount) ? amount : 0;
      const formatted = Math.abs(value).toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      });
      return value < 0 ? `-${symbol} ${formatted}` : `${symbol} ${formatted}`;
    },
    [currency]
  );

  const value = useMemo(
    () => ({
      currency,
      symbol: getSymbol(currency),
      setCurrency,
      formatMoney,
    }),
    [currency, setCurrency, formatMoney]
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency() {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    throw new Error('useCurrency must be used within CurrencyProvider');
  }
  return ctx;
}
