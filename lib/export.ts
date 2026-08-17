import { format, parseISO } from 'date-fns';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { listAccounts } from '@/lib/accounts';
import { listAllExpenses } from '@/lib/expenses';
import { exportStatsStatementPdf, safeDownloadFilename } from '@/lib/statementPdf';
import type { Expense } from '@/types/expense';

function datedFilename(kind: 'Statement' | 'Expenses', ext: 'pdf' | 'csv') {
  const prefix = kind === 'Statement' ? 'Expense-Tracker-Full-Statement' : 'Expense-Tracker-Expenses';
  return safeDownloadFilename(`${prefix}-${format(new Date(), 'd-MMM-yyyy')}.${ext}`);
}

function periodLabelForRows(rows: Expense[]) {
  if (rows.length === 0) return 'All transactions';
  const dates = rows.map((r) => r.spent_at).filter(Boolean).sort();
  const first = dates[0];
  const last = dates[dates.length - 1];
  const fmt = (value: string) => {
    try {
      return format(parseISO(value), 'd MMM yyyy');
    } catch {
      return value;
    }
  };
  if (!first || first === last) return first ? fmt(first) : 'All transactions';
  return `${fmt(first)} – ${fmt(last)}`;
}

export async function exportExpensesCsv(rows: Expense[], filename = datedFilename('Expenses', 'csv')) {
  const header = 'date,time,type,category,amount,fee_amount,account_id,to_account_id,loan_id,counterparty_name,note';
  const lines = rows.map((r) =>
    [
      r.spent_at,
      r.spent_time ?? '',
      r.type ?? 'expense',
      r.category,
      r.amount,
      r.fee_amount ?? 0,
      r.account_id ?? '',
      r.to_account_id ?? '',
      r.loan_id ?? '',
      JSON.stringify(r.counterparty_name ?? ''),
      JSON.stringify(r.note ?? ''),
    ].join(',')
  );
  const csv = [header, ...lines].join('\n');
  const safeName = safeDownloadFilename(filename.endsWith('.csv') ? filename : `${filename}.csv`);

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
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(path, { mimeType: 'text/csv', dialogTitle: safeName.replace(/\.csv$/i, '') });
  }
}

/** Export a large recent slice of expenses for backup. */
export async function exportAllExpensesCsv(filename = datedFilename('Expenses', 'csv')) {
  const rows = await listAllExpenses();
  await exportExpensesCsv(rows, filename);
}

/** PDF statement plus CSV backup, both with readable filenames. */
export async function exportAllUserData(input: {
  accountHolder: string;
  email?: string | null;
  currencyCode: string;
}) {
  const [rows, accounts] = await Promise.all([
    listAllExpenses(),
    listAccounts().catch(() => []),
  ]);
  const accountNames = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const pdfName = datedFilename('Statement', 'pdf');
  const csvName = datedFilename('Expenses', 'csv');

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

  await exportExpensesCsv(rows, csvName);
}
