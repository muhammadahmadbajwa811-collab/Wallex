import { WORLD_CURRENCIES } from '@/constants/WorldCurrencies';

export type LocaleCurrencyCode = (typeof WORLD_CURRENCIES)[number]['code'];

const REGION_CURRENCY: Record<string, LocaleCurrencyCode> = {
  US: 'USD',
  GB: 'GBP',
  EU: 'EUR',
  DE: 'EUR',
  FR: 'EUR',
  ES: 'EUR',
  IT: 'EUR',
  NL: 'EUR',
  PK: 'PKR',
  IN: 'INR',
  AE: 'AED',
  SA: 'SAR',
  CA: 'CAD',
  AU: 'AUD',
  NZ: 'NZD',
  JP: 'JPY',
  CN: 'CNY',
  SG: 'SGD',
  MY: 'MYR',
  ID: 'IDR',
  BD: 'BDT',
  LK: 'LKR',
  NP: 'NPR',
  TR: 'TRY',
  BR: 'BRL',
  MX: 'MXN',
  ZA: 'ZAR',
  NG: 'NGN',
  KE: 'KES',
  EG: 'EGP',
  PH: 'PHP',
  TH: 'THB',
  KR: 'KRW',
  HK: 'HKD',
  CH: 'CHF',
  SE: 'SEK',
  NO: 'NOK',
  DK: 'DKK',
};

function isCurrencyCode(value: string): value is LocaleCurrencyCode {
  return WORLD_CURRENCIES.some((c) => c.code === value);
}

/** Best-effort display currency from the device locale. Falls back to USD. */
export function currencyFromDeviceLocale(): LocaleCurrencyCode {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || '';
    const region = (locale.split('-')[1] || locale.split('_')[1] || '').toUpperCase();
    if (region && REGION_CURRENCY[region]) return REGION_CURRENCY[region];
    const match = locale.toUpperCase().match(/-([A-Z]{2})$/);
    if (match?.[1] && REGION_CURRENCY[match[1]]) return REGION_CURRENCY[match[1]];
  } catch {
    // ignore
  }
  return 'USD';
}

export function coerceCurrency(
  value: string | null | undefined,
  fallback: LocaleCurrencyCode
): LocaleCurrencyCode {
  if (value && isCurrencyCode(value)) return value;
  return fallback;
}
