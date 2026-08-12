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
};

/**
 * Brand marks for Pakistani banks & wallets.
 * Uses official-inspired colors + monograms (not trademarked logo artwork).
 */
export const ACCOUNT_BRANDS: AccountBrand[] = [
  {
    keys: ['cash wallet', 'cash', 'my wallet', 'wallet cash', 'pocket', 'physical wallet'],
    label: 'Cash Wallet',
    short: 'CW',
    kind: 'cash',
    bg: '#1B7A4E',
    fg: '#FFFFFF',
  },
  {
    keys: ['jazzcash', 'jazz cash'],
    label: 'JazzCash',
    short: 'JC',
    kind: 'wallet',
    bg: '#E31C23',
    fg: '#FFFFFF',
  },
  {
    keys: ['easypaisa', 'easy paisa'],
    label: 'Easypaisa',
    short: 'EP',
    kind: 'wallet',
    bg: '#00A651',
    fg: '#FFFFFF',
  },
  {
    keys: ['sadapay', 'sada pay'],
    label: 'SadaPay',
    short: 'SP',
    kind: 'wallet',
    bg: '#6C2BD9',
    fg: '#FFFFFF',
  },
  {
    keys: ['nayapay', 'naya pay'],
    label: 'NayaPay',
    short: 'NP',
    kind: 'wallet',
    bg: '#0B5FFF',
    fg: '#FFFFFF',
  },
  {
    keys: ['hbl', 'habib bank'],
    label: 'HBL',
    short: 'HBL',
    kind: 'bank',
    bg: '#008C45',
    fg: '#FFFFFF',
  },
  {
    keys: ['ubl', 'united bank'],
    label: 'UBL',
    short: 'UBL',
    kind: 'bank',
    bg: '#00A651',
    fg: '#FFFFFF',
  },
  {
    keys: ['mcb'],
    label: 'MCB',
    short: 'MCB',
    kind: 'bank',
    bg: '#5B2C8A',
    fg: '#FFFFFF',
  },
  {
    keys: ['allied bank', 'allied', 'abl'],
    label: 'Allied Bank',
    short: 'ABL',
    kind: 'bank',
    bg: '#C8102E',
    fg: '#FFFFFF',
  },
  {
    keys: ['meezan bank', 'meezan'],
    label: 'Meezan Bank',
    short: 'MZ',
    kind: 'bank',
    bg: '#6B2D5B',
    fg: '#FFFFFF',
  },
  {
    keys: ['bank alfalah', 'alfalah'],
    label: 'Bank Alfalah',
    short: 'BAFL',
    kind: 'bank',
    bg: '#E87722',
    fg: '#FFFFFF',
  },
  {
    keys: ['habib metro', 'habibmetropolitan', 'habib metro bank'],
    label: 'Habib Metro',
    short: 'HMB',
    kind: 'bank',
    bg: '#0033A0',
    fg: '#FFFFFF',
  },
  {
    keys: ['bank of punjab', 'bop', 'punjab'],
    label: 'Bank of Punjab',
    short: 'BOP',
    kind: 'bank',
    bg: '#9B1B30',
    fg: '#FFFFFF',
  },
  {
    keys: ['national bank', 'nbp', 'national bank (nbp)'],
    label: 'National Bank',
    short: 'NBP',
    kind: 'bank',
    bg: '#006633',
    fg: '#FFFFFF',
  },
  {
    keys: ['faysal bank', 'faysal'],
    label: 'Faysal Bank',
    short: 'FBL',
    kind: 'bank',
    bg: '#8B1E3F',
    fg: '#FFFFFF',
  },
  {
    keys: ['askari bank', 'askari'],
    label: 'Askari Bank',
    short: 'AKBL',
    kind: 'bank',
    bg: '#1A3A6B',
    fg: '#FFFFFF',
  },
  {
    keys: ['standard chartered', 'scb', 'stanchart'],
    label: 'Standard Chartered',
    short: 'SC',
    kind: 'bank',
    bg: '#0072AA',
    fg: '#FFFFFF',
  },
  {
    keys: ['soneri bank', 'soneri'],
    label: 'Soneri Bank',
    short: 'SNBL',
    kind: 'bank',
    bg: '#E31837',
    fg: '#FFFFFF',
  },
  {
    keys: ['js bank', 'jsbank'],
    label: 'JS Bank',
    short: 'JS',
    kind: 'bank',
    bg: '#00A3E0',
    fg: '#FFFFFF',
  },
  {
    keys: ['bankislami', 'bank islami', 'islami'],
    label: 'BankIslami',
    short: 'BIPL',
    kind: 'bank',
    bg: '#0D7377',
    fg: '#FFFFFF',
  },
  {
    keys: ['dubai islamic bank', 'dib', 'dubai islamic'],
    label: 'Dubai Islamic',
    short: 'DIB',
    kind: 'bank',
    bg: '#C4A35A',
    fg: '#1A1A1A',
  },
  {
    keys: ['summit bank', 'summit'],
    label: 'Summit Bank',
    short: 'SMBL',
    kind: 'bank',
    bg: '#2E5090',
    fg: '#FFFFFF',
  },
  {
    keys: ['silk bank', 'silk'],
    label: 'Silk Bank',
    short: 'SILK',
    kind: 'bank',
    bg: '#4A0E4E',
    fg: '#FFFFFF',
  },
  {
    keys: ['first women bank', 'fwbl', 'women bank'],
    label: 'First Women Bank',
    short: 'FWBL',
    kind: 'bank',
    bg: '#C2185B',
    fg: '#FFFFFF',
  },
  {
    keys: ['al baraka', 'albaraka', 'baraka'],
    label: 'Al Baraka',
    short: 'ABPL',
    kind: 'bank',
    bg: '#006B3F',
    fg: '#FFFFFF',
  },
];

const KIND_FALLBACK: Record<AccountKind, { bg: string; fg: string; short: string }> = {
  cash: { bg: '#1B7A4E', fg: '#FFFFFF', short: '₹' },
  wallet: { bg: '#2563EB', fg: '#FFFFFF', short: 'W' },
  bank: { bg: '#0F766E', fg: '#FFFFFF', short: 'B' },
  custom: { bg: '#64748B', fg: '#FFFFFF', short: '?' },
};

function normalize(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function resolveAccountBrand(
  name: string,
  kind?: AccountKind
): { short: string; bg: string; fg: string; kind: AccountKind; matched: boolean } {
  const n = normalize(name);

  for (const brand of ACCOUNT_BRANDS) {
    if (brand.keys.some((k) => n === k || n.includes(k) || k.includes(n))) {
      return {
        short: brand.short,
        bg: brand.bg,
        fg: brand.fg,
        kind: brand.kind,
        matched: true,
      };
    }
  }

  const fallbackKind = kind ?? 'custom';
  const fb = KIND_FALLBACK[fallbackKind];
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return {
    short: initials || fb.short,
    bg: fb.bg,
    fg: fb.fg,
    kind: fallbackKind,
    matched: false,
  };
}
