import { isAccountLifecycleCategory } from '@/constants/Categories';
import { createAccount } from '@/lib/accounts';
import { createExpense } from '@/lib/expenses';
import { clearGuestLedger, peekGuestLedger } from '@/lib/localLedger';

/** Copy guest phone data onto a new cloud account, then wipe the sandbox. */
export async function migrateGuestLedger(userId: string): Promise<number> {
  const ledger = await peekGuestLedger();
  if (!ledger.accounts.length && !ledger.expenses.length && !ledger.budgets.length) {
    return 0;
  }

  const idMap = new Map<string, string>();
  for (const account of ledger.accounts) {
    const created = await createAccount({
      userId,
      name: account.name,
      kind: account.kind,
      balance: 0,
      holderName: account.holder_name,
      isSavings: account.is_savings,
      iconPath: null,
    });
    idMap.set(account.id, created.id);
  }

  const remap = (id?: string | null) => (id ? idMap.get(id) ?? id : id);
  const rows = [...ledger.expenses].sort((a, b) => {
    if (a.spent_at === b.spent_at) return a.created_at.localeCompare(b.created_at);
    return a.spent_at.localeCompare(b.spent_at);
  });

  let copied = 0;
  for (const row of rows) {
    if (row.category === 'Account opened') {
      const dest = remap(row.account_id);
      if (dest && row.amount > 0) {
        const { updateAccountBalance } = await import('@/lib/accounts');
        await updateAccountBalance(dest, row.amount);
      }
      continue;
    }
    if (isAccountLifecycleCategory(row.category)) continue;
    await createExpense(
      userId,
      {
        amount: row.amount,
        category: row.category,
        note: row.note,
        spent_at: row.spent_at,
        spent_time: row.spent_time,
        type: row.type,
        account_id: remap(row.account_id) ?? null,
        to_account_id: remap(row.to_account_id) ?? null,
        counterparty_name: row.counterparty_name,
        counterparty_bank: row.counterparty_bank,
        fee_amount: row.fee_amount,
        count_in_budget: row.count_in_budget,
      },
      { skipOfflineQueue: true }
    );
    copied += 1;
  }

  const { upsertMonthlyBudget, upsertCategoryBudget, upsertStandingBudget } = await import('@/lib/budgets');
  for (const budget of ledger.budgets) {
    if (!budget.category) {
      if (budget.month_key === 'daily' || budget.month_key === 'weekly' || budget.month_key.startsWith('daily-')) {
        await upsertStandingBudget(
          userId,
          budget.month_key as 'daily' | 'weekly' | 'daily-weekday' | 'daily-weekend',
          budget.amount
        );
      } else {
        await upsertMonthlyBudget(userId, budget.amount, budget.month_key);
      }
    } else {
      await upsertCategoryBudget(userId, budget.category, budget.amount, budget.month_key);
    }
  }

  await clearGuestLedger();
  return copied;
}
