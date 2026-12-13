import { findCaptureBankByPackage, type CaptureBank } from '../../constants/bankPackages';
import { normalizeKeyword } from '../../constants/notificationKeywords';
import type { ParsedDirection, ParsedNotification, PaymentRail } from './types';

export type { ParsedDirection, ParsedNotification, PaymentRail };

export type ParseContext = {
  categoryKeywords: Record<string, string[]>;
  transferKeywords: string[];
  atmKeywords: string[];
  blockedKeywords: string[];
  packageName?: string | null;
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
  /\b(?:you\s+(?:have\s+)?received|credited(?:\s+to|\s+into|\s+in)?|received\s+(?:from|in|into|pkr|rs\.?|usd|eur|gbp|aed)|deposited(?:\s+in|\s+into|\s+to)?|transferred\s+(?:in)?to\s+your\s+(?:account|a\/c|wallet|bank)|incoming\s+(?:transfer|payment|funds)|money\s+received|funds\s+received|salary\s+credit(?:ed)?|refund(?:ed)?|cashback\s+(?:received|credited)|(?:pkr|rs\.?)\s*[0-9,.]+\s*cr\b|cr\s*(?:pkr|rs\.?)|money\s+in)\b/i;

const STRONG_EXPENSE_RE =
  /\b(?:you\s+(?:have\s+)?(?:sent|paid|spent|transferred|withdrew|purchased)|debited(?:\s+from)?|deducted(?:\s+from)?|charged\s+(?:on|to|from)|spent\s+(?:at|on)|paid\s+(?:to|at|for)|withdrawn(?:\s+from)?|cash\s*out|purchase\s+(?:of|at)|bill\s+payment|money\s+sent|sent\s+(?:pkr|rs\.?|usd|eur|gbp|aed)|(?:pkr|rs\.?)\s*[0-9,.]+\s*dr\b|dr\s*(?:pkr|rs\.?)|outgoing|payment\s+to|transferred\s+to(?!\s+your\s+(?:account|a\/c|wallet|bank)))\b/i;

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
  /^(?:(?:your|my|the|an?|our|this)\s+(?:account|a\/c|ac|wallet|card|bank|bank\s+account|savings\s+account|current\s+account|raast\s+id|iban)|your|my|the|an?|our|this|account|a\/c|ac|card|pk\d[\da-z]*|rs\.?|pkr|usd|eur|gbp|aed|\d+|received|received\s+from|sent|sent\s+to|transfer|transfer\s+to|transfer\s+from|raast|raast\s+id|ibft|ibft-\d|p2p|rtp|atm|iban|bank|wallet|payment|funds|money|credited|debited|transaction|cashback|salary|bill|bill\s+payment|cash\s+out|cash\s+withdrawal|withdrawal|deposit|unknown|n\/a)$/i;

function smartTitleCaseName(raw: string): string {
  // Only re-case when the entire name is ALL CAPS and multi-character (e.g. "MAHA AAMIR" -> "Maha Aamir").
  // Preserve short acronyms like "KFC", "PSO", "PTCL" (single word <= 4 letters).
  const words = raw.split(/\s+/).filter(Boolean);
  const allUpper = raw === raw.toUpperCase() && /[A-Z]/.test(raw);
  if (!allUpper) return words.join(' ');
  if (words.length === 1 && words[0]!.length <= 4) return words[0]!;
  return words
    .map((w) => {
      if (w.length <= 2 && /^[A-Z]+$/.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');
}

function cleanCounterpartyName(raw: string): string | null {
  let s = raw.trim();
  // Remove leading articles / prepositions that sometimes slip in.
  s = s.replace(/^(?:mr\.?|mrs\.?|ms\.?|dr\.?|the|a\/c|account)\s+/i, '').trim();
  // Strip trailing masked tokens like "IAA*", "****4125", "*4125", "XXXX1234", "A/C *4125".
  s = s.replace(/\s+(?:a\/c|ac|account|iban|card)?\s*[a-z0-9]*\*+[a-z0-9]*$/i, '').trim();
  s = s.replace(/\s+(?:xxxx|x{3,})\d*$/i, '').trim();
  // Repeat once in case two trailing mask tokens existed.
  s = s.replace(/\s+[a-z0-9]*\*+[a-z0-9]*$/i, '').trim();
  // Strip trailing standalone bank/rail/currency words or punctuation.
  s = s.replace(/[\s\-–—:|,.*#]+$/g, '').trim();
  s = s.replace(/^[\s\-–—:|,.*#]+/g, '').trim();
  // Strip trailing digits-only account fragments ("MAHA AAMIR 4125" -> "MAHA AAMIR").
  if (/[a-z]/i.test(s)) {
    s = s.replace(/\s+\d{3,}$/g, '').trim();
  }
  if (s.length < 2 || s.length > 44) return null;
  if (INVALID_COUNTERPARTY_RE.test(s)) return null;
  if (/^\d[\d\s\-*]+$/.test(s)) return null;
  return smartTitleCaseName(s);
}

function extractStructuredMerchant(
  rawText: string,
  bank: CaptureBank | undefined,
  direction: ParsedDirection
): string | null {
  const clean = stripNoiseForCategory(rawText, bank);
  const optAmt =
    `(?:\\s+(?:money|funds|payment|of|an?|amount|(?:PKR|Rs\\.?|USD|\\$|EUR|GBP|AED)\\s*${NUM_PATTERN}(?:\\s*\\/-)?|${NUM_PATTERN}\\s*(?:PKR|Rs\\.?)))*`;
  const stopLookahead =
    '(?=\\s+(?:in(?:to)?\\s+your|to\\s+your|in\\s+(?:a\\/c|ac|account)|into\\s+(?:a\\/c|ac|account)|on\\s+\\d|on\\s+(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|for\\s+|via\\s+|using\\s+|from\\s+|with\\s+|dated\\s+|ref\\b|tid\\b|tx\\s*id|trx\\s*id|avail\\b|bal\\b|a\\/c\\b|ac\\s*#|iban\\b|at\\s+\\d)|\\s*[\\n.,;(|]|$)';

  const nameGroup = "([A-Za-z0-9][A-Za-z0-9 &'._/*-]{1,48}?)";

  const incomingPatterns: RegExp[] = [
    // Incoming sender: "PKR 1,000 received from MAHA AAMIR IAA* in your UBL A/C *4125"
    new RegExp(`\\breceived${optAmt}\\s+from\\s+${nameGroup}${stopLookahead}`, 'i'),
    new RegExp(`\\bcredited(?:[^\\n.;]{0,36}?)\\s+from\\s+${nameGroup}${stopLookahead}`, 'i'),
    new RegExp(`\\btransfer(?:red)?(?:[^\\n.;]{0,36}?)\\s+from\\s+${nameGroup}${stopLookahead}`, 'i'),
    ...(direction === 'income'
      ? [new RegExp(`\\bfrom\\s+${nameGroup}${stopLookahead}`, 'i')]
      : []),
  ];

  const outgoingPatterns: RegExp[] = [
    // Outgoing receiver / merchant:
    new RegExp(
      `\\b(?:spent|paid|purchase(?:d)?|pos|charged)${optAmt}\\s+(?:at|to)\\s+${nameGroup}${stopLookahead}`,
      'i'
    ),
    new RegExp(`\\b(?:sent|transferred|transfer)${optAmt}\\s+to\\s+${nameGroup}${stopLookahead}`, 'i'),
    new RegExp(`\\bdebited(?:[^\\n.;]{0,36}?)\\s+(?:to|at)\\s+${nameGroup}${stopLookahead}`, 'i'),
    // Title-cased merchant after "at":
    new RegExp(`\\bat\\s+([A-Z][A-Za-z0-9 &'._-]{2,36})${stopLookahead}`),
  ];

  const patterns: RegExp[] =
    direction === 'income'
      ? [...incomingPatterns, ...outgoingPatterns]
      : [...incomingPatterns, ...outgoingPatterns];

  for (const re of patterns) {
    const m = clean.match(re);
    const rawCandidate = m?.[1];
    if (!rawCandidate) continue;
    const cleaned = cleanCounterpartyName(rawCandidate);
    if (cleaned) return cleaned;
  }
  return null;
}

const GENERIC_CATEGORY_KW_RE =
  /^(?:bill\s+payment|utility\s+bill|mobile\s+load|recharge|subscription|subscriptions|subscribed|auto\s+renew|auto-renew|salary|payroll|wage|cashback|donation|charity|tuition|school\s+fee|college\s+fee|exam\s+fee|rent\s+payment|house\s+rent|shop\s+rent|fuel|petrol|restaurant|cafe|pharmacy|hospital|clinic|doctor|supermarket|grocery|personal\s+transfer|friends|family)$/i;

export function parseBankNotification(body: string, ctx: ParseContext): ParsedNotification {
  const title = ctx.title?.trim() || '';
  const bodyTrim = body.trim();
  const rawText = [title, bodyTrim].filter(Boolean).join('\n').trim();
  const hay = normalizeKeyword(rawText);
  const reasons: string[] = [];

  const bank = ctx.packageName ? findCaptureBankByPackage(ctx.packageName) : undefined;
  const bankLabel = bank?.label ?? ctx.customBankLabel ?? null;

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
      bankId: bank?.id ?? null,
      bankLabel,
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
  // Blocks promo/discount/onboarding alerts (even if they mention a brand like Netflix or Raast!)
  // when there is no executed transaction verb + amount.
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
      bankId: bank?.id ?? null,
      bankLabel,
      confidence: 0,
      blocked: true,
      blockReason: 'promotional notification',
      reasons: ['Ignored promotional / marketing message'],
      rawText,
    };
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

  // 3. Direction & rail
  let direction = inferDirection(rawText);
  const strippedText = stripNoiseForCategory(rawText, bank);
  const strippedHay = normalizeKeyword(strippedText);

  const atmHit = longestWordMatch(strippedHay, ctx.atmKeywords);
  const transferHit = longestWordMatch(strippedHay, ctx.transferKeywords);
  const rail = inferRail(rawText, bank, atmHit);

  if (bankLabel) reasons.push(`Bank: ${bankLabel}`);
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

  const structuredMerchant = extractStructuredMerchant(rawText, bank, direction);
  let category = 'Other';
  // NEVER fall back to transferHit ("received from", "raast") or atmHit as counterparty name!
  let merchantHint: string | null = structuredMerchant;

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
    category = structuredMerchant ? 'Friends & family' : 'Salary';
  } else if (direction === 'expense') {
    category = 'Other';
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
  } else if (structuredMerchant) {
    confidence += 0.08;
  } else if (atmHit && direction === 'atm') {
    confidence += 0.12;
  }

  // Without a numeric transaction amount, confidence stays strictly below queue threshold.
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
    bankId: bank?.id ?? null,
    bankLabel,
    confidence,
    blocked: false,
    reasons,
    rawText,
  };
}
