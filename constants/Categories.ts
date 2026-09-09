import type { ComponentProps } from 'react';
import type FontAwesome from '@expo/vector-icons/FontAwesome';
import type { ExpenseCategory } from '@/types/expense';

export function isFixedBudgetCategory(category: string): boolean {
  return category === 'Bills';
}

export function isIncomeOnlyCategory(category: string): boolean {
  return category === 'Salary' || category === 'Freelance';
}

export const DEFAULT_CATEGORIES: {
  name: ExpenseCategory | string;
  color: string;
  icon: ComponentProps<typeof FontAwesome>['name'];
}[] = [
  { name: 'Food', color: '#FF5A3D', icon: 'cutlery' },
  { name: 'Transport', color: '#0284C7', icon: 'car' },
  { name: 'Bills', color: '#FF5B3D', icon: 'file-text-o' },
  { name: 'Shopping', color: '#DB2777', icon: 'shopping-bag' },
  { name: 'Health', color: '#059669', icon: 'plus-square' },
  { name: 'Entertainment', color: '#D97706', icon: 'film' },
  { name: 'Education', color: '#0D9488', icon: 'graduation-cap' },
  { name: 'Charity', color: '#16A34A', icon: 'heart' },
  { name: 'Taxes & govt', color: '#64748B', icon: 'legal' },
  { name: 'Finance', color: '#0891B2', icon: 'line-chart' },
  { name: 'Pets', color: '#B45309', icon: 'paw' },
  { name: 'Salary', color: '#16A34A', icon: 'money' },
  { name: 'Freelance', color: '#2563EB', icon: 'laptop' },
  /** Money received from people (friends, family, personal transfers in). */
  { name: 'Friends & family', color: '#0D9488', icon: 'users' },
  { name: 'Other', color: '#64748B', icon: 'ellipsis-h' },
];

/** Categories shown for income transactions. */
export const INCOME_CATEGORY_NAMES = new Set([
  'Salary',
  'Freelance',
  'Friends & family',
  'Finance',
  'Other',
]);

export const CATEGORIES = DEFAULT_CATEGORIES.map((c) => c.name);

/** Expense picker / budgets — exclude income-only categories. */
export const EXPENSE_CATEGORY_NAMES = CATEGORIES.filter((c) => !isIncomeOnlyCategory(c));

export const CATEGORY_COLORS: Record<string, string> = Object.fromEntries(
  DEFAULT_CATEGORIES.map((c) => [c.name, c.color])
);

export function getCategoryColor(category: string, fallback = '#64748B'): string {
  if (category === 'Transfer') return '#64748B';
  if (category === 'Account opened') return '#16A34A';
  if (category === 'Account closed') return '#64748B';
  if (category === 'Balance adjustment') return '#7C3AED';
  if (category === 'Lent' || category === 'Repaid') return '#C2410C';
  if (category === 'Borrowed' || category === 'Received') return '#0F766E';
  if (category === 'Interest received' || category === 'Interest paid') return '#7C3AED';
  if (category === 'Bank fee') return '#B45309';
  if (category === 'Savings goal') return '#0F766E';
  if (CATEGORY_COLORS[category]) return CATEGORY_COLORS[category];
  // Stable tint for custom / unknown category names
  const palette = ['#7C3AED', '#EA580C', '#0891B2', '#BE185D', '#4F46E5', '#CA8A04', '#0F766E'];
  let hash = 0;
  for (let i = 0; i < category.length; i += 1) {
    hash = (hash + category.charCodeAt(i) * (i + 1)) % 997;
  }
  return palette[hash % palette.length] ?? fallback;
}

export function getCategoryIcon(category: string): ComponentProps<typeof FontAwesome>['name'] {
  if (category === 'Transfer') return 'exchange';
  if (category === 'Account opened') return 'plus-square';
  if (category === 'Account closed') return 'minus-square-o';
  if (category === 'Balance adjustment') return 'adjust';
  if (category === 'Lent' || category === 'Borrowed') return 'users';
  if (category === 'Received' || category === 'Repaid') return 'exchange';
  if (category === 'Interest received' || category === 'Interest paid') return 'percent';
  if (category === 'Bank fee') return 'credit-card';
  if (category === 'Savings goal') return 'flag';
  const found = DEFAULT_CATEGORIES.find((c) => c.name === category);
  return found?.icon ?? 'tag';
}

export function isAccountLifecycleCategory(category: string): boolean {
  return category === 'Account opened' || category === 'Account closed';
}

export function isBalanceAdjustmentCategory(category: string): boolean {
  return category === 'Balance adjustment';
}

export const LOAN_LENT = 'Lent';
export const LOAN_BORROWED = 'Borrowed';
export const LOAN_RECEIVED = 'Received';
export const LOAN_REPAID = 'Repaid';
export const LOAN_INTEREST_RECEIVED = 'Interest received';
export const LOAN_INTEREST_PAID = 'Interest paid';
export const BANK_FEE = 'Bank fee';
export const GOAL_SAVINGS = 'Savings goal';

export function isLoanLedgerCategory(category: string): boolean {
  return (
    category === LOAN_LENT ||
    category === LOAN_BORROWED ||
    category === LOAN_RECEIVED ||
    category === LOAN_REPAID ||
    category === LOAN_INTEREST_RECEIVED ||
    category === LOAN_INTEREST_PAID
  );
}

/** Wallet increased (borrowed, or they paid you back). */
export function isLoanMoneyInCategory(category: string): boolean {
  return (
    category === LOAN_BORROWED ||
    category === LOAN_RECEIVED ||
    category === LOAN_INTEREST_RECEIVED
  );
}
