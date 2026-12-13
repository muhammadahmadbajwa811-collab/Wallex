import type { ImageSourcePropType } from 'react-native';

import type { AccountKind } from '@/constants/Banks';

export type AccountBrand = {
  /** Match keys used against account.name (case-insensitive). */
  keys: string[];
  label: string;
  short: string;
  kind: AccountKind;
  /** Brand background */
  bg: string;
  /** Foreground / text */
  fg: string;
  logo?: ImageSourcePropType;
};

/**
 * Brand marks for Pakistani banks & wallets + popular digital wallets.
 */
export const ACCOUNT_BRANDS: AccountBrand[] = [
  {
    keys: ['cash wallet', 'my wallet', 'wallet cash', 'pocket', 'physical wallet', 'cash'],
    label: 'Cash Wallet',
    short: 'CW',
    kind: 'cash',
    bg: '#FF6B5B',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/cash-wallet.webp'),
  },
  {
    keys: ['cash app', 'cashapp'],
    label: 'Cash App',
    short: 'CA',
    kind: 'wallet',
    bg: '#00D632',
    fg: '#FFFFFF',
  },
  {
    keys: ['jazzcash', 'jazz cash'],
    label: 'JazzCash',
    short: 'JC',
    kind: 'wallet',
    bg: '#E31C23',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/jazzcash.webp'),
  },
  {
    keys: ['easypaisa', 'easy paisa'],
    label: 'Easypaisa',
    short: 'EP',
    kind: 'wallet',
    bg: '#00A651',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/easypaisa.webp'),
  },
  {
    keys: ['sadapay', 'sada pay'],
    label: 'SadaPay',
    short: 'SP',
    kind: 'wallet',
    bg: '#2CC4B0',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/sadapay.webp'),
  },
  {
    keys: ['nayapay', 'naya pay'],
    label: 'NayaPay',
    short: 'NP',
    kind: 'wallet',
    bg: '#F04010',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/nayapay.webp'),
  },
  {
    keys: ['zindigi'],
    label: 'Zindigi',
    short: 'ZN',
    kind: 'wallet',
    bg: '#0B5ED7',
    fg: '#FFFFFF',
  },
  {
    keys: ['konnect', 'konnect by hbl', 'hbl konnect'],
    label: 'Konnect by HBL',
    short: 'KN',
    kind: 'wallet',
    bg: '#00A58E',
    fg: '#FFFFFF',
  },
  {
    keys: ['upaisa', 'u paisa'],
    label: 'UPaisa',
    short: 'UP',
    kind: 'wallet',
    bg: '#F97316',
    fg: '#FFFFFF',
  },
  {
    keys: ['wise', 'transferwise'],
    label: 'Wise',
    short: 'WS',
    kind: 'wallet',
    bg: '#163300',
    fg: '#9FE870',
  },
  {
    keys: ['payoneer'],
    label: 'Payoneer',
    short: 'PY',
    kind: 'wallet',
    bg: '#FF4800',
    fg: '#FFFFFF',
  },
  {
    keys: ['hbl', 'habib bank'],
    label: 'HBL',
    short: 'HBL',
    kind: 'bank',
    bg: '#00A58E',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/hbl.webp'),
  },
  {
    keys: ['ubl', 'united bank'],
    label: 'UBL',
    short: 'UBL',
    kind: 'bank',
    bg: '#0A4A6E',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/ubl.webp'),
  },
  {
    keys: ['mcb', 'mcb live'],
    label: 'MCB',
    short: 'MCB',
    kind: 'bank',
    bg: '#1E4B9B',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/mcb.webp'),
  },
  {
    keys: ['allied bank', 'allied', 'abl', 'myabl'],
    label: 'Allied Bank',
    short: 'ABL',
    kind: 'bank',
    bg: '#F36F21',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/allied.webp'),
  },
  {
    keys: ['meezan bank', 'meezan'],
    label: 'Meezan Bank',
    short: 'MZ',
    kind: 'bank',
    bg: '#6B2D5B',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/meezan.webp'),
  },
  {
    keys: ['bank alfalah', 'alfalah', 'alfa'],
    label: 'Bank Alfalah',
    short: 'BAFL',
    kind: 'bank',
    bg: '#D02020',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/alfalah.webp'),
  },
  {
    keys: ['habib metro', 'habibmetropolitan', 'habib metro bank'],
    label: 'Habib Metro',
    short: 'HMB',
    kind: 'bank',
    bg: '#1B7A3D',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/habibmetro.webp'),
  },
  {
    keys: ['bank of punjab', 'bop', 'digibop'],
    label: 'Bank of Punjab',
    short: 'BOP',
    kind: 'bank',
    bg: '#9B1B30',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/bop.webp'),
  },
  {
    keys: ['national bank', 'nbp', 'national bank (nbp)'],
    label: 'National Bank',
    short: 'NBP',
    kind: 'bank',
    bg: '#006633',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/nbp.webp'),
  },
  {
    keys: ['faysal bank', 'faysal'],
    label: 'Faysal Bank',
    short: 'FBL',
    kind: 'bank',
    bg: '#0D7377',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/faysal.webp'),
  },
  {
    keys: ['askari bank', 'askari', 'akbl'],
    label: 'Askari Bank',
    short: 'AKBL',
    kind: 'bank',
    bg: '#2E5AA8',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/askari.webp'),
  },
  {
    keys: ['standard chartered', 'stanchart', 'scb'],
    label: 'Standard Chartered',
    short: 'SC',
    kind: 'bank',
    bg: '#0072CE',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/scb.webp'),
  },
  {
    keys: ['soneri bank', 'soneri'],
    label: 'Soneri Bank',
    short: 'SNBL',
    kind: 'bank',
    bg: '#6B2D8A',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/soneri.webp'),
  },
  {
    keys: ['js bank', 'jsbank'],
    label: 'JS Bank',
    short: 'JS',
    kind: 'bank',
    bg: '#1E5BB8',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/jsbank.webp'),
  },
  {
    keys: ['dubai islamic bank', 'dubai islamic', 'dib'],
    label: 'Dubai Islamic',
    short: 'DIB',
    kind: 'bank',
    bg: '#0B7A4B',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/dib.webp'),
  },
  {
    keys: ['bankislami', 'bank islami'],
    label: 'BankIslami',
    short: 'BIPL',
    kind: 'bank',
    bg: '#1E5AA8',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/bankislami.webp'),
  },
  {
    keys: ['bml', 'bank makramah', 'makramah', 'summit bank', 'summit'],
    label: 'BML (Bank Makramah Limited)',
    short: 'BML',
    kind: 'bank',
    bg: '#B8953A',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/bml.webp'),
  },
  {
    keys: ['first women bank', 'fwbl', 'women bank'],
    label: 'First Women Bank',
    short: 'FWBL',
    kind: 'bank',
    bg: '#C2185B',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/fwbl.webp'),
  },
  {
    keys: ['al baraka', 'albaraka'],
    label: 'Al Baraka',
    short: 'ABPL',
    kind: 'bank',
    bg: '#E85D04',
    fg: '#FFFFFF',
    logo: require('../assets/images/banks/albaraka.webp'),
  },
];

const KIND_FALLBACK: Record<AccountKind, { bg: string; fg: string; short: string }> = {
  cash: { bg: '#FF6B5B', fg: '#FFFFFF', short: 'CW' },
  wallet: { bg: '#2563EB', fg: '#FFFFFF', short: 'W' },
  bank: { bg: '#0F766E', fg: '#FFFFFF', short: 'B' },
  custom: { bg: '#64748B', fg: '#FFFFFF', short: '?' },
};

function normalize(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Prefer exact / longer keys so "Cash App" or "JazzCash" is never stolen by "cash". */
function keyHits(normalizedName: string, key: string): boolean {
  if (normalizedName === key) return true;
  if (key.length >= 5 && normalizedName.includes(key)) return true;
  if (key.length >= 2 && key.length <= 4) {
    const tokens = normalizedName.split(/[^a-z0-9]+/).filter(Boolean);
    return tokens.includes(key);
  }
  return false;
}

export function resolveAccountBrand(
  name: string,
  kind?: AccountKind
): {
  short: string;
  label: string;
  bg: string;
  fg: string;
  kind: AccountKind;
  matched: boolean;
  logo?: ImageSourcePropType;
} {
  const n = normalize(name ?? '');

  let best: AccountBrand | null = null;
  let bestLen = -1;
  for (const brand of ACCOUNT_BRANDS) {
    for (const key of brand.keys) {
      if (keyHits(n, key) && key.length > bestLen) {
        best = brand;
        bestLen = key.length;
      }
    }
  }

  if (best) {
    return {
      short: best.short,
      label: best.label,
      bg: best.bg,
      fg: best.fg,
      kind: best.kind,
      matched: true,
      logo: best.logo,
    };
  }

  const safeName = (name ?? '').trim() || 'Account';
  const fallbackKind = kind ?? 'custom';
  const fb = KIND_FALLBACK[fallbackKind];
  const initials = safeName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return {
    short: initials || fb.short,
    label: safeName,
    bg: fb.bg,
    fg: fb.fg,
    kind: fallbackKind,
    matched: false,
  };
}
