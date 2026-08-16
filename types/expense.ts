export type TxType = 'expense' | 'income' | 'transfer' | 'loan';

export type Expense = {
  id: string;
  user_id: string;
  amount: number;
  category: string;
  note: string | null;
  spent_at: string;
  /** Local time HH:mm (24h), optional for older rows */
  spent_time?: string | null;
  created_at: string;
  type?: TxType;
  account_id?: string | null;
  to_account_id?: string | null;
  receipt_path?: string | null;
  /** Other person: receiver on expense, sender on income */
  counterparty_name?: string | null;
  /** Other person's bank/wallet (from ACCOUNT_PRESETS names) */
  counterparty_bank?: string | null;
  /** Set when this row was created by a loan or loan payment. */
  loan_id?: string | null;
};

export type ExpenseCategory =
  | 'Food'
  | 'Transport'
  | 'Bills'
  | 'Shopping'
  | 'Health'
  | 'Entertainment'
  | 'Salary'
  | 'Friends & family'
  | 'Other';


export type ExpenseInsert = {
  amount: number;
  category: string;
  note?: string | null;
  spent_at: string;
  spent_time?: string | null;
  type?: TxType;
  account_id?: string | null;
  to_account_id?: string | null;
  receipt_path?: string | null;
  counterparty_name?: string | null;
  counterparty_bank?: string | null;
  loan_id?: string | null;
};

export type ExpenseUpdate = Partial<ExpenseInsert>;

export type Loan = {
  id: string;
  user_id: string;
  person_name: string;
  direction: 'lent' | 'borrowed';
  amount: number;
  remaining: number;
  note: string | null;
  due_date: string | null;
  account_id: string | null;
  status: 'open' | 'partial' | 'paid';
  created_at: string;
};

export type LoanPayment = {
  id: string;
  loan_id: string;
  user_id: string;
  amount: number;
  account_id: string | null;
  note: string | null;
  paid_at: string;
  created_at: string;
};

export type Budget = {
  id: string;
  user_id: string;
  month_key: string;
  amount: number;
  category: string | null;
};

export type RecurringRule = {
  id: string;
  user_id: string;
  title: string;
  amount: number;
  category: string;
  account_id: string | null;
  type: 'expense' | 'income';
  day_of_month: number;
  active: boolean;
  last_generated_month: string | null;
  is_subscription?: boolean;
};

export type Profile = {
  user_id: string;
  display_name: string | null;
  theme: 'light' | 'dark' | 'system';
  currency: string;
  onboarding_done: boolean;
  notify_daily: boolean;
  notify_budget: boolean;
  avatar_path?: string | null;
};
