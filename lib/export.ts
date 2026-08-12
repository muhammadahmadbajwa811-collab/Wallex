import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import type { Expense } from '@/types/expense';
import { listExpenses } from '@/lib/expenses';

export async function exportExpensesCsv(rows: Expense[], filename = 'expenses.csv') {
  const header = 'date,time,type,category,amount,account_id,note';
  const lines = rows.map((r) =>
    [
      r.spent_at,
      r.spent_time ?? '',
      r.type ?? 'expense',
      r.category,
      r.amount,
      r.account_id ?? '',
      JSON.stringify(r.note ?? ''),
    ].join(',')
  );
  const csv = [header, ...lines].join('\n');

  if (Platform.OS === 'web') {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }

  const base = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!base) throw new Error('File system unavailable');
  const path = `${base}${filename}`;
  await FileSystem.writeAsStringAsync(path, csv);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(path, { mimeType: 'text/csv', dialogTitle: 'Export expenses' });
  }
}

/** Export a large recent slice of expenses for backup. */
export async function exportAllExpensesCsv(filename = `expenses-backup-${Date.now()}.csv`) {
  const rows = await listExpenses(2000);
  await exportExpensesCsv(rows, filename);
}
