export type AccountKind = 'bank' | 'wallet' | 'cash' | 'custom';

export type BankPreset = {
  name: string;
  kind: AccountKind;
};

/** Pakistani wallets + major banks + cash. User can also add custom. */
export const ACCOUNT_PRESETS: BankPreset[] = [
  { name: 'Cash Wallet', kind: 'cash' },
  { name: 'JazzCash', kind: 'wallet' },
  { name: 'Easypaisa', kind: 'wallet' },
  { name: 'SadaPay', kind: 'wallet' },
  { name: 'NayaPay', kind: 'wallet' },
  { name: 'HBL', kind: 'bank' },
  { name: 'UBL', kind: 'bank' },
  { name: 'MCB', kind: 'bank' },
  { name: 'Allied Bank', kind: 'bank' },
  { name: 'Meezan Bank', kind: 'bank' },
  { name: 'Bank Alfalah', kind: 'bank' },
  { name: 'Habib Metro', kind: 'bank' },
  { name: 'Bank of Punjab', kind: 'bank' },
  { name: 'National Bank (NBP)', kind: 'bank' },
  { name: 'Faysal Bank', kind: 'bank' },
  { name: 'Askari Bank', kind: 'bank' },
  { name: 'Standard Chartered', kind: 'bank' },
  { name: 'Soneri Bank', kind: 'bank' },
  { name: 'JS Bank', kind: 'bank' },
  { name: 'BankIslami', kind: 'bank' },
  { name: 'Dubai Islamic Bank', kind: 'bank' },
  { name: 'Summit Bank', kind: 'bank' },
  { name: 'Silk Bank', kind: 'bank' },
  { name: 'First Women Bank', kind: 'bank' },
  { name: 'Al Baraka', kind: 'bank' },
  { name: 'Other / Custom', kind: 'custom' },
];

export type Account = {
  id: string;
  user_id: string;
  name: string;
  kind: AccountKind;
  balance: number;
  is_archived: boolean;
  created_at: string;
};
