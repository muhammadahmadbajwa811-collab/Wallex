import {
  detectCaptureBankFromText,
  findCaptureBankByAccountName,
  findCaptureBankByPackage,
  type CaptureBank,
} from '../../constants/bankPackages';
import { normalizeKeyword } from '../../constants/notificationKeywords';
import type {
  CaptureSourceChannel,
  ParsedDirection,
  ParsedNotification,
  PaymentRail,
} from './types';

export type { CaptureSourceChannel, ParsedDirection, ParsedNotification, PaymentRail };

export type ParseContext = {
  categoryKeywords: Record<string, string[]>;
  transferKeywords: string[];
  atmKeywords: string[];
  blockedKeywords: string[];
  packageName?: string | null;
  sourceChannel?: CaptureSourceChannel;
  title?: string | null;
  customBankLabel?: string | null;
  /** Optional list of user's own account names / bank labels for self-transfer detection. */
  ownAccountNames?: string[];
};

const regexCache = new Map<string, RegExp>();

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Word-boundary safe phrase matcher.
 * Prevents short keywords ("win", "pen", "pu", "nu", "rent", "cat", "dr")
 * from matching inside unrelated words ("withdrawing", "spent", "purchase", "current", "notification").
 */
export function matchWordPhrase(haystack: string, rawNeedle: string): boolean {
  const needle = normalizeKeyword(rawNeedle);
  if (!needle) return false;
  let re = regexCache.get(needle);
  if (!re) {
    const startsWord = /^[a-z0-9]/i.test(needle);
    const endsWord = /[a-z0-9]$/i.test(needle);
    const escaped = escapeRegex(needle).replace(/ +/g, '\\s+');
    const prefix = startsWord ? '(?:^|[^a-z0-9])' : '';
    const suffix = endsWord ? '(?:$|[^a-z0-9])' : '';
    re = new RegExp(`${prefix}${escaped}${suffix}`, 'i');
    if (regexCache.size > 4000) regexCache.clear();
    regexCache.set(needle, re);
  }
  return re.test(haystack);
}

export function longestWordMatch(haystack: string, keywords: string[]): string | null {
  let best: string | null = null;
  for (const k of keywords) {
    if (!k) continue;
    if (best && k.length <= best.length) continue;
    if (matchWordPhrase(haystack, k)) {
      best = k;
    }
  }
  return best;
}

type ExtractedFigure = {
  value: number;
  currency: string | null;
  index: number;
  endIndex: number;
  role: 'balance' | 'fee' | 'transaction' | 'unlabeled';
};

const BALANCE_LEFT_RE =
  /(?:avail(?:able)?|curr(?:ent)?|rem(?:aining)?|new|updated|closing|total|ledger|a\/c|account)?\s*(?:bal(?:ance)?\.?)\s*(?:is|of|:|-|was)?\s*$/i;
const BALANCE_RIGHT_RE = /^\s*(?:remaining|available|bal(?:ance)?)\b/i;

const FEE_LEFT_RE =
  /(?:bank\s*)?(?:fee|charges?|fed|wht|tax|gst|surcharge|commission|duty)\s*(?:is|of|:|-)?\s*$/i;
const FEE_RIGHT_RE = /^\s*(?:fee|charges?|fed|wht|tax|gst)\b/i;

const TX_VERB_LEFT_RE =
  /\b(?:debited|credited|deducted|charged|spent|paid|sent|received|withdrawn|transferred|transfer|purchase(?:d)?|payment|bill\s+payment|cash\s*out|deposit(?:ed)?|refund(?:ed)?|cashback|amount|amt|dr|cr)\b(?:\s+(?:of|with|by|for|is|:|-))?\s*$/i;
const TX_VERB_RIGHT_RE =
  /^\s*(?:has\s+been\s+|was\s+|is\s+)?(?:debited|credited|deducted|charged|spent|paid|sent|received|withdrawn|transferred|dr\b|cr\b)/i;

/** Non-money ID prefixes (only reject numbers WITHOUT an explicit currency symbol). */
const NO_CURRENCY_ID_LEFT_RE =
  /\b(?:otp|pin|code|ref(?:erence)?|tid|tx\s*id|trx\s*id|stan|rrn|iban|a\/c|account|card|ending|xxxx|no\.?)\s*(?:no\.?|#|is|:|-|\*)?\s*$/i;

/** Marketing/promotional amount cues (reject even when prefixed by Rs/PKR). */
const PROMO_AMOUNT_LEFT_RE =
  /\b(?:up\s+to|worth|win|prize|save\s+up\s+to|get\s+up\s+to|avail\s+up\s+to|bonus\s+up\s+to|limit\s+of|max(?:imum)?\s+(?:discount|cashback)\s+of)\s*(?:is|of|:|-)?\s*$/i;

/** Supports both Western (1,250,000.50) and South Asian lakh/crore (1,50,000.00) comma grouping. */
const NUM_PATTERN = '(?:[0-9]{1,3}(?:,[0-9]{2,3})+|[0-9]+)(?:\\.[0-9]{1,2})?';

function normalizeCurrencyCode(raw: string | undefined): string | null {
  if (!raw) return null;
  const c = raw.trim().toUpperCase().replace(/\.$/, '');
  if (c === 'RS' || c === 'PKR' || raw.includes('روپے')) return 'PKR';
  if (c === '$' || c === 'USD') return 'USD';
  if (c === '€' || c === 'EUR') return 'EUR';
  if (c === '£' || c === 'GBP') return 'GBP';
  if (c === 'AED') return 'AED';
  if (c === 'SAR') return 'SAR';
  if (c === '₹' || c === 'INR') return 'INR';
  return c || null;
}

function parseNumberString(raw: string): number | null {
  const clean = raw.replace(/,/g, '').trim();
  if (!clean) return null;
  const n = Number(clean);
  if (!Number.isFinite(n) || n <= 0 || n >= 1e12) return null;
  return Math.round(n * 100) / 100;
}

function clauseBefore(text: string, index: number): string {
  const start = Math.max(0, index - 56);
  const slice = text.slice(start, index);
  const hard = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf(';'), slice.lastIndexOf('|'));
  let afterHard = hard >= 0 ? slice.slice(hard + 1) : slice;
  const sentenceSplit = afterHard.search(/(?<!\b(?:bal|rs|amt|no|dr|cr|ac|ref|est|approx))\.\s+(?=\S)/i);
  if (sentenceSplit >= 0) {
    const parts = afterHard.split(/(?<!\b(?:bal|rs|amt|no|dr|cr|ac|ref|est|approx))\.\s+/i);
    afterHard = parts[parts.length - 1] ?? afterHard;
  }
  return afterHard;
}

function clauseAfter(text: string, endIndex: number): string {
  const slice = text.slice(endIndex, Math.min(text.length, endIndex + 36));
  const boundary = slice.search(/[\n;|]|\.\s/);
  return boundary >= 0 ? slice.slice(0, boundary) : slice;
}

/**
 * Extract transaction reference / TID / Tx ID / Ref / RRN / STAN for zero-duplicate
 * cross-channel matching across Bank App, SMS, and Gmail.
 */
export function extractTransactionRef(text: string): string | null {
  const patterns = [
    /\b(?:tx\s*id|trx\s*id|transaction\s*(?:id|no\.?|ref(?:erence)?)|tid|rrn|stan|auth(?:\s*code)?)(?:\s*(?:no\.?|#))?\s*(?:is|:|-|#)?\s*([A-Z0-9][A-Z0-9-]{4,24})\b/i,
    /\bref(?:erence)?(?:\s*(?:no\.?|#|id))?\s*(?:is|:|-|#)?\s*([A-Z0-9][A-Z0-9-]{5,24})\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    const raw = m?.[1]?.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!raw || raw.length < 6 || raw.length > 24) continue;
    // Must contain at least 3 digits so English words like "NUMBER" are never treated as a TID.
    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 3) return raw;
  }
  return null;
}

export function extractMoneyFigures(text: string): {
  amount: number | null;
  reportedBalance: number | null;
  feeAmount: number | null;
  currency: string | null;
  isStandaloneFee: boolean;
} {
  const candidates: ExtractedFigure[] = [];
  const seenSpans: [number, number][] = [];

  const overlaps = (start: number, end: number) =>
    seenSpans.some(([s, e]) => start < e && end > s);

  const pushMatch = (
    fullMatch: RegExpExecArray,
    numGroup: string,
    currencyToken: string | undefined,
    forceTx = false
  ) => {
    const start = fullMatch.index;
    const end = start + fullMatch[0].length;
    if (overlaps(start, end)) return;
    const value = parseNumberString(numGroup);
    if (value == null) return;

    const left = clauseBefore(text, start);
    const right = clauseAfter(text, end);

    if (PROMO_AMOUNT_LEFT_RE.test(left)) return;
    if (!currencyToken && NO_CURRENCY_ID_LEFT_RE.test(left)) return;

    let role: ExtractedFigure['role'] = 'unlabeled';
    if (BALANCE_LEFT_RE.test(left) || BALANCE_RIGHT_RE.test(right)) {
      role = 'balance';
    } else if (FEE_LEFT_RE.test(left) || FEE_RIGHT_RE.test(right)) {
      role = 'fee';
    } else if (forceTx || TX_VERB_LEFT_RE.test(left) || TX_VERB_RIGHT_RE.test(right)) {
      role = 'transaction';
    }

    seenSpans.push([start, end]);
    candidates.push({
      value,
      currency: normalizeCurrencyCode(currencyToken),
      index: start,
      endIndex: end,
      role,
    });
  };

  // 1. Prefix currency: PKR 1,250.50 / Rs. 500/- / USD 12.99 / $10 / روپے 500 / Rs 1,50,000
  const prefixRe = new RegExp(
    `(?:^|[^a-z0-9])(PKR|Rs\\.?|USD|\\$|EUR|€|GBP|£|AED|SAR|INR|₹|روپے)\\s*[:\\-]?\\s*(${NUM_PATTERN})(?:\\s*\\/-)?`,
    'gi'
  );
  let m: RegExpExecArray | null;
  while ((m = prefixRe.exec(text)) !== null) {
    pushMatch(m, m[2]!, m[1]);
  }

  // 2. Suffix currency: 1,250.50 PKR / 500/- Rs. / 2,000 روپے
  const suffixRe = new RegExp(
    `(?:^|[^a-z0-9])(${NUM_PATTERN})(?:\\s*\\/-)?\\s*(PKR|Rs\\.?|USD|EUR|GBP|AED|SAR|INR|روپے)(?=$|[^a-z0-9])`,
    'gi'
  );
  while ((m = suffixRe.exec(text)) !== null) {
    pushMatch(m, m[1]!, m[2]);
  }

  // 3. Fallback verb-adjacent number when currency token was omitted (e.g. "debited 500 from...")
  if (candidates.length === 0) {
    const verbRe = new RegExp(
      `\\b(?:debited|credited|withdrawn|spent|paid|received|sent|transferred|deducted|charged)\\s+(?:of\\s+|with\\s+|amount\\s+)?(${NUM_PATTERN})\\b`,
      'gi'
    );
    while ((m = verbRe.exec(text)) !== null) {
      pushMatch(m, m[1]!, undefined, true);
    }
  }

  candidates.sort((a, b) => a.index - b.index);

  const txCandidates = candidates.filter((c) => c.role === 'transaction');
  const unlabeled = candidates.filter((c) => c.role === 'unlabeled');
  const balances = candidates.filter((c) => c.role === 'balance');
  const fees = candidates.filter((c) => c.role === 'fee');

  let chosenTx = txCandidates[0] ?? unlabeled[0] ?? null;
  const reportedBalance = balances[0]?.value ?? null;
  let isStandaloneFee = false;

  // Standalone fee/WHT/SMS-charge alert (e.g. "WHT of PKR 25 deducted from your account").
  if (!chosenTx && fees.length > 0 && /\b(?:debited|deducted|charged|paid)\b/i.test(text)) {
    chosenTx = fees[0]!;
    isStandaloneFee = true;
  }

  let feeAmount: number | null = null;
  if (!isStandaloneFee && fees.length > 0) {
    const sum = Math.round(fees.reduce((acc, f) => acc + f.value, 0) * 100) / 100;
    if (sum > 0 && (!chosenTx || sum < chosenTx.value)) {
      feeAmount = sum;
    }
  }

  return {
    amount: chosenTx?.value ?? null,
    reportedBalance,
    feeAmount,
    currency: chosenTx?.currency ?? balances[0]?.currency ?? null,
    isStandaloneFee,
  };
}

/** Convenience wrapper returning only the primary transaction amount. */
export function extractAmount(text: string): number | null {
  return extractMoneyFigures(text).amount;
}

/** Past-tense / executed transaction verbs (distinguishes real transactions from promos). */
const EXECUTED_TX_VERB_RE =
  /\b(?:debited|credited|deducted|charged|spent|paid|sent|received|withdrawn|withdrew|transferred|purchased|deposited|refunded|cash\s*out|dr\b|cr\b)\b/i;

/** Promotional / marketing / onboarding cues when no executed transaction occurred. */
const PROMO_CUE_RE =
  /\b(?:discount|offer|cashback|voucher|promo|promotion|flat\s+\d+%|up\s+to\s+\d+%|off\s+on|enjoy|unlock|activate|order\s+your|card\s+is\s+live|takes\s+\d+\s+(?:sec|second|min|minute)|splitting\s+a\s+meal|apply\s+now|shop\s+now|refer|invite|win\s+|free\s+delivery|zero\s+fee|earn\s+up\s+to|limited\s+time|get\s+started|complete\s+your)\b/i;

const STRONG_INCOME_RE =
  /\b(?:you\s+(?:have\s+)?received|(?:sent|transferred|paid)\s+you\b|credited(?:\s+to|\s+into|\s+in|\s+with)?|received\s+(?:from|in|into|pkr|rs\.?|usd|eur|gbp|aed)|deposited(?:\s+in|\s+into|\s+to)?|transferred\s+(?:in)?to\s+your\s+(?:account|a\/c|wallet|bank)|incoming\s+(?:transfer|payment|funds)|money\s+received|funds\s+received|credit\s+alert|salary\s+credit(?:ed)?|refund(?:ed)?|cashback\s+(?:received|credited)|(?:pkr|rs\.?)\s*[0-9,.]+\s*cr\b|cr\s*(?:pkr|rs\.?)|money\s+in)\b/i;

const STRONG_EXPENSE_RE =
  /\b(?:you\s+(?:have\s+)?(?:sent|paid|spent|transferred|withdrew|purchased)|debited(?:\s+from|\s+with)?|deducted(?:\s+from)?|charged\s+(?:on|to|from)|spent\s+(?:at|on)|paid\s+(?:to|at|for)|withdrawn(?:\s+from)?|cash\s*out|purchase\s+(?:of|at)|debit\s+alert|bill\s+payment|money\s+sent|sent\s+(?:pkr|rs\.?|usd|eur|gbp|aed)|(?:pkr|rs\.?)\s*[0-9,.]+\s*dr\b|dr\s*(?:pkr|rs\.?)|outgoing|payment\s+to|transferred(?:[^\n;]{0,48}?)\s+to\s+(?!your\s+(?:account|a\/c|wallet|bank)))\b/i;

const GENERIC_EXPENSE_RE = /\b(?:spent|paid|debited|deducted|withdrawn|purchase|sent|charged)\b/i;
const GENERIC_INCOME_RE = /\b(?:credited|received|deposited|refund|salary|cashback)\b/i;

function inferDirection(text: string): ParsedDirection {
  const expStrong = STRONG_EXPENSE_RE.exec(text);
  const incStrong = STRONG_INCOME_RE.exec(text);

  if (expStrong && incStrong) {
    return expStrong.index <= incStrong.index ? 'expense' : 'income';
  }
  if (incStrong) return 'income';
  if (expStrong) return 'expense';

  const expGen = GENERIC_EXPENSE_RE.exec(text);
  const incGen = GENERIC_INCOME_RE.exec(text);
  if (expGen && incGen) {
    return expGen.index <= incGen.index ? 'expense' : 'income';
  }
  if (incGen) return 'income';
  if (expGen) return 'expense';

  if (/\b(?:transfer|ibft|raast)\b/i.test(text)) return 'transfer';
  if (/\b(?:atm|cash\s+withdrawal|wdl)\b/i.test(text)) return 'atm';
  return 'unknown';
}

function inferRail(text: string, bank: CaptureBank | undefined, atmHit: string | null): PaymentRail {
  if (atmHit || /\b(?:atm|cash\s+withdrawal|wdl|1link\s+atm)\b/i.test(text)) return 'atm';
  if (/\braast\b/i.test(text)) return 'raast';
  if (/\bibft\b/i.test(text)) return 'ibft';
  if (
    /\b(?:visa|mastercard|paypak|debit\s+card|credit\s+card|pos|card\s+ending|\*{2,4}\d{4})\b/i.test(
      text
    )
  ) {
    return 'card';
  }
  if (
    bank &&
    (bank.id === 'jazzcash' ||
      bank.id === 'easypaisa' ||
      bank.id === 'sadapay' ||
      bank.id === 'nayapay' ||
      bank.id === 'zindigi' ||
      bank.id === 'konnect' ||
      bank.id === 'upaisa')
  ) {
    return 'wallet';
  }
  if (bank) return 'bank';
  return 'unknown';
}

/** Strip bank sender aliases & balance clauses so bank names don't hijack category keywords. */
function stripNoiseForCategory(rawText: string, bank: CaptureBank | undefined): string {
  let clean = rawText;
  clean = clean.replace(
    /(?:avail(?:able)?|curr(?:ent)?|rem(?:aining)?|new|updated|closing|account|a\/c)?\s*bal(?:ance)?\s*(?:is|of|:|-)?\s*(?:PKR|Rs\.?|USD|\$|EUR|GBP|AED)?\s*[0-9,]+(?:\.[0-9]{1,2})?(?:\s*(?:PKR|Rs\.?|\/-))?/gi,
    ' '
  );
  if (bank) {
    const aliases = [...bank.senderAliases].sort((a, b) => b.length - a.length);
    for (const alias of aliases) {
      const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(alias)}(?:$|[^a-z0-9])`, 'gi');
      clean = clean.replace(re, ' ');
    }
  }
  return clean;
}

/** Generic non-name words that MUST NEVER become sender/receiver counterparty_name. */
const INVALID_COUNTERPARTY_RE =
  /^(?:(?:your|my|the|an?|our|this)\s+(?:account|a\/c|ac|wallet|card|bank|bank\s+account|savings\s+account|current\s+account|raast\s+id|iban|number|mobile|app)|your|my|the|an?|our|this|account|a\/c|ac|card|debit\s+card|credit\s+card|savings|current|pk\d[\da-z]*|rs\.?|pkr|usd|eur|gbp|aed|\d+|received|received\s+from|sent|sent\s+to|paid|paid\s+to|spent|spent\s+at|transfer|transfer\s+to|transfer\s+from|transferred|raast|raast\s+id|ibft|ibft-\d|p2p|rtp|atm|iban|bank|wallet|payment|funds|money|credited|debited|transaction|cashback|salary|bill|bill\s+payment|cash\s+out|cash\s+withdrawal|withdrawal|deposit|online|pos|merchant|customer|dear\s+customer|alert|credit\s+alert|debit\s+alert|unknown|n\/a)$/i;

function smartTitleCaseName(raw: string): string {
  const words = raw.split(/\s+/).filter(Boolean);
  const allUpper = raw === raw.toUpperCase() && /[A-Z]/.test(raw);
  if (!allUpper) return words.join(' ');
  if (words.length === 1 && words[0]!.length <= 4) return words[0]!;
  return words
    .map((w) => {
      // Keep single/two-letter initials uppercase (e.g. "M.", "S.M.", "PK")
      if (/^[A-Z]{1,2}\.?$/.test(w)) return w;
      // Handle hyphenated names like "AL-FATAH" -> "Al-Fatah"
      if (w.includes('-')) {
        return w
          .split('-')
          .map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : ''))
          .join('-');
      }
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');
}

function cleanCounterpartyCandidate(
  raw: string,
  ownBank: CaptureBank | undefined
): { name: string | null; bankName: string | null } {
  let s = raw.replace(/\s+/g, ' ').trim();
  let bankName: string | null = null;

  // Case 1: Phone/account comes BEFORE parenthesized real name, e.g. "0300-1234567 (Zainab Bibi)"
  const phoneThenParen = s.match(/^(?:\+?92|0)?3\d{2}[-\s]?\d{7}\s*\(([^()]{2,44})\)/);
  if (phoneThenParen?.[1]) {
    s = phoneThenParen[1].trim();
  }

  // Case 2: Inspect parenthesized suffix like "Sara Tariq (NayaPay)" or "MUHAMMAD AHMAD (03001234567)"
  const parenMatch = s.match(/\(([^()]{2,36})\)\s*$/);
  if (parenMatch?.[1]) {
    const inside = parenMatch[1].trim();
    const matchedBank = findCaptureBankByAccountName(inside);
    if (matchedBank) {
      bankName = matchedBank.label;
    }
    // Strip parenthesized bank, phone number, or masked account from the name
    if (matchedBank || /^(?:\+?\d[\d\s\-*]{4,}|[a-z]*\*+\d*)$/i.test(inside)) {
      s = s.slice(0, parenMatch.index).trim();
    }
  }

  // Case 3: Possessive bank/wallet suffix: "Hamza Malik's NayaPay" / "Ali's JazzCash account"
  const possessive = s.match(/^(.+?)(?:'s|’s)\s+([A-Za-z][A-Za-z\s]{1,24})$/i);
  if (possessive?.[1] && possessive[2]) {
    const tailBank = findCaptureBankByAccountName(
      possessive[2].replace(/\b(?:account|a\/c|wallet|bank)\b/gi, '').trim()
    );
    if (tailBank) {
      bankName = bankName ?? tailBank.label;
      s = possessive[1].trim();
    } else if (/^(?:account|a\/c|wallet|bank|raast)$/i.test(possessive[2].trim())) {
      s = possessive[1].trim();
    }
  }

  // Case 4: Trailing delimiter + bank name, e.g. "Ali Khan - HBL" or "Sara Ahmed / Meezan Bank"
  const delimBank = s.match(/^(.+?)\s*[-–—/|]\s*([A-Za-z][A-Za-z\s]{1,24})$/);
  if (delimBank?.[1] && delimBank[2]) {
    const tailBank = findCaptureBankByAccountName(delimBank[2].trim());
    if (tailBank) {
      bankName = bankName ?? tailBank.label;
      s = delimBank[1].trim();
    }
  }

  // Remove leading honorifics / articles / labels
  s = s
    .replace(/^(?:mr\.?|mrs\.?|ms\.?|miss|dr\.?|the|a\/c\s*title|account\s*title|a\/c|account)\s+/i, '')
    .trim();

  // Strip trailing Pakistani mobile numbers (03XXXXXXXXX, +923XXXXXXXXX, 923XXXXXXXXX)
  s = s.replace(/\s+(?:\+?92|0)?3\d{2}[-\s]?\d{7}\b.*$/i, '').trim();

  // Strip trailing IBANs (PK12MEZN0000...)
  s = s.replace(/\s+PK\d{2}[A-Z0-9]{6,}$/i, '').trim();

  // Strip trailing masked tokens like "IAA*", "****4125", "*4125", "XXXX1234", "A/C *4125"
  for (let i = 0; i < 2; i += 1) {
    s = s.replace(/\s+(?:a\/c|ac|account|iban|card)?\s*[a-z0-9]*\*+[a-z0-9]*$/i, '').trim();
    s = s.replace(/\s+(?:xxxx|x{3,})\d*$/i, '').trim();
  }

  // Strip trailing standalone bank/account words if name has other words before them
  s = s.replace(/\s+(?:account|a\/c|wallet|raast\s*id|ibft)$/i, '').trim();

  // Strip trailing POS country code "PK" (e.g., "AL-FATAH SUPERMARKET LAHORE PK")
  s = s.replace(/\s+PK$/i, '').trim();

  // Strip trailing digits-only account fragments ("MAHA AAMIR 4125" -> "MAHA AAMIR")
  if (/[a-z]/i.test(s)) {
    s = s.replace(/\s+\d{3,}$/g, '').trim();
  }

  // Clean stray boundary punctuation (preserve single-letter initials ending in dot only when internal)
  s = s.replace(/^[\s\-–—:|,.*#]+/g, '').trim();
  s = s.replace(/[\s\-–—:|,*#]+$/g, '').trim();
  if (s.endsWith('.') && !/\b[A-Z]\.$/.test(s)) {
    s = s.replace(/\.+$/, '').trim();
  }

  if (s.length < 2 || s.length > 48) return { name: null, bankName };
  if (INVALID_COUNTERPARTY_RE.test(s)) return { name: null, bankName };
  if (/^\d[\d\s\-*+]+$/.test(s)) return { name: null, bankName };

  // Never let the user's OWN sending bank brand stand alone as counterparty name (e.g. "UBL" or "JazzCash")
  if (ownBank) {
    const lower = s.toLowerCase();
    if (
      lower === ownBank.label.toLowerCase() ||
      ownBank.senderAliases.some((a) => a.toLowerCase() === lower)
    ) {
      return { name: null, bankName };
    }
  }

  return { name: smartTitleCaseName(s), bankName };
}

/**
 * Direction-aware sender / receiver / merchant extractor supporting Pakistani Bank Apps,
 * SMS alerts, and Gmail bank notifications.
 */
function extractCounterparty(
  rawText: string,
  ownBank: CaptureBank | undefined,
  direction: ParsedDirection
): { name: string | null; bankName: string | null } {
  // Remove balance sentences so "Available balance: Rs..." never pollutes names,
  // while keeping bank/counterparty names intact.
  const text = rawText
    .replace(
      /(?:avail(?:able)?|curr(?:ent)?|rem(?:aining)?|new|updated|closing|account|a\/c)?\s*bal(?:ance)?\s*(?:is|of|:|-)?\s*(?:PKR|Rs\.?|USD|\$|EUR|GBP|AED)?\s*[0-9,]+(?:\.[0-9]{1,2})?(?:\s*(?:PKR|Rs\.?|\/-))?/gi,
      ' '
    )
    .replace(/\r/g, '\n');

  const optAmt =
    `(?:\\s+(?:money|funds|payment|amount|of|an?|with|(?:PKR|Rs\\.?|USD|\\$|EUR|GBP|AED)\\s*${NUM_PATTERN}(?:\\s*\\/-)?|${NUM_PATTERN}\\s*(?:PKR|Rs\\.?)))*`;

  // Stop BEFORE metadata/date/account clauses or true sentence ends — NEVER chop initials like "M. Ahmad"!
  const stopLookahead =
    '(?=\\s+(?:in(?:to)?\\s+your|to\\s+your|from\\s+your|in\\s+(?:a\\/c|ac\\b|account)|into\\s+(?:a\\/c|ac\\b|account)|on\\s+\\d|on\\s+(?:card|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\\b|for\\s+(?:info|details|queries|more)|via\\s+|using\\s+|through\\s+|dated\\s+|ref(?:erence)?\\b|tid\\b|tx\\s*id|trx\\s*id|stan\\b|rrn\\b|fee\\b|charges\\b|avail\\b|bal\\b|a\\/c\\s*\\*|ac\\s*#|iban\\b|at\\s+\\d|of\\s+(?:PKR|Rs\\.?|USD|\\$))|\\.(?:\\s+(?:on|via|in|into|for|at|tx|tid|trx|ref|avail|bal|your|thank|call|if|please|date|time|fee)\\b|\\s*$)|\\s*[\\n;,|]|$)';

  // Allow letters, digits, spaces, apostrophes, hyphens, dots (for "M. Ahmad"), &, /, *, and parenthesized phone/bank
  const nameGroup = "([A-Za-z0-9][A-Za-z0-9 &'’._/*+()-]{1,60}?)";

  const labeledIncoming: RegExp[] = [
    new RegExp(
      `(?:^|[\\n;|])\\s*(?:sender(?:\\s+name)?|remitter|from\\s+(?:a\\/c|account)?\\s*title|received\\s+from|from)\\s*[:\\-]\\s*${nameGroup}${stopLookahead}`,
      'im'
    ),
  ];

  const labeledOutgoing: RegExp[] = [
    new RegExp(
      `(?:^|[\\n;|])\\s*(?:beneficiary(?:\\s+name)?|receiver(?:\\s+name)?|recipient(?:\\s+name)?|merchant(?:\\s+name)?|payee|to\\s+(?:a\\/c|account)?\\s*title|paid\\s+to|sent\\s+to|to)\\s*[:\\-]\\s*${nameGroup}${stopLookahead}`,
      'im'
    ),
  ];

  const incomingPatterns: RegExp[] = [
    // Subject-first (single line only — never cross newline from title): "Muhammad Usman sent you Rs. 2,500"
    /(?:^|\n)[ \t]*([A-Z][A-Za-z.'’-]{1,22}(?:[ \t]+[A-Z][A-Za-z.'’-]{1,22}){0,3})[ \t]+(?:has[ \t]+)?(?:sent|transferred|paid)[ \t]+you\b/,
    // "PKR 1,000 received from MAHA AAMIR IAA* in your UBL A/C *4125"
    new RegExp(`\\breceived${optAmt}\\s+from\\s+${nameGroup}${stopLookahead}`, 'i'),
    // "A/C *4125 credited with PKR 15,000.00 by MUHAMMAD SALMAN KHAN via Raast"
    new RegExp(`\\bcredited(?:[^\\n;]{0,52}?)\\s+(?:from|by)\\s+${nameGroup}${stopLookahead}`, 'i'),
    // "PKR 2,000 transferred to your account from Usman Tariq"
    new RegExp(`\\btransfer(?:red)?(?:[^\\n;]{0,52}?)\\s+from\\s+${nameGroup}${stopLookahead}`, 'i'),
    // "Deposited by Ali Raza"
    new RegExp(`\\bdeposited(?:[^\\n;]{0,44}?)\\s+(?:by|from)\\s+${nameGroup}${stopLookahead}`, 'i'),
    // Generic incoming "from <NAME>"
    new RegExp(`\\bfrom\\s+${nameGroup}${stopLookahead}`, 'i'),
  ];

  const outgoingPatterns: RegExp[] = [
    // "You spent PKR 1,450 at Foodpanda" / "POS Purchase of PKR 3,200 at AL-FATAH SUPERMARKET"
    new RegExp(
      `\\b(?:spent|paid|purchase(?:d)?|pos(?:\\s+purchase)?|charged|billed)${optAmt}\\s+(?:at|to|towards|in\\s+favou?r\\s+of)\\s+${nameGroup}${stopLookahead}`,
      'i'
    ),
    // "Transferred Rs. 2,000 from Savings to Ali Khan" / "You sent Rs. 1,000 to Bilal Ahmed"
    new RegExp(
      `\\b(?:sent|transferred|transfer|payment)${optAmt}(?:\\s+from\\s+[^\\n;]{1,36}?)?\\s+(?:to|towards|in\\s+favou?r\\s+of)\\s+${nameGroup}${stopLookahead}`,
      'i'
    ),
    // "A/C *4125 debited with PKR 4,500.00 towards / to / at HASSAN RAZA"
    new RegExp(
      `\\bdebited(?:[^\\n;]{0,52}?)\\s+(?:to|at|towards|in\\s+favou?r\\s+of|for)\\s+${nameGroup}${stopLookahead}`,
      'i'
    ),
    // Title-cased merchant after "at": "at KFC Pakistan"
    new RegExp(`\\bat\\s+([A-Z][A-Za-z0-9 &'’._-]{2,42})${stopLookahead}`),
  ];

  const orderedPatterns: RegExp[] =
    direction === 'income'
      ? [...labeledIncoming, ...incomingPatterns]
      : direction === 'expense' || direction === 'transfer'
        ? [...labeledOutgoing, ...outgoingPatterns]
        : [...labeledIncoming, ...labeledOutgoing, ...incomingPatterns, ...outgoingPatterns];

  for (const re of orderedPatterns) {
    const m = text.match(re);
    const rawCandidate = m?.[1];
    if (!rawCandidate) continue;
    const cleaned = cleanCounterpartyCandidate(rawCandidate, ownBank);
    if (cleaned.name) return cleaned;
  }

  return { name: null, bankName: null };
}

const GENERIC_CATEGORY_KW_RE =
  /^(?:bill\s+payment|utility\s+bill|mobile\s+load|recharge|subscription|subscriptions|subscribed|auto\s+renew|auto-renew|salary|payroll|wage|cashback|donation|charity|tuition|school\s+fee|college\s+fee|exam\s+fee|rent\s+payment|house\s+rent|shop\s+rent|fuel|petrol|restaurant|cafe|pharmacy|hospital|clinic|doctor|supermarket|grocery|personal\s+transfer|friends|family)$/i;

export function parseBankNotification(body: string, ctx: ParseContext): ParsedNotification {
  const title = ctx.title?.trim() || '';
  const bodyTrim = body.trim();
  const rawText = [title, bodyTrim].filter(Boolean).join('\n').trim();
  const hay = normalizeKeyword(rawText);
  const reasons: string[] = [];
  const sourceChannel: CaptureSourceChannel = ctx.sourceChannel ?? 'bank_app';

  // Resolve owning bank: by Android package for bank apps, or by SMS short code / title / body for SMS & Gmail.
  const bankByPkg = ctx.packageName ? findCaptureBankByPackage(ctx.packageName) : undefined;
  const bank = bankByPkg ?? detectCaptureBankFromText(title, bodyTrim);
  const bankLabel = bank?.label ?? ctx.customBankLabel ?? null;

  const txRef = extractTransactionRef(rawText);

  // 1. Hard-blocked check (word-boundary safe)
  const blockedHit = longestWordMatch(hay, ctx.blockedKeywords);
  if (blockedHit) {
    return {
      amount: null,
      reportedBalance: null,
      feeAmount: null,
      currency: null,
      direction: 'unknown',
      rail: 'unknown',
      category: 'Other',
      merchantHint: null,
      counterpartyBank: null,
      txRef,
      bankId: bank?.id ?? null,
      bankLabel,
      sourceChannel,
      confidence: 0,
      blocked: true,
      blockReason: blockedHit,
      reasons: [`Blocked by keyword "${blockedHit}"`],
      rawText,
    };
  }

  // 2. Context-aware amount, balance, and fee extraction
  const money = extractMoneyFigures(rawText);
  const hasExecutedVerb = EXECUTED_TX_VERB_RE.test(rawText);

  // 2b. Promotional / marketing notification guard:
  // Blocks promo/discount/onboarding alerts when there is no executed transaction verb + amount.
  if (PROMO_CUE_RE.test(rawText) && (!hasExecutedVerb || money.amount == null)) {
    return {
      amount: null,
      reportedBalance: money.reportedBalance,
      feeAmount: null,
      currency: null,
      direction: 'unknown',
      rail: 'unknown',
      category: 'Other',
      merchantHint: null,
      counterpartyBank: null,
      txRef,
      bankId: bank?.id ?? null,
      bankLabel,
      sourceChannel,
      confidence: 0,
      blocked: true,
      blockReason: 'promotional notification',
      reasons: ['Ignored promotional / marketing message'],
      rawText,
    };
  }

  // 2c. Extra strict gate for SMS & Gmail: must clearly look like a bank/card transaction
  // (never accidentally capture personal chats like "send me Rs 500 please").
  if (sourceChannel === 'sms' || sourceChannel === 'gmail') {
    const hasBankStructure =
      Boolean(bank) ||
      /\b(?:a\/c|iban|raast|ibft|1link|debit\s+card|credit\s+card|bank\s+account|tx\s*id|tid|trx\s*id|stan|rrn)\b/i.test(
        rawText
      );
    if (!hasBankStructure || !hasExecutedVerb || money.amount == null) {
      return {
        amount: null,
        reportedBalance: money.reportedBalance,
        feeAmount: null,
        currency: null,
        direction: 'unknown',
        rail: 'unknown',
        category: 'Other',
        merchantHint: null,
        counterpartyBank: null,
        txRef,
        bankId: bank?.id ?? null,
        bankLabel,
        sourceChannel,
        confidence: 0,
        blocked: false,
        reasons: [`Ignored non-bank ${sourceChannel.toUpperCase()} message`],
        rawText,
      };
    }
  }

  if (money.amount != null) {
    reasons.push(`Amount: ${money.currency ?? ''} ${money.amount}`.trim());
  }
  if (money.reportedBalance != null) {
    reasons.push(`Balance ignored: ${money.reportedBalance}`);
  }
  if (money.feeAmount != null) {
    reasons.push(`Fee detected: ${money.feeAmount}`);
  }
  if (txRef) {
    reasons.push(`Ref: ${txRef}`);
  }

  // 3. Direction & rail
  let direction = inferDirection(rawText);
  const strippedText = stripNoiseForCategory(rawText, bank);
  const strippedHay = normalizeKeyword(strippedText);

  const atmHit = longestWordMatch(strippedHay, ctx.atmKeywords);
  const transferHit = longestWordMatch(strippedHay, ctx.transferKeywords);
  const rail = inferRail(rawText, bank, atmHit);

  if (bankLabel) reasons.push(`Bank: ${bankLabel}`);
  if (sourceChannel !== 'bank_app') reasons.push(`Source: ${sourceChannel.toUpperCase()}`);
  if (rail !== 'unknown') reasons.push(`Rail: ${rail.toUpperCase()}`);

  // 4. Category keyword match (runs on bank-stripped text so Raast/IBFT merchants keep their category!)
  let bestCat: string | null = null;
  let bestKw: string | null = null;
  for (const [cat, list] of Object.entries(ctx.categoryKeywords)) {
    const hit = longestWordMatch(strippedHay, list);
    if (!hit) continue;
    if (!bestKw || hit.length > bestKw.length) {
      bestKw = hit;
      bestCat = cat;
    }
  }

  const counterparty = extractCounterparty(rawText, bank, direction);
  let category = 'Other';
  let merchantHint: string | null = counterparty.name;
  const counterpartyBank: string | null = counterparty.bankName;

  if (money.isStandaloneFee) {
    direction = 'expense';
    category = /\b(?:wht|fed|gst|tax)\b/i.test(rawText) ? 'Taxes & govt' : 'Bank fee';
    reasons.push(`Standalone bank fee / tax (${category})`);
  } else if (atmHit && !bestCat && direction !== 'income') {
    direction = 'atm';
    category = 'Other';
    reasons.push(`ATM withdrawal ("${atmHit}")`);
  } else if (bestCat && bestKw) {
    category = bestCat;
    if (!merchantHint && !GENERIC_CATEGORY_KW_RE.test(bestKw)) {
      merchantHint = smartTitleCaseName(bestKw);
    }
    reasons.push(`Matched "${bestKw}" → ${bestCat}`);
    if (direction === 'unknown') {
      if (bestCat === 'Salary' || bestCat === 'Freelance') {
        direction = 'income';
      } else if (bestCat === 'Finance') {
        direction = /\b(dividend|profit|payout|yield|refund|credited|received)\b/i.test(rawText)
          ? 'income'
          : 'expense';
      } else {
        direction = 'expense';
      }
    }
  } else if (transferHit) {
    if (direction === 'unknown') direction = 'transfer';
    category =
      direction === 'income'
        ? 'Friends & family'
        : direction === 'transfer'
          ? 'Transfer'
          : 'Other';
    reasons.push(`Transfer cue ("${transferHit}")`);
  } else if (direction === 'income') {
    category = merchantHint ? 'Friends & family' : 'Salary';
  } else if (direction === 'expense') {
    category = 'Other';
  }

  if (merchantHint) {
    reasons.push(
      direction === 'income'
        ? `Sender: ${merchantHint}`
        : `Receiver/Merchant: ${merchantHint}`
    );
  }

  // 5. Confidence scoring (explainable & bounded)
  let confidence = 0.1;
  if (money.amount != null) confidence += 0.4;
  if (bank || ctx.customBankLabel) confidence += 0.15;
  if (direction === 'expense' || direction === 'income' || direction === 'atm') {
    confidence += 0.2;
  } else if (direction === 'transfer') {
    confidence += 0.12;
  }
  if (bestCat || money.isStandaloneFee) {
    confidence += 0.15;
  } else if (merchantHint) {
    confidence += 0.08;
  } else if (atmHit && direction === 'atm') {
    confidence += 0.12;
  }

  if (money.amount == null) {
    confidence = Math.min(confidence, 0.2);
  } else {
    confidence = Math.min(0.95, Math.round(confidence * 100) / 100);
  }

  return {
    amount: money.amount,
    reportedBalance: money.reportedBalance,
    feeAmount: money.feeAmount,
    currency: money.currency,
    direction,
    rail,
    category,
    merchantHint,
    counterpartyBank,
    txRef,
    bankId: bank?.id ?? null,
    bankLabel,
    sourceChannel,
    confidence,
    blocked: false,
    reasons,
    rawText,
  };
}
