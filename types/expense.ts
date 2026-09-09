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
  /** Bank/wallet fee kept by the provider. Not sent to the other party. */
  fee_amount?: number;
  /** When true, this loan ledger counts toward monthly spend or income. */
  count_in_budget?: boolean;
};

export type ExpenseCategory =
  | 'Food'
  | 'Transport'
  | 'Bills'
  | 'Shopping'
  | 'Health'
  | 'Entertainment'
  | 'Education'
  | 'Charity'
  | 'Taxes & govt'
  | 'Finance'
  | 'Pets'
  | 'Salary'
  | 'Freelance'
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
  fee_amount?: number;
  count_in_budget?: boolean;
};

export type ExpenseUpdate = Partial<ExpenseInsert>;

export type LoanInterestPeriod = 'monthly' | 'yearly';

export type Loan = {
  id: string;
  user_id: string;
  person_name: string;
  direction: 'lent' | 'borrowed';
  amount: number;
  remaining: number;
  note: string | null;
  /** Loan start date for timeline/order (falls back to created_at date on old rows). */
  originated_at: string;
  due_date: string | null;
  account_id: string | null;
  status: 'open' | 'partial' | 'paid';
  /** True when settled via write-off (forgiven), not fully repaid. */
  written_off?: boolean;
  /** Principal forgiven at write-off (used to undo). */
  written_off_principal?: number;
  /** Unpaid interest forgiven at write-off (used to undo). */
  written_off_interest?: number;
  /** Percent rate (e.g. 2 = 2%). Null = no interest. */
  interest_rate?: number | null;
  interest_period?: LoanInterestPeriod | null;
  /** Days after due date before interest starts. */
  interest_grace_days?: number;
  /** Unpaid interest built up after due date. Does not move wallet until paid. */
  accrued_interest?: number;
  last_interest_calc?: string | null;
  /** Max lifetime interest as % of original principal (e.g. 20 = 20%). */
  interest_cap_pct?: number | null;
  /** When true, no further interest accrues. */
  interest_frozen?: boolean;
  /** Running total of interest paid/received on this loan. */
  interest_paid_total?: number;
  created_at: string;
};

export type LoanPayment = {
  id: string;
  loan_id: string;
  user_id: string;
  amount: number;
  interest_amount?: number;
  principal_amount?: number;
  account_id: string | null;
  note: string | null;
  paid_at: string;
  created_at: string;
  fee_amount?: number;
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
  phone?: string | null;
  age?: number | null;
};
