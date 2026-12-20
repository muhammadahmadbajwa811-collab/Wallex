/**
 * Verified Android package, SMS short-code, and email sender registry for Pakistani banks
 * and digital wallets, plus supported SMS & Gmail notification source packages.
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
  /** Known SMS short codes / alphanumeric sender IDs used by this bank in Pakistan. */
  smsShortCodes: string[];
};

export const SMS_APP_PACKAGES: string[] = [
  'com.google.android.apps.messaging',
  'com.samsung.android.messaging',
  'com.android.mms',
  'com.miui.mms',
  'com.oplus.mms',
  'com.coloros.mms',
  'com.vivo.message',
  'com.transsion.mms',
  'com.oneplus.mms',
  'com.sonyericsson.conversations',
  'com.htc.sense.mms',
  'com.motorola.messaging',
];

export const GMAIL_APP_PACKAGES: string[] = [
  'com.google.android.gm',
  'com.google.android.gm.lite',
];

const SMS_PACKAGE_SET = new Set(SMS_APP_PACKAGES.map((p) => p.toLowerCase()));
const GMAIL_PACKAGE_SET = new Set(GMAIL_APP_PACKAGES.map((p) => p.toLowerCase()));

export function isSmsPackage(pkg: string | null | undefined, defaultSmsPkg?: string | null): boolean {
  if (!pkg) return false;
  const norm = pkg.trim().toLowerCase();
  if (SMS_PACKAGE_SET.has(norm)) return true;
  if (defaultSmsPkg && norm === defaultSmsPkg.trim().toLowerCase()) return true;
  return false;
}

export function isGmailPackage(pkg: string | null | undefined): boolean {
  if (!pkg) return false;
  return GMAIL_PACKAGE_SET.has(pkg.trim().toLowerCase());
}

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
    smsShortCodes: ['8558', 'jazzcash'],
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
    smsShortCodes: ['3737', 'easypaisa'],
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
    smsShortCodes: ['sadapay'],
  },
  {
    id: 'nayapay',
    label: 'NayaPay',
    brandKeys: ['nayapay', 'naya pay'],
    senderAliases: ['nayapay', 'naya pay'],
    packages: ['com.nayapay.app'],
    smsShortCodes: ['nayapay'],
  },
  {
    id: 'zindigi',
    label: 'Zindigi',
    brandKeys: ['zindigi'],
    senderAliases: ['zindigi', 'zindigi by js bank'],
    packages: ['com.jsbl.zindigi'],
    smsShortCodes: ['9066', 'zindigi'],
  },
  {
    id: 'konnect',
    label: 'Konnect by HBL',
    brandKeys: ['konnect', 'hbl konnect'],
    senderAliases: ['konnect', 'konnect by hbl', 'hbl konnect'],
    packages: ['com.hbl.konnect', 'com.hbl.konnect.agent'],
    smsShortCodes: ['konnect', '8425'],
  },
  {
    id: 'upaisa',
    label: 'UPaisa',
    brandKeys: ['upaisa', 'u paisa'],
    senderAliases: ['upaisa', 'u paisa', 'u microfinance bank'],
    packages: ['com.upaisa.android', 'pk.com.ufone.upaisa', 'pk.upaisa.com'],
    smsShortCodes: ['8181', 'upaisa'],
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
    smsShortCodes: ['4250', 'hbl'],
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
      'com.techlogix.mobilinkcustomer.ubl',
    ],
    smsShortCodes: ['8257', 'ubl'],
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
    smsShortCodes: ['8222', 'mcb'],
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
    smsShortCodes: ['8116', 'abl', 'allied'],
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
    smsShortCodes: ['9909', 'meezan'],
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
    smsShortCodes: ['2255', 'alfalah', 'alfa'],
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
    smsShortCodes: ['7227', 'habibmetro'],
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
    smsShortCodes: ['9009', 'bop', 'digibop'],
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
    smsShortCodes: ['9988', 'nbp'],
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
    smsShortCodes: ['8822', 'faysal', 'fbl'],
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
    smsShortCodes: ['9911', 'askari', 'akbl'],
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
    smsShortCodes: ['8080', 'scb', 'stanchart'],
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
    smsShortCodes: ['8727', 'soneri'],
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
    smsShortCodes: ['8627', 'jsbank', 'jsbl'],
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
    smsShortCodes: ['9237', 'dib'],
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
    smsShortCodes: ['8338', 'bankislami'],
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
    smsShortCodes: ['bml', 'makramah'],
  },
  {
    id: 'fwbl',
    label: 'First Women Bank',
    brandKeys: ['first women bank', 'fwbl', 'women bank'],
    senderAliases: ['first women bank', 'fwbl'],
    packages: ['com.fwbl.mobile'],
    smsShortCodes: ['fwbl'],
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
    smsShortCodes: ['albaraka'],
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

/**
 * Identify the owning bank for SMS and Gmail bank alerts using:
 *  1. Title / SMS short code / sender name (highest priority — avoids picking the counterparty's bank!)
 *  2. "your <Bank> A/C / account / card / wallet" phrasing inside body
 *  3. Bank aliases anywhere in body (longest alias match first)
 */
export function detectCaptureBankFromText(
  title: string | null | undefined,
  body: string | null | undefined
): CaptureBank | undefined {
  const cleanTitle = (title ?? '').trim();
  const cleanBody = (body ?? '').trim();

  // 1. Check SMS short codes & sender aliases in notification title first (most reliable for SMS & Gmail)
  if (cleanTitle) {
    for (const bank of CAPTURE_BANKS) {
      if (bank.smsShortCodes.some((code) => wordContains(cleanTitle, code))) {
        return bank;
      }
      if (bank.senderAliases.some((alias) => wordContains(cleanTitle, alias))) {
        return bank;
      }
    }
  }

  // 2. Check explicit "your <Bank> account / card / wallet" phrasing in body
  if (cleanBody) {
    const yourBankMatch = cleanBody.match(
      /\byour\s+([a-z][a-z\s]{1,24}?)\s+(?:a\/c|ac\b|account|card|debit|credit|wallet|app|digital)/i
    );
    if (yourBankMatch?.[1]) {
      const hit = findCaptureBankByAccountName(yourBankMatch[1]);
      if (hit) return hit;
    }

    // 3. Fallback: longest alias / short code match in body
    let bestBank: CaptureBank | undefined;
    let bestLen = 0;
    for (const bank of CAPTURE_BANKS) {
      const tokens = [...bank.senderAliases, ...bank.smsShortCodes];
      for (const tok of tokens) {
        if (tok.length <= bestLen) continue;
        if (wordContains(cleanBody, tok)) {
          bestLen = tok.length;
          bestBank = bank;
        }
      }
    }
    if (bestBank) return bestBank;
  }

  return undefined;
}
