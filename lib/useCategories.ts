import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  CATEGORIES,
  EXPENSE_CATEGORY_NAMES,
  INCOME_CATEGORY_NAMES,
} from '@/constants/Categories';
import { useAuth } from '@/lib/auth';
import {
  listCustomCategories,
  subscribeCustomCategories,
  type CustomCategory,
} from '@/lib/customCategories';

export function useCustomCategories() {
  const { user } = useAuth();
  const [custom, setCustom] = useState<CustomCategory[]>([]);
  const seqRef = useRef(0);

  const reload = useCallback(() => {
    const seq = ++seqRef.current;
    void listCustomCategories()
      .then((items) => {
        if (seq === seqRef.current) setCustom(items);
      })
      .catch(() => {
        if (seq === seqRef.current) setCustom([]);
      });
  }, []);

  useEffect(() => {
    reload();
    return subscribeCustomCategories(reload);
  }, [reload, user?.id]);

  return { custom, reload };
}

/** Built-in + custom category names for pickers / filters. */
export function useCategoryOptions(type: 'expense' | 'income' | 'all' = 'expense') {
  const { custom } = useCustomCategories();

  return useMemo(() => {
    const customNames = custom
      .filter((c) => {
        if (type === 'all') return true;
        if (type === 'expense') return c.scope === 'expense' || c.scope === 'both';
        return c.scope === 'income' || c.scope === 'both';
      })
      .map((c) => c.name);

    if (type === 'income') {
      const base = CATEGORIES.filter((c) => INCOME_CATEGORY_NAMES.has(c));
      return [...base.filter((n) => n !== 'Other'), ...customNames, 'Other'].filter(
        (n, i, arr) => arr.indexOf(n) === i
      );
    }
    if (type === 'expense') {
      return [...EXPENSE_CATEGORY_NAMES.filter((n) => n !== 'Other'), ...customNames, 'Other'].filter(
        (n, i, arr) => arr.indexOf(n) === i
      );
    }
    return [...CATEGORIES.filter((n) => n !== 'Other'), ...customNames, 'Other'].filter(
      (n, i, arr) => arr.indexOf(n) === i
    );
  }, [custom, type]);
}

export function useCustomCategoryColors() {
  const { custom } = useCustomCategories();
  return useMemo(
    () => Object.fromEntries(custom.map((c) => [c.name, c.color])),
    [custom]
  );
}
