/**
 * Android package names for banks/wallets already in the app.
 * Used by transaction capture to listen only to linked apps.
 */
export type CaptureBank = {
  id: string;
  label: string;
  /** Match AccountBrands keys / account name hints */
  brandKeys: string[];
  packages: string[];
};

export const CAPTURE_BANKS: CaptureBank[] = [
  {
    id: 'jazzcash',
    label: 'JazzCash',
    brandKeys: ['jazzcash', 'jazz cash'],
    packages: ['com.techlogix.mobilinkcustomer', 'com.ibm.jazzcashbiz'],
  },
  {
    id: 'easypaisa',
    label: 'Easypaisa',
    brandKeys: ['easypaisa', 'easy paisa'],
    packages: ['pk.com.telenor.phoenix'],
  },
  {
    id: 'sadapay',
    label: 'SadaPay',
    brandKeys: ['sadapay', 'sada pay'],
    packages: ['com.sadapay.app'],
  },
  {
    id: 'nayapay',
    label: 'NayaPay',
    brandKeys: ['nayapay', 'naya pay'],
    packages: ['com.nayapay.app'],
  },
  {
    id: 'hbl',
    label: 'HBL',
    brandKeys: ['hbl', 'habib bank'],
    packages: ['com.konasl.hblmobile', 'com.hbl.android.hblmobile'],
  },
  {
    id: 'ubl',
    label: 'UBL',
    brandKeys: ['ubl', 'united bank'],
    packages: ['com.techlogix.mobilinkcustomer.ubl', 'com.ubl.digital'],
  },
  {
    id: 'mcb',
    label: 'MCB',
    brandKeys: ['mcb'],
    packages: ['com.mcb.android'],
  },
  {
    id: 'allied',
    label: 'Allied Bank',
    brandKeys: ['allied bank', 'allied', 'abl'],
    packages: ['com.abl.mobilebanking'],
  },
  {
    id: 'meezan',
    label: 'Meezan Bank',
    brandKeys: ['meezan bank', 'meezan'],
    packages: ['com.meezanbank.app', 'org.meezan.android'],
  },
  {
    id: 'alfalah',
    label: 'Bank Alfalah',
    brandKeys: ['bank alfalah', 'alfalah'],
    packages: ['com.bankalfalah.alfa'],
  },
  {
    id: 'habibmetro',
    label: 'Habib Metro',
    brandKeys: ['habib metro', 'habibmetropolitan', 'habib metro bank'],
    packages: ['com.habibmetro.mobile'],
  },
  {
    id: 'bop',
    label: 'Bank of Punjab',
    brandKeys: ['bank of punjab', 'bop'],
    packages: ['com.bop.mobile'],
  },
  {
    id: 'nbp',
    label: 'National Bank',
    brandKeys: ['national bank', 'nbp'],
    packages: ['com.nbp.mobile'],
  },
  {
    id: 'faysal',
    label: 'Faysal Bank',
    brandKeys: ['faysal bank', 'faysal'],
    packages: ['com.faysalbank.android'],
  },
  {
    id: 'askari',
    label: 'Askari Bank',
    brandKeys: ['askari bank', 'askari'],
    packages: ['com.askaribank.mobile'],
  },
  {
    id: 'scb',
    label: 'Standard Chartered',
    brandKeys: ['standard chartered', 'stanchart', 'scb'],
    packages: ['com.scb.breezemobile'],
  },
  {
    id: 'soneri',
    label: 'Soneri Bank',
    brandKeys: ['soneri bank', 'soneri'],
    packages: ['com.soneribank.mobile'],
  },
  {
    id: 'jsbank',
    label: 'JS Bank',
    brandKeys: ['js bank', 'jsbank'],
    packages: ['com.jsbl.mobile'],
  },
  {
    id: 'dib',
    label: 'Dubai Islamic',
    brandKeys: ['dubai islamic bank', 'dubai islamic', 'dib'],
    packages: ['com.dibpak.mobile'],
  },
  {
    id: 'bankislami',
    label: 'BankIslami',
    brandKeys: ['bankislami', 'bank islami'],
    packages: ['com.bankislami.mobile'],
  },
  {
    id: 'bml',
    label: 'BML (Bank Makramah Limited)',
    brandKeys: ['bml', 'bank makramah', 'makramah', 'summit bank', 'summit'],
    packages: ['com.bankmakramah.mobile', 'com.summitbank.mobile'],
  },
  {
    id: 'fwbl',
    label: 'First Women Bank',
    brandKeys: ['first women bank', 'fwbl', 'women bank'],
    packages: ['com.fwbl.mobile'],
  },
  {
    id: 'albaraka',
    label: 'Al Baraka',
    brandKeys: ['al baraka', 'albaraka'],
    packages: ['com.albaraka.mobile'],
  },
];

export function findCaptureBankByPackage(pkg: string): CaptureBank | undefined {
  const lower = pkg.toLowerCase();
  return CAPTURE_BANKS.find((b) => b.packages.some((p) => p.toLowerCase() === lower));
}

export function findCaptureBankByAccountName(name: string): CaptureBank | undefined {
  const n = name.trim().toLowerCase();
  return CAPTURE_BANKS.find((b) => b.brandKeys.some((k) => n.includes(k) || k.includes(n)));
}
