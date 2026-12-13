/**
 * Verified Android package registry for Pakistani banks and digital wallets.
 * Each bank lists both current Google Play package IDs and legacy aliases so
 * notifications are captured reliably across older and newer bank app builds.
 *
 * Keep package IDs mirrored in modules/bank-capture/android/src/main/AndroidManifest.xml
 * `<queries>` so installed-app detection works on Android 11+ without QUERY_ALL_PACKAGES.
 */
export type CaptureBank = {
  id: string;
  label: string;
  /** Account name / brand hints used to match Wallex wallet accounts. */
  brandKeys: string[];
  /** Sender aliases stripped from notification text before merchant keyword matching. */
  senderAliases: string[];
  /** Verified current + legacy Android applicationIds. */
  packages: string[];
};

export const CAPTURE_BANKS: CaptureBank[] = [
  {
    id: 'jazzcash',
    label: 'JazzCash',
    brandKeys: ['jazzcash', 'jazz cash'],
    senderAliases: ['jazzcash', 'jazz cash', 'mobilink microfinance bank', 'mmbl'],
    packages: [
      'com.techlogix.mobilinkcustomer',
      'com.ibm.jazzcashbiz',
      'com.techvista.jazzcash',
    ],
  },
  {
    id: 'easypaisa',
    label: 'Easypaisa',
    brandKeys: ['easypaisa', 'easy paisa'],
    senderAliases: ['easypaisa', 'easy paisa', 'telenor microfinance bank', 'tmfb'],
    packages: [
      'pk.com.telenor.phoenix',
      'pk.com.telenor.easypaisa',
    ],
  },
  {
    id: 'sadapay',
    label: 'SadaPay',
    brandKeys: ['sadapay', 'sada pay'],
    senderAliases: ['sadapay', 'sada pay'],
    packages: [
      'com.sadapay.app',
      'com.sadapay.android',
    ],
  },
  {
    id: 'nayapay',
    label: 'NayaPay',
    brandKeys: ['nayapay', 'naya pay'],
    senderAliases: ['nayapay', 'naya pay'],
    packages: ['com.nayapay.app'],
  },
  {
    id: 'zindigi',
    label: 'Zindigi',
    brandKeys: ['zindigi'],
    senderAliases: ['zindigi', 'zindigi by js bank'],
    packages: ['com.jsbl.zindigi'],
  },
  {
    id: 'konnect',
    label: 'Konnect by HBL',
    brandKeys: ['konnect', 'hbl konnect'],
    senderAliases: ['konnect', 'konnect by hbl', 'hbl konnect'],
    packages: ['com.hbl.konnect', 'com.hbl.konnect.agent'],
  },
  {
    id: 'upaisa',
    label: 'UPaisa',
    brandKeys: ['upaisa', 'u paisa'],
    senderAliases: ['upaisa', 'u paisa', 'u microfinance bank'],
    packages: ['com.upaisa.android', 'pk.com.ufone.upaisa', 'pk.upaisa.com'],
  },
  {
    id: 'hbl',
    label: 'HBL',
    brandKeys: ['hbl', 'habib bank'],
    senderAliases: ['hbl', 'hbl mobile', 'habib bank', 'habib bank limited'],
    packages: [
      'com.hbl.android.hblmobilebanking',
      'com.hbl.mobile',
      'com.konasl.hblmobile',
      'com.hbl.android.hblmobile',
    ],
  },
  {
    id: 'ubl',
    label: 'UBL',
    brandKeys: ['ubl', 'united bank'],
    senderAliases: ['ubl', 'ubl digital', 'united bank', 'united bank limited'],
    packages: [
      'app.com.brd',
      'com.ubl.digital',
      'com.ubl.digital.app',
    ],
  },
  {
    id: 'mcb',
    label: 'MCB',
    brandKeys: ['mcb', 'mcb live'],
    senderAliases: ['mcb', 'mcb live', 'mcb bank', 'muslim commercial bank'],
    packages: [
      'com.mcb.mcblive',
      'com.mcb.android',
    ],
  },
  {
    id: 'allied',
    label: 'Allied Bank',
    brandKeys: ['allied bank', 'allied', 'myabl', 'abl'],
    senderAliases: ['allied bank', 'allied bank limited', 'myabl', 'abl'],
    packages: [
      'com.ofss.digx.mobile.android.allied',
      'com.abl.myabl',
      'com.abl.mobilebanking',
    ],
  },
  {
    id: 'meezan',
    label: 'Meezan Bank',
    brandKeys: ['meezan bank', 'meezan'],
    senderAliases: ['meezan bank', 'meezan bank limited', 'meezan mobile', 'meezan'],
    packages: [
      'com.ofss.fcdb.mobile.android.phone.meezan',
      'com.ofss.fcdb.mobile.android.phone.meezan.launcher',
      'com.meezanbank.app',
      'com.meezan.mbanking',
      'org.meezan.android',
    ],
  },
  {
    id: 'alfalah',
    label: 'Bank Alfalah',
    brandKeys: ['bank alfalah', 'alfalah', 'alfa'],
    senderAliases: ['bank alfalah', 'alfalah', 'alfa'],
    packages: [
      'com.base.bankalfalah',
      'com.bankalfalah.alfa',
    ],
  },
  {
    id: 'habibmetro',
    label: 'Habib Metro',
    brandKeys: ['habib metro', 'habibmetropolitan', 'habib metro bank'],
    senderAliases: ['habibmetro', 'habib metro', 'habib metropolitan bank'],
    packages: [
      'com.habibmetro.insta',
      'com.habibmetro.mobile',
    ],
  },
  {
    id: 'bop',
    label: 'Bank of Punjab',
    brandKeys: ['bank of punjab', 'digibop', 'bop'],
    senderAliases: ['bank of punjab', 'digibop', 'bop'],
    packages: [
      'com.bop.digibop',
      'com.bop.mobile',
    ],
  },
  {
    id: 'nbp',
    label: 'National Bank',
    brandKeys: ['national bank', 'nbp'],
    senderAliases: ['national bank of pakistan', 'national bank', 'nbp digital', 'nbp'],
    packages: [
      'com.paysys.nbpdigital',
      'com.nbp.mobilebanking',
      'com.nbp.mobile',
    ],
  },
  {
    id: 'faysal',
    label: 'Faysal Bank',
    brandKeys: ['faysal bank', 'faysal', 'digibank'],
    senderAliases: ['faysal bank', 'faysal digibank', 'faysal'],
    packages: [
      'com.avanza.ambitwizfbl',
      'com.ibl.faysalbank',
      'com.faysalbank.android',
    ],
  },
  {
    id: 'askari',
    label: 'Askari Bank',
    brandKeys: ['askari bank', 'askari', 'akbl'],
    senderAliases: ['askari bank', 'askari digital', 'askari', 'akbl'],
    packages: [
      'com.askari.gb.askariapp',
      'com.akbl.digital',
      'com.askaribank.mobile',
    ],
  },
  {
    id: 'scb',
    label: 'Standard Chartered',
    brandKeys: ['standard chartered', 'stanchart', 'scb', 'sc mobile'],
    senderAliases: ['standard chartered', 'stanchart', 'sc mobile', 'scb'],
    packages: [
      'com.sc.mobile.pk',
      'com.scb.breezemobile',
    ],
  },
  {
    id: 'soneri',
    label: 'Soneri Bank',
    brandKeys: ['soneri bank', 'soneri'],
    senderAliases: ['soneri bank', 'soneri digital', 'soneri'],
    packages: [
      'com.p3.soneridigital',
      'com.soneri.digital',
      'com.soneribank.mobile',
    ],
  },
  {
    id: 'jsbank',
    label: 'JS Bank',
    brandKeys: ['js bank', 'jsbank', 'js mobile'],
    senderAliases: ['js bank', 'jsbank', 'js mobile'],
    packages: [
      'com.jsbl.jsmobile',
      'com.jsbl.mobile',
    ],
  },
  {
    id: 'dib',
    label: 'Dubai Islamic',
    brandKeys: ['dubai islamic bank', 'dubai islamic', 'dib'],
    senderAliases: ['dubai islamic bank', 'dubai islamic', 'dib pakistan', 'dib'],
    packages: [
      'com.dibp.mobilebanking',
      'com.dib.mobilebanking',
      'com.dibpak.mobile',
    ],
  },
  {
    id: 'bankislami',
    label: 'BankIslami',
    brandKeys: ['bankislami', 'bank islami'],
    senderAliases: ['bankislami', 'bank islami'],
    packages: [
      'com.bankislami.mobileapp',
      'com.bankislami.mobile',
    ],
  },
  {
    id: 'bml',
    label: 'BML (Bank Makramah Limited)',
    brandKeys: ['bml', 'bank makramah', 'makramah', 'summit bank', 'summit'],
    senderAliases: ['bank makramah', 'bank makramah limited', 'bml', 'summit bank'],
    packages: [
      'com.bankmakramah.mobile',
      'com.summitbank.mobile',
    ],
  },
  {
    id: 'fwbl',
    label: 'First Women Bank',
    brandKeys: ['first women bank', 'fwbl', 'women bank'],
    senderAliases: ['first women bank', 'fwbl'],
    packages: ['com.fwbl.mobile'],
  },
  {
    id: 'albaraka',
    label: 'Al Baraka',
    brandKeys: ['al baraka', 'albaraka'],
    senderAliases: ['al baraka bank', 'al baraka', 'albaraka'],
    packages: [
      'com.albaraka.pk.digital',
      'com.albaraka.mobile',
    ],
  },
];

export const ALL_KNOWN_BANK_PACKAGES: string[] = Array.from(
  new Set(CAPTURE_BANKS.flatMap((b) => b.packages.map((p) => p.toLowerCase())))
);

const BANK_BY_ID = new Map<string, CaptureBank>(CAPTURE_BANKS.map((b) => [b.id, b]));
const BANK_BY_PKG = new Map<string, CaptureBank>();
for (const bank of CAPTURE_BANKS) {
  for (const pkg of bank.packages) {
    BANK_BY_PKG.set(pkg.toLowerCase(), bank);
  }
}

export function findCaptureBankById(id: string | null | undefined): CaptureBank | undefined {
  if (!id) return undefined;
  return BANK_BY_ID.get(id.toLowerCase());
}

export function findCaptureBankByPackage(pkg: string | null | undefined): CaptureBank | undefined {
  if (!pkg) return undefined;
  return BANK_BY_PKG.get(pkg.trim().toLowerCase());
}

function escapeRe(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wordContains(haystack: string, phrase: string): boolean {
  const re = new RegExp(`(?:^|[^a-z0-9])${escapeRe(phrase)}(?:$|[^a-z0-9])`, 'i');
  return re.test(haystack);
}

export function findCaptureBankByAccountName(name: string): CaptureBank | undefined {
  const n = name.trim().toLowerCase();
  if (n.length < 2) return undefined;
  for (const bank of CAPTURE_BANKS) {
    if (bank.brandKeys.some((k) => n === k || wordContains(n, k))) {
      return bank;
    }
  }
  return undefined;
}
