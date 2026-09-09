import { findCaptureBankByPackage } from '@/constants/bankPackages';
import { normalizeKeyword } from '@/constants/notificationKeywords';

export type ParsedDirection = 'expense' | 'income' | 'transfer' | 'atm' | 'unknown';

export type ParsedNotification = {
  amount: number | null;
  direction: ParsedDirection;
  category: string;
  merchantHint: string | null;
  bankId: string | null;
  bankLabel: string | null;
  confidence: number;
  blocked: boolean;
  blockReason?: string;
  rawText: string;
};

function containsPhrase(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return haystack.includes(needle);
}

function longestMatch(haystack: string, keywords: string[]): string | null {
  let best: string | null = null;
  for (const k of keywords) {
    if (!containsPhrase(haystack, k)) continue;
    if (!best || k.length > best.length) best = k;
  }
  return best;
}

/** Extract first plausible money amount from bank SMS / push text. */
export function extractAmount(text: string): number | null {
  const cleaned = text.replace(/,/g, '');
  const patterns = [
    /(?:PKR|Rs\.?|USD|EUR|AED|GBP)\s*([0-9]+(?:\.[0-9]{1,2})?)/i,
    /(?:PKR|Rs\.?)\s*:\s*([0-9]+(?:\.[0-9]{1,2})?)/i,
    /(?:debited|credited|withdrawn|spent|paid|received|transfer(?:red)?)\s+(?:of\s+)?(?:PKR|Rs\.?)?\s*([0-9]+(?:\.[0-9]{1,2})?)/i,
    /([0-9]+(?:\.[0-9]{1,2})?)\s*(?:PKR|Rs\.?)/i,
  ];
  for (const re of patterns) {
    const m = cleaned.match(re);
    if (!m?.[1]) continue;
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0 && n < 1e12) return n;
  }
  return null;
}

function inferDirection(text: string): ParsedDirection {
  if (
    /\b(credited|received|deposit(?:ed)?|incoming|you received|money in)\b/i.test(text)
  ) {
    return 'income';
  }
  if (/\b(debited|spent|paid|purchase|withdrawn|outgoing|money out)\b/i.test(text)) {
    return 'expense';
  }
  if (/\b(transfer|ibft|raast|sent to|received from)\b/i.test(text)) {
    return 'transfer';
  }
  if (/\b(atm|cash (?:out|withdrawal)|wdl)\b/i.test(text)) {
    return 'atm';
  }
  return 'unknown';
}

export type ParseContext = {
  categoryKeywords: Record<string, string[]>;
  transferKeywords: string[];
  atmKeywords: string[];
  blockedKeywords: string[];
  packageName?: string | null;
  title?: string | null;
};

export function parseBankNotification(
  body: string,
  ctx: ParseContext
): ParsedNotification {
  const title = ctx.title?.trim() || '';
  const rawText = [title, body].filter(Boolean).join('\n').trim();
  const hay = normalizeKeyword(rawText);

  const blockedHit = longestMatch(hay, ctx.blockedKeywords.map(normalizeKeyword));
  if (blockedHit) {
    return {
      amount: null,
      direction: 'unknown',
      category: 'Other',
      merchantHint: null,
      bankId: null,
      bankLabel: null,
      confidence: 0,
      blocked: true,
      blockReason: blockedHit,
      rawText,
    };
  }

  const bank = ctx.packageName ? findCaptureBankByPackage(ctx.packageName) : undefined;
  const amount = extractAmount(rawText);
  let direction = inferDirection(rawText);

  const atmHit = longestMatch(hay, ctx.atmKeywords.map(normalizeKeyword));
  const transferHit = longestMatch(hay, ctx.transferKeywords.map(normalizeKeyword));

  let category = 'Other';
  let merchantHint: string | null = null;
  let confidence = 0.35;

  if (atmHit) {
    direction = 'atm';
    category = 'Other';
    merchantHint = atmHit;
    confidence = amount ? 0.82 : 0.55;
  } else if (transferHit) {
    direction = 'transfer';
    category = 'Transfer';
    merchantHint = transferHit;
    confidence = amount ? 0.8 : 0.5;
  } else {
    let bestCat: string | null = null;
    let bestKw: string | null = null;
    for (const [cat, list] of Object.entries(ctx.categoryKeywords)) {
      const hit = longestMatch(hay, list.map(normalizeKeyword));
      if (!hit) continue;
      if (!bestKw || hit.length > bestKw.length) {
        bestKw = hit;
        bestCat = cat;
      }
    }
    if (bestCat && bestKw) {
      category = bestCat;
      merchantHint = bestKw;
      confidence = amount ? 0.78 : 0.52;
      if (bestCat === 'Salary' || bestCat === 'Freelance' || bestCat === 'Friends & family') {
        direction = direction === 'unknown' ? 'income' : direction;
      } else if (bestCat === 'Finance' && direction === 'unknown') {
        if (
          /\b(div(?:idend)?|profit|return|payout|yield|deposit|credited|received)\b/i.test(
            rawText
          )
        ) {
          direction = 'income';
        } else {
          direction = 'expense';
        }
      } else if (direction === 'unknown') {
        direction = 'expense';
      }
    } else if (direction === 'income') {
      category = 'Salary';
      confidence = amount ? 0.55 : 0.3;
    } else if (direction === 'expense') {
      category = 'Other';
      confidence = amount ? 0.5 : 0.25;
    }
  }

  if (amount) confidence = Math.min(0.95, confidence + 0.08);
  if (bank) confidence = Math.min(0.95, confidence + 0.05);

  return {
    amount,
    direction,
    category,
    merchantHint,
    bankId: bank?.id ?? null,
    bankLabel: bank?.label ?? null,
    confidence,
    blocked: false,
    rawText,
  };
}
