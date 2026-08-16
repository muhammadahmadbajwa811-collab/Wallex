import { format, parseISO } from 'date-fns';
import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { isBalanceAdjustmentCategory, isLoanLedgerCategory, isLoanMoneyInCategory } from '@/constants/Categories';
import type { Expense } from '@/types/expense';
import {
  formatTransactionDescription,
  onlyExpenses,
  onlyIncome,
  sumAmounts,
} from '@/lib/expenses';

export type StatementMeta = {
  accountHolder: string;
  email?: string | null;
  periodLabel: string;
  currencyCode: string;
  generatedAt?: Date;
  /** Shown under the brand, e.g. Account Statement */
  docTitle?: string;
  /** Download name without random ids, e.g. Expense-Tracker-Statement-13-Aug-2026.pdf */
  filename?: string;
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function safeDownloadFilename(name: string) {
  const trimmed = name.trim() || 'Expense-Tracker-Statement';
  const withExt = /\.[a-z0-9]+$/i.test(trimmed) ? trimmed : `${trimmed}.pdf`;
  return withExt
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/[–—]/g, '-')
    .replace(/,/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

async function shareNamedPdf(tempUri: string, filename: string, dialogTitle: string) {
  const safeName = safeDownloadFilename(filename);
  const dir = tempUri.slice(0, tempUri.lastIndexOf('/') + 1);
  const dest = `${dir}${safeName}`;
  if (dest !== tempUri) {
    await FileSystem.deleteAsync(dest, { idempotent: true });
    await FileSystem.moveAsync({ from: tempUri, to: dest });
  }
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(dest, {
      mimeType: 'application/pdf',
      UTI: 'com.adobe.pdf',
      dialogTitle,
    });
  }
}

function formatPlainAmount(amount: number) {
  return Math.abs(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatClock(hhmm: string | null | undefined) {
  if (!hhmm) return '';
  const [hRaw, mRaw] = hhmm.slice(0, 5).split(':');
  const h = Number(hRaw);
  const m = mRaw ?? '00';
  if (!Number.isFinite(h)) return hhmm.slice(0, 5);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${m} ${suffix}`;
}

function sortChronological(rows: Expense[]) {
  return [...rows].sort((a, b) => {
    if (a.spent_at !== b.spent_at) return a.spent_at.localeCompare(b.spent_at);
    const ta = a.spent_time?.slice(0, 5) || '00:00';
    const tb = b.spent_time?.slice(0, 5) || '00:00';
    if (ta !== tb) return ta.localeCompare(tb);
    return a.created_at.localeCompare(b.created_at);
  });
}

function buildStatementHtml(rows: Expense[], meta: StatementMeta, accountNames: Record<string, string>) {
  const ordered = sortChronological(
    rows.filter((r) => r.type !== 'transfer' && !isBalanceAdjustmentCategory(r.category))
  );
  const incomeTotal = sumAmounts(onlyIncome(ordered)) +
    sumAmounts(ordered.filter((r) => isLoanMoneyInCategory(r.category)));
  const expenseTotal = sumAmounts(onlyExpenses(ordered)) +
    sumAmounts(ordered.filter((r) => isLoanLedgerCategory(r.category) && !isLoanMoneyInCategory(r.category)));
  const generated = meta.generatedAt ?? new Date();
  const docTitle = meta.docTitle || 'Account Statement';

  const tableRows = ordered
    .map((item) => {
      const type = item.type ?? 'expense';
      const isIncome = type === 'income' || isLoanMoneyInCategory(item.category);
      const amount = Number(item.amount);
      const dateLabel = (() => {
        try {
          return format(parseISO(item.spent_at), 'd MMM, yyyy');
        } catch {
          return item.spent_at;
        }
      })();
      const timeLabel = formatClock(item.spent_time);
      const description = escapeHtml(formatTransactionDescription(item, accountNames));
      const signed = isIncome
        ? `<span class="credit">+ ${formatPlainAmount(amount)}</span>`
        : `<span class="debit">- ${formatPlainAmount(amount)}</span>`;
      return `
        <tr>
          <td class="date-cell">
            <div class="date">${dateLabel}</div>
            ${timeLabel ? `<div class="time">${timeLabel}</div>` : ''}
          </td>
          <td class="desc-cell">${description}</td>
          <td class="amount-cell">${signed}</td>
        </tr>`;
    })
    .join('');

  const emptyRow = `
    <tr>
      <td colspan="3" class="empty">No transactions in this period.</td>
    </tr>`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docTitle)} — Expense Tracker</title>
  <style>
    @page { margin: 24px 22px 28px; }
    * { box-sizing: border-box; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      color: #1a1d26;
      font-size: 11px;
      line-height: 1.4;
      margin: 0;
      padding: 0;
    }
    .sheet { padding: 4px 2px 18px; }
    .brand {
      font-size: 26px;
      font-weight: 800;
      letter-spacing: -0.4px;
      color: #FF6B5B;
      margin: 0;
    }
    .doc-title {
      font-size: 13px;
      font-weight: 600;
      color: #6b7280;
      margin: 6px 0 14px;
    }
    .holder {
      font-size: 12px;
      color: #374151;
      margin-bottom: 14px;
    }
    .holder strong { color: #111827; }
    .summary {
      display: flex;
      gap: 12px;
      margin-bottom: 16px;
    }
    .summary-card {
      flex: 1;
      background: #f3f4f6;
      border-radius: 10px;
      padding: 14px 16px;
    }
    .summary-label {
      font-size: 12px;
      color: #4b5563;
      margin-bottom: 6px;
    }
    .summary-value {
      font-size: 22px;
      font-weight: 800;
      color: #111827;
      letter-spacing: -0.3px;
    }
    .period {
      font-size: 12px;
      color: #374151;
      margin: 4px 0 10px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    thead th {
      background: #FF6B5B;
      color: #fff;
      font-size: 12px;
      font-weight: 700;
      text-align: left;
      padding: 10px 12px;
    }
    thead th.amount-h { text-align: right; }
    tbody td {
      border-bottom: 1px solid #e5e7eb;
      padding: 12px;
      vertical-align: top;
    }
    .date { font-weight: 700; color: #111827; }
    .time { font-size: 10px; color: #6b7280; margin-top: 2px; }
    .desc-cell {
      color: #111827;
      font-size: 11px;
      word-break: break-word;
    }
    .amount-cell {
      text-align: right;
      white-space: nowrap;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      font-size: 12px;
    }
    .credit { color: #16A34A; }
    .debit { color: #DC2626; }
    .empty {
      text-align: center;
      color: #9ca3af;
      padding: 28px 8px !important;
    }
    .legal {
      margin-top: 18px;
      font-size: 10px;
      color: #6b7280;
    }
    .meta-row {
      margin-top: 8px;
      font-size: 10px;
      color: #6b7280;
      display: flex;
      justify-content: space-between;
      gap: 12px;
    }
    .footer-bar {
      margin-top: 16px;
      background: #FF6B5B;
      color: #fff;
      padding: 12px 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      border-radius: 4px;
    }
    .footer-brand {
      font-weight: 800;
      font-size: 13px;
      letter-spacing: 0.2px;
    }
    .footer-sub {
      font-size: 10px;
      opacity: 0.9;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="brand">Expense Tracker</div>
    <div class="doc-title">${escapeHtml(docTitle)}</div>
    <div class="holder">Name: <strong>${escapeHtml(meta.accountHolder)}</strong></div>

    <div class="summary">
      <div class="summary-card">
        <div class="summary-label">Total debit</div>
        <div class="summary-value debit">${formatPlainAmount(expenseTotal)}</div>
      </div>
      <div class="summary-card">
        <div class="summary-label">Total credit</div>
        <div class="summary-value credit">${formatPlainAmount(incomeTotal)}</div>
      </div>
    </div>

    <div class="period">${escapeHtml(meta.periodLabel)}</div>

    <table>
      <thead>
        <tr>
          <th style="width:22%">Date</th>
          <th style="width:53%">Description</th>
          <th class="amount-h" style="width:25%">Debit/Credit</th>
        </tr>
      </thead>
      <tbody>
        ${tableRows || emptyRow}
      </tbody>
    </table>

    <div class="legal">Note: This is a system generated statement and does not require a signature.</div>
    <div class="meta-row">
      <div>Generated on: ${format(generated, 'dd/MM/yyyy hh:mm:ss a')}</div>
      <div>Currency: ${escapeHtml(meta.currencyCode)}</div>
    </div>

    <div class="footer-bar">
      <div class="footer-brand">Expense Tracker</div>
      <div class="footer-sub">Personal finance records</div>
    </div>
  </div>
</body>
</html>`;
}

/** Create and share a bank-statement style PDF for the given transactions. */
export async function exportStatsStatementPdf(
  rows: Expense[],
  meta: StatementMeta,
  accountNames: Record<string, string> = {}
) {
  const html = buildStatementHtml(rows, meta, accountNames);
  const filename =
    meta.filename ||
    `Expense-Tracker-Statement-${format(meta.generatedAt ?? new Date(), 'd-MMM-yyyy')}.pdf`;

  if (Platform.OS === 'web') {
    await Print.printAsync({ html });
    return;
  }

  const file = await Print.printToFileAsync({ html, base64: false });
  await shareNamedPdf(file.uri, filename, filename.replace(/\.pdf$/i, ''));
}
