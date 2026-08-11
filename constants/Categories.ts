import type { ComponentProps } from 'react';
import type FontAwesome from '@expo/vector-icons/FontAwesome';
import type { ExpenseCategory } from '@/types/expense';

export const DEFAULT_CATEGORIES: {
  name: ExpenseCategory | string;
  color: string;
  icon: ComponentProps<typeof FontAwesome>['name'];
}[] = [
  { name: 'Food', color: '#FF5A3D', icon: 'cutlery' },
  { name: 'Transport', color: '#0284C7', icon: 'car' },
  { name: 'Bills', color: '#FF6B5B', icon: 'file-text-o' },
  { name: 'Shopping', color: '#DB2777', icon: 'shopping-bag' },
  { name: 'Health', color: '#059669', icon: 'plus-square' },
  { name: 'Entertainment', color: '#D97706', icon: 'film' },
  { name: 'Salary', color: '#16A34A', icon: 'money' },
  { name: 'Other', color: '#64748B', icon: 'ellipsis-h' },
];

export const CATEGORIES = DEFAULT_CATEGORIES.map((c) => c.name);

export const CATEGORY_COLORS: Record<string, string> = Object.fromEntries(
  DEFAULT_CATEGORIES.map((c) => [c.name, c.color])
);

export function getCategoryColor(category: string, fallback = '#64748B'): string {
  return CATEGORY_COLORS[category] ?? fallback;
}

export function getCategoryIcon(category: string): ComponentProps<typeof FontAwesome>['name'] {
  const found = DEFAULT_CATEGORIES.find((c) => c.name === category);
  return found?.icon ?? 'tag';
}
