import { format, parseISO } from 'date-fns';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { listAccounts } from '@/lib/accounts';
import { listAllExpenses, toCsv } from '@/lib/expenses';
import { exportStatsStatementPdf, safeDownloadFilename } from '@/lib/statementPdf';
import type { Expense } from '@/types/expense';

function datedFilename(kind: 'Statement' | 'Transactions', ext: 'pdf' | 'csv') {
  const prefix = kind === 'Statement' ? 'Wallex-Full-Statement' : 'Wallex-Transactions';
  return safeDownloadFilename(`${prefix}-${format(new Date(), 'd-MMM-yyyy')}.${ext}`, prefix, ext);
}

function periodLabelForRows(rows: Expense[]) {
  if (rows.length === 0) return 'All transactions';
  const dates = rows.map((r) => r.spent_at).filter(Boolean).sort();
  const first = dates[0];
  const last = dates[dates.length - 1];
  const fmt = (value: string) => {
    try {
      const parsed = parseISO(value);
      if (Number.isNaN(parsed.getTime())) return value;
      return format(parsed, 'd MMM yyyy');
    } catch {
      return value;
    }
  };
  if (!first || first === last) return first ? fmt(first) : 'All transactions';
  return `${fmt(first)} – ${fmt(last)}`;
}

export async function exportExpensesCsv(
  rows: Expense[],
  filename = datedFilename('Transactions', 'csv'),
  accountNames?: Record<string, string>
) {
  const names =
    accountNames ??
    Object.fromEntries((await listAccounts(true).catch(() => [])).map((a) => [a.id, a.name]));
  const csv = toCsv(rows, names);
  const safeName = safeDownloadFilename(
    filename.endsWith('.csv') ? filename : `${filename}.csv`,
    'Wallex-Transactions',
    'csv'
  );

  if (Platform.OS === 'web') {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }

  const base = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!base) throw new Error('File system unavailable');
  const path = `${base}${safeName}`;
  await FileSystem.writeAsStringAsync(path, csv);
  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error('Sharing is not available on this device.');
  }
  await Sharing.shareAsync(path, {
    mimeType: 'text/csv',
    dialogTitle: safeName.replace(/\.csv$/i, ''),
  });
}

/** Export ALL transactions (expenses, income, loans, transfers, adjustments) as RFC-4180 CSV. */
export async function exportAllExpensesCsv(filename = datedFilename('Transactions', 'csv')) {
  const [rows, accounts] = await Promise.all([
    listAllExpenses(),
    listAccounts(true).catch(() => []),
  ]);
  const accountNames = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  await exportExpensesCsv(rows, filename, accountNames);
}

/** Export ALL transactions as a clean bank-statement PDF. */
export async function exportFullStatementPdf(input: {
  accountHolder: string;
  email?: string | null;
  currencyCode: string;
}) {
  const [rows, accounts] = await Promise.all([
    listAllExpenses(),
    listAccounts(true).catch(() => []),
  ]);
  const accountNames = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const pdfName = datedFilename('Statement', 'pdf');

  await exportStatsStatementPdf(
    rows,
    {
      accountHolder: input.accountHolder,
      email: input.email,
      periodLabel: periodLabelForRows(rows),
      currencyCode: input.currencyCode,
      docTitle: 'Full Account Statement',
      filename: pdfName,
    },
    accountNames
  );
}

/** PDF statement plus CSV backup, both with readable filenames. */
export async function exportAllUserData(input: {
  accountHolder: string;
  email?: string | null;
  currencyCode: string;
}) {
  const [rows, accounts] = await Promise.all([
    listAllExpenses(),
    listAccounts(true).catch(() => []),
  ]);
  const accountNames = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const pdfName = datedFilename('Statement', 'pdf');
  const csvName = datedFilename('Transactions', 'csv');

  await exportStatsStatementPdf(
    rows,
    {
      accountHolder: input.accountHolder,
      email: input.email,
      periodLabel: periodLabelForRows(rows),
      currencyCode: input.currencyCode,
      docTitle: 'Full Account Statement',
      filename: pdfName,
    },
    accountNames
  );

  await exportExpensesCsv(rows, csvName, accountNames);
}
