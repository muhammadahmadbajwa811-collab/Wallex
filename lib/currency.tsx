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
import { hasPendingOutbox } from '@/lib/offline';
import { cloudSyncEnabled, getStorageMode } from '@/lib/storageMode';
import { supabase } from '@/lib/supabase';

const CURRENCY_KEY = 'wallex_currency';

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
    let alive = true;
    const id = user?.id ?? null;
    const fallback = currencyFromDeviceLocale();

    void (async () => {
      try {
        const value = await AsyncStorage.getItem(storageKey(id));
        if (!alive) return;
        if (value && isCurrencyCode(value)) {
          setCurrencyState(value);
          return;
        }
        if (id && !isGuestUserId(id)) {
          const legacy = await AsyncStorage.getItem(CURRENCY_KEY);
          if (!alive) return;
          if (legacy && isCurrencyCode(legacy)) {
            setCurrencyState(legacy);
            void AsyncStorage.setItem(storageKey(id), legacy);
            return;
          }
        }
        setCurrencyState(fallback);
      } catch {
        if (alive) setCurrencyState(fallback);
      }
    })();

    return () => {
      alive = false;
    };
  }, [user?.id]);

  useEffect(() => {
    const id = user?.id ?? null;
    if (!id || isGuestUserId(id)) return;
    let alive = true;

    void (async () => {
      try {
        const mode = await getStorageMode(id);
        if (!alive || !cloudSyncEnabled(mode)) return;
        if (await hasPendingOutbox(id, 'profiles')) return;
        if (!alive) return;

        const { data } = await supabase
          .from('profiles')
          .select('currency')
          .eq('user_id', id)
          .maybeSingle();
        if (!alive) return;
        if (data?.currency && isCurrencyCode(String(data.currency))) {
          setCurrencyState(data.currency as CurrencyCode);
          void AsyncStorage.setItem(storageKey(id), data.currency);
        }
      } catch {
        // Keep the currency saved on this phone.
      }
    })();

    return () => {
      alive = false;
    };
  }, [user?.id]);

  const setCurrency = useCallback(
    async (code: CurrencyCode) => {
      setCurrencyState(code);
      await AsyncStorage.setItem(storageKey(user?.id), code);
    },
    [user?.id]
  );

  const formatMoney = useCallback(
    (amount: number) => {
      const symbol = getSymbol(currency);
      const raw = Number.isFinite(amount) ? amount : 0;
      const value = Math.abs(raw) < 0.0005 ? 0 : raw;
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
