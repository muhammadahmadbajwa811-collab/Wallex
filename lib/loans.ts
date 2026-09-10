import { addDays, differenceInCalendarDays, parseISO, startOfDay } from 'date-fns';

import {
  BANK_FEE,
  LOAN_BORROWED,
  LOAN_INTEREST_PAID,
  LOAN_INTEREST_RECEIVED,
  LOAN_LENT,
  LOAN_RECEIVED,
  LOAN_REPAID,
  isLoanMoneyInCategory,
} from '@/constants/Categories';
import { applyBalanceMoves, assertAccountUsable, assertSufficientFunds, roundMoney } from '@/lib/accounts';
import {
  deleteDeviceExpense,
  deleteDeviceLoan,
  deleteDevicePayment,
  getDeviceLoan,
  listDeviceExpenses,
  listDeviceLoans,
  listDevicePayments,
  upsertDeviceExpense,
  upsertDeviceLoan,
  upsertDevicePayment,
} from '@/lib/deviceLedger';
import { createExpense, toDateInputValue } from '@/lib/expenses';
import { isGuest, isGuestUserId } from '@/lib/guest';
import { newUuid } from '@/lib/ids';
import { ledgerDeltas, movesFromDeltas } from '@/lib/ledgerMath';
import { enqueueDelete, enqueuePut, ensureLocalHydrated, requestSync } from '@/lib/offline';
import { cacheInvalidate, cacheSet, getSessionCacheUser } from '@/lib/sessionCache';
import { supabase } from '@/lib/supabase';
import type { Expense, Loan, LoanInterestPeriod, LoanPayment } from '@/types/expense';

/** Serialize payment / undo per loan so rapid taps cannot multi-write. */
const loanWriteChains = new Map<string, Promise<unknown>>();

function withLoanWriteLock<T>(loanId: string, fn: () => Promise<T>): Promise<T> {
  const prev = loanWriteChains.get(loanId) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  loanWriteChains.set(
    loanId,
    run.then(
      () => undefined,
      () => undefined
    )
  );
  return run;
}

function toIsoDate(input: unknown): string {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  try {
    return toDateInputValue(String(input ?? ''));
  } catch {
    return toDateInputValue(new Date());
  }
}

function supportsWrittenOffAndOrigin(message: string): boolean {
  return !/written_off|originated_at/i.test(message);
}

function supportsWriteOffSnapshot(message: string): boolean {
  return !/written_off_principal|written_off_interest/i.test(message);
}

function supportsInterestColumns(message: string): boolean {
  return !/interest_rate|interest_period|interest_grace_days|accrued_interest|last_interest_calc|interest_amount|principal_amount|interest_cap_pct|interest_frozen|interest_paid_total/i.test(
    message
  );
}

function parseDateKey(key: string): Date {
  return startOfDay(parseISO(`${key}T12:00:00`));
}

function mapLoan(row: Record<string, unknown>): Loan {
  const rateRaw = row.interest_rate;
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    person_name: String(row.person_name),
    direction: row.direction as Loan['direction'],
    amount: Number(row.amount),
    remaining: Number(row.remaining),
    note: row.note == null ? null : String(row.note),
    originated_at: toIsoDate(row.originated_at ?? row.created_at),
    due_date: row.due_date == null ? null : String(row.due_date),
    account_id: row.account_id == null ? null : String(row.account_id),
    status: row.status as Loan['status'],
    written_off: Boolean(row.written_off),
    written_off_principal: Number(row.written_off_principal ?? 0),
    written_off_interest: Number(row.written_off_interest ?? 0),
    interest_rate: rateRaw == null ? null : Number(rateRaw),
    interest_period:
      row.interest_period == null ? null : (String(row.interest_period) as LoanInterestPeriod),
    interest_grace_days: Number(row.interest_grace_days ?? 0),
    accrued_interest: Number(row.accrued_interest ?? 0),
    last_interest_calc: row.last_interest_calc == null ? null : String(row.last_interest_calc),
    interest_cap_pct: row.interest_cap_pct == null ? null : Number(row.interest_cap_pct),
    interest_frozen: Boolean(row.interest_frozen),
    interest_paid_total: Number(row.interest_paid_total ?? 0),
    created_at: String(row.created_at),
  };
}

function mapPayment(row: Record<string, unknown>): LoanPayment {
  const amount = Number(row.amount ?? 0);
  const interestAmount = Number(row.interest_amount ?? 0);
  const rawPrincipal = row.principal_amount;
  const parsedPrincipal = rawPrincipal == null || rawPrincipal === '' ? NaN : Number(rawPrincipal);
  const principalAmount =
    !Number.isFinite(parsedPrincipal) || (parsedPrincipal === 0 && amount > interestAmount + 0.001)
      ? roundMoney(Math.max(0, amount - interestAmount))
      : roundMoney(parsedPrincipal);
  return {
    id: String(row.id),
    loan_id: String(row.loan_id),
    user_id: String(row.user_id),
    amount,
    interest_amount: roundMoney(interestAmount),
    principal_amount: principalAmount,
    account_id: row.account_id == null ? null : String(row.account_id),
    note: row.note == null ? null : String(row.note),
    paid_at: String(row.paid_at),
    created_at: String(row.created_at),
    fee_amount: Number(row.fee_amount ?? 0),
  };
}

function nowHm() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function loanStatus(amount: number, remaining: number, accruedInterest = 0): Loan['status'] {
  if (remaining <= 0 && accruedInterest <= 0) return 'paid';
  if (remaining < amount || accruedInterest > 0) return 'partial';
  return 'open';
}

function hasInterest(loan: Pick<Loan, 'interest_rate' | 'due_date'>): boolean {
  return Boolean(loan.interest_rate && loan.interest_rate > 0 && loan.due_date);
}

function accruesInterest(loan: Pick<Loan, 'interest_rate' | 'due_date' | 'interest_frozen'>): boolean {
  return hasInterest(loan) && !loan.interest_frozen;
}

/** Max lifetime interest allowed when cap is set (% of original principal). */
export function maxLifetimeInterest(loan: Pick<Loan, 'amount' | 'interest_cap_pct'>): number | null {
  if (!loan.interest_cap_pct || loan.interest_cap_pct <= 0) return null;
  return roundMoney(loan.amount * (loan.interest_cap_pct / 100));
}

/** Clamp accrued interest so paid + accrued never exceeds cap. */
export function capAccruedInterest(
  loan: Pick<Loan, 'amount' | 'interest_cap_pct' | 'interest_paid_total'>,
  proposedAccrued: number
): number {
  const maxLife = maxLifetimeInterest(loan);
  if (maxLife == null) return roundMoney(proposedAccrued);
  const paid = roundMoney(loan.interest_paid_total ?? 0);
  const maxAccrued = roundMoney(Math.max(0, maxLife - paid));
  return roundMoney(Math.min(proposedAccrued, maxAccrued));
}

export function loanInterestSummary(loan: Loan) {
  const cap = maxLifetimeInterest(loan);
  const paid = roundMoney(loan.interest_paid_total ?? 0);
  const accrued = roundMoney(loan.accrued_interest ?? 0);
  return {
    paid,
    accrued,
    cap,
    frozen: Boolean(loan.interest_frozen),
    atCap: cap != null && paid + accrued >= cap - 0.001,
  };
}

function interestStartKey(loan: Pick<Loan, 'due_date' | 'interest_grace_days'>): string | null {
  if (!loan.due_date) return null;
  return toDateInputValue(addDays(parseDateKey(loan.due_date), loan.interest_grace_days ?? 0));
}

/** Principal remaining + unpaid accrued interest. */
export function loanTotalDue(loan: Pick<Loan, 'remaining' | 'accrued_interest'>): number {
  return roundMoney(loan.remaining + (loan.accrued_interest ?? 0));
}

function dailyInterestRate(rate: number, period: LoanInterestPeriod | null | undefined): number {
  const pct = rate / 100;
  return period === 'yearly' ? pct / 365 : pct / 30;
}

/** Add overdue interest since last calc (or since grace ended). Persists when changed. */
export async function syncLoanInterest(loan: Loan, asOf = toDateInputValue(new Date())): Promise<Loan> {
  const currentAccrued = roundMoney(loan.accrued_interest ?? 0);
  const clamped = capAccruedInterest(loan, currentAccrued);
  if (clamped !== currentAccrued) {
    const status = loanStatus(loan.amount, loan.remaining, clamped);
    const next = { ...loan, accrued_interest: clamped, status };
    const userId = loan.user_id || getSessionCacheUser();
    if (userId) {
      await upsertDeviceLoan(userId, next);
      await enqueuePut('loans', next, userId);
    }
    loan = next;
  }

  if (!accruesInterest(loan) || loan.status === 'paid' || loan.remaining <= 0) {
    return loan;
  }

  const startAfterGrace = interestStartKey(loan);
  if (!startAfterGrace || asOf <= startAfterGrace) return loan;

  const firstAccrualKey = toDateInputValue(addDays(parseDateKey(startAfterGrace), 1));
  const fromKey = loan.last_interest_calc
    ? toDateInputValue(addDays(parseDateKey(loan.last_interest_calc), 1))
    : firstAccrualKey;
  if (fromKey > asOf) return loan;

  const days = differenceInCalendarDays(parseDateKey(asOf), parseDateKey(fromKey)) + 1;
  if (days <= 0) return loan;

  const dailyRate = dailyInterestRate(loan.interest_rate!, loan.interest_period);
  const added = roundMoney(loan.remaining * dailyRate * days);
  let accrued = roundMoney((loan.accrued_interest ?? 0) + added);
  accrued = capAccruedInterest(loan, accrued);
  if (added <= 0 && loan.last_interest_calc === asOf) return loan;
  if (accrued === (loan.accrued_interest ?? 0) && loan.last_interest_calc === asOf) return loan;

  const nextLoan: Loan = {
    ...loan,
    accrued_interest: accrued,
    last_interest_calc: asOf,
    status: loanStatus(loan.amount, loan.remaining, accrued),
  };
  const userId = loan.user_id || getSessionCacheUser();
  if (userId) {
    await upsertDeviceLoan(userId, nextLoan);
    await enqueuePut('loans', nextLoan, userId);
  }
  return nextLoan;
}

function allocatePayment(loan: Loan, amount: number) {
  const interestDue = roundMoney(loan.accrued_interest ?? 0);
  const toInterest = roundMoney(Math.min(amount, interestDue));
  const toPrincipal = roundMoney(amount - toInterest);
  return {
    toInterest,
    toPrincipal,
    nextAccrued: roundMoney(interestDue - toInterest),
    nextRemaining: roundMoney(loan.remaining - toPrincipal),
  };
}

async function postLoanLedger(input: {
  userId: string;
  loanId: string;
  personName: string;
  accountId: string;
  amount: number;
  category: string;
  spentAt: string;
  note?: string | null;
  countInBudget?: boolean;
}): Promise<Expense | null> {
  if (input.amount <= 0) return null;
  return createExpense(input.userId, {
    amount: roundMoney(input.amount),
    category: input.category,
    note: input.note?.trim() || null,
    spent_at: input.spentAt,
    spent_time: nowHm(),
    type: 'loan',
    account_id: input.accountId,
    counterparty_name: input.personName,
    loan_id: input.loanId,
    count_in_budget: Boolean(input.countInBudget),
  });
}

async function restoreLoanSnapshot(loan: Loan): Promise<void> {
  const rollback: Record<string, unknown> = {
    remaining: loan.remaining,
    accrued_interest: loan.accrued_interest ?? 0,
    status: loan.status,
    interest_paid_total: loan.interest_paid_total ?? 0,
  };
  const result = await supabase.from('loans').update(rollback).eq('id', loan.id);
  if (result.error && !supportsInterestColumns(result.error.message)) {
    await supabase
      .from('loans')
      .update({ remaining: loan.remaining, status: loan.status })
      .eq('id', loan.id);
  }
}

async function revertPostedLoanLedgers(rows: Expense[]): Promise<void> {
  for (const row of [...rows].reverse()) {
    try {
      await deleteDeviceExpense(row.user_id, row.id);
      await enqueueDelete('expenses', row.id, row.user_id);
    } catch {
      // best-effort rollback
    }
    if (!row.account_id) continue;
    const delta = isLoanMoneyInCategory(row.category) ? -row.amount : row.amount;
    await applyBalanceMoves([{ id: row.account_id, delta }], {
      allowArchived: true,
      allowMissing: true,
    }).catch(() => undefined);
  }
}

async function removeLoanLedgerExpense(userId: string, expenseId: string): Promise<void> {
  await deleteDeviceExpense(userId, expenseId);
  await enqueueDelete('expenses', expenseId, userId);
}

/** Overlay lifetime interest paid from payment rows (heals pre-v18 loans). */
async function overlayInterestPaidTotals(loans: Loan[]): Promise<Loan[]> {
  if (!loans.length) return loans;
  const userId = loans[0]?.user_id || getSessionCacheUser();
  if (!userId) return loans;
  const data = await listDevicePayments(userId);
  const sums = new Map<string, number>();
  for (const row of data) {
    sums.set(row.loan_id, roundMoney((sums.get(row.loan_id) ?? 0) + Number(row.interest_amount ?? 0)));
  }
  return loans.map((loan) => {
    const computed = sums.get(loan.id) ?? 0;
    const stored = roundMoney(loan.interest_paid_total ?? 0);
    if (Math.abs(computed - stored) < 0.001) return loan;
    // Display-only — persisting on every Loans tab focus caused heavy lag.
    return { ...loan, interest_paid_total: computed };
  });
}

async function hydrateLoan(row: Record<string, unknown>, syncInterest = true): Promise<Loan> {
  let loan = mapLoan(row);
  if (syncInterest && loan.status !== 'paid' && accruesInterest(loan)) {
    const today = toDateInputValue(new Date());
    // Skip disk writes when interest was already synced today.
    if (loan.last_interest_calc !== today) {
      loan = await syncLoanInterest(loan);
    }
  }
  return loan;
}

export async function listLoans(): Promise<Loan[]> {
  if (isGuest()) return cacheSet('loans', [] as Loan[]);
  const userId = getSessionCacheUser();
  if (!userId) return cacheSet('loans', [] as Loan[]);
  await ensureLocalHydrated(userId);
  const rows = await listDeviceLoans(userId);
  const loans = await Promise.all(rows.map((row) => hydrateLoan(row as unknown as Record<string, unknown>)));
  // Sync in background — awaiting it on every Loans tab focus made the screen feel stuck.
  void requestSync(userId);
  return cacheSet('loans', await overlayInterestPaidTotals(loans));
}

export type LoanPerson = { name: string; openCount: number };

/** Unique people from existing loans, so new loans can reuse the same name. */
export async function listLoanPeople(): Promise<LoanPerson[]> {
  if (isGuest()) return [];
  const userId = getSessionCacheUser();
  if (!userId) return [];
  await ensureLocalHydrated(userId);
  // Lightweight — avoid full interest hydrate on every loan-form mount.
  const loans = await listDeviceLoans(userId);
  const map = new Map<string, LoanPerson>();
  for (const row of loans) {
    const raw = String(row.person_name ?? '').trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    const prev = map.get(key);
    const open = row.status === 'paid' ? 0 : 1;
    if (prev) prev.openCount += open;
    else map.set(key, { name: raw, openCount: open });
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Reuse the stored spelling when the typed name matches an existing person. */
export function canonicalPersonName(input: string, people: LoanPerson[]): string {
  const needle = input.trim();
  if (!needle) return needle;
  const found = people.find((p) => p.name.toLowerCase() === needle.toLowerCase());
  return found?.name ?? needle;
}

export async function getLoan(id: string): Promise<Loan | null> {
  if (isGuest()) return null;
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return null;
  await ensureLocalHydrated(userId);
  const local = await getDeviceLoan(userId, id);
  if (local) {
    const loan = await hydrateLoan(local as unknown as Record<string, unknown>);
    const [healed] = await overlayInterestPaidTotals([loan]);
    return healed;
  }
  try {
    const { data, error } = await supabase.from('loans').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const loan = await hydrateLoan(data as Record<string, unknown>);
    const [healed] = await overlayInterestPaidTotals([loan]);
    return healed;
  } catch {
    return null;
  }
}

export async function listLoanPayments(loanId: string): Promise<LoanPayment[]> {
  if (isGuest()) return [];
  const userId = getSessionCacheUser();
  if (!userId || isGuestUserId(userId)) return [];
  await ensureLocalHydrated(userId);
  return listDevicePayments(userId, loanId);
}

export async function listLoanPaymentsForLoans(loanIds: string[]): Promise<LoanPayment[]> {
  if (loanIds.length === 0) return [];
  const userId = getSessionCacheUser();
  if (userId) {
    const all = await listDevicePayments(userId);
    return all
      .filter((p) => loanIds.includes(p.loan_id))
      .sort((a, b) => a.paid_at.localeCompare(b.paid_at) || a.created_at.localeCompare(b.created_at));
  }
  const { data, error } = await supabase
    .from('loan_payments')
    .select('*')
    .in('loan_id', loanIds)
    .order('paid_at', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapPayment);
}

function normalizeInterestInput(input: {
  interest_rate?: number | null;
  interest_period?: LoanInterestPeriod | null;
  interest_grace_days?: number;
  interest_cap_pct?: number | null;
  due_date?: string | null;
}) {
  const rate = input.interest_rate == null ? null : roundMoney(input.interest_rate);
  if (rate == null || rate <= 0) {
    return {
      interest_rate: null,
      interest_period: null,
      interest_grace_days: 0,
      interest_cap_pct: null,
    };
  }
  if (!input.due_date) {
    throw new Error('Set a due date to charge interest after it passes.');
  }
  if (rate > 100) throw new Error('Interest rate looks too high. Enter a percent like 2 for 2%.');
  const cap =
    input.interest_cap_pct == null || input.interest_cap_pct <= 0
      ? null
      : roundMoney(input.interest_cap_pct);
  if (cap != null && cap > 100) {
    throw new Error('Interest cap cannot exceed 100% of the original amount.');
  }
  return {
    interest_rate: rate,
    interest_period: input.interest_period ?? 'monthly',
    interest_grace_days: Math.max(0, Math.min(90, Math.round(input.interest_grace_days ?? 0))),
    interest_cap_pct: cap,
  };
}

/** Move the original loan money (and origin bank fee) from one account to another. */
async function relocateLoanOrigin(loan: Loan, newAccountId: string) {
  await assertAccountUsable(newAccountId);
  const { data, error } = await supabase.from('expenses').select('*').eq('loan_id', loan.id);
  if (error) throw new Error(error.message);
  const originDate = loan.originated_at;
  const rows = (data ?? []).filter((row) => {
    const cat = String(row.category ?? '');
    const accountId = row.account_id == null ? null : String(row.account_id);
    if (accountId !== loan.account_id) return false;
    if (cat === LOAN_LENT || cat === LOAN_BORROWED) return true;
    return cat === BANK_FEE && String(row.spent_at ?? '') === originDate;
  });
  const moves: { id: string; delta: number }[] = [];
  for (const row of rows) {
    const mapped = {
      type: (row.type as Expense['type']) ?? undefined,
      amount: Number(row.amount),
      account_id: row.account_id == null ? null : String(row.account_id),
      to_account_id: row.to_account_id == null ? null : String(row.to_account_id),
      category: String(row.category ?? ''),
      fee_amount: Number(row.fee_amount ?? 0),
    };
    const reverse = movesFromDeltas(ledgerDeltas(mapped)).map((m) => ({
      id: m.id,
      delta: -m.delta,
    }));
    moves.push(...reverse, ...movesFromDeltas(ledgerDeltas({ ...mapped, account_id: newAccountId })));
  }
  await applyBalanceMoves(moves);
  for (const row of rows) {
    const { error: up } = await supabase
      .from('expenses')
      .update({ account_id: newAccountId })
      .eq('id', String(row.id));
    if (up) throw new Error(up.message);
  }
  cacheInvalidate('accounts', 'expenses');
}

/** Update loan details only (name, note, due date, default linked account). Amount/remaining change via payments. */
export async function updateLoan(input: {
  id: string;
  person_name: string;
  note?: string | null;
  due_date?: string | null;
  account_id?: string | null;
  interest_rate?: number | null;
  interest_period?: LoanInterestPeriod | null;
  interest_grace_days?: number;
  interest_cap_pct?: number | null;
  interest_frozen?: boolean;
  /** When the linked account changes, move the original loan money (+ origin fee). */
  moveWallet?: boolean;
}): Promise<void> {
  const person = input.person_name.trim();
  if (!person) throw new Error('Enter a person name.');
  const previous = await getLoan(input.id);
  if (!previous) throw new Error('Loan not found.');

  const nextAccountId = input.account_id || null;
  if (
    input.moveWallet &&
    previous.account_id &&
    nextAccountId &&
    previous.account_id !== nextAccountId
  ) {
    await relocateLoanOrigin(previous, nextAccountId);
  }

  const interest = normalizeInterestInput({
    interest_rate: input.interest_rate,
    interest_period: input.interest_period,
    interest_grace_days: input.interest_grace_days,
    interest_cap_pct: input.interest_cap_pct,
    due_date: input.due_date ?? previous.due_date,
  });

  const interestOff = interest.interest_rate == null;
  const frozen = interestOff ? false : Boolean(input.interest_frozen ?? previous.interest_frozen);
  const nextAccrued = interestOff
    ? 0
    : capAccruedInterest(
        {
          amount: previous.amount,
          interest_cap_pct: interest.interest_cap_pct,
          interest_paid_total: previous.interest_paid_total,
        },
        previous.accrued_interest ?? 0
      );

  const nextLoan: Loan = {
    ...previous,
    person_name: person,
    note: input.note?.trim() || null,
    due_date: input.due_date || null,
    account_id: input.account_id || null,
    interest_rate: interest.interest_rate ?? null,
    interest_period: interest.interest_period ?? null,
    interest_grace_days: Number(interest.interest_grace_days ?? 0),
    interest_cap_pct: interest.interest_cap_pct ?? null,
    interest_frozen: frozen,
    accrued_interest: nextAccrued,
    status: loanStatus(previous.amount, previous.remaining, nextAccrued),
    last_interest_calc: interestOff ? null : previous.last_interest_calc,
  };
  await upsertDeviceLoan(previous.user_id, nextLoan);
  await enqueuePut('loans', nextLoan, previous.user_id);

  if (previous.person_name !== person) {
    const rows = (await listDeviceExpenses(previous.user_id)).filter((e) => e.loan_id === input.id);
    const autoNotes = new Set([
      `${LOAN_LENT} · ${previous.person_name}`,
      `${LOAN_BORROWED} · ${previous.person_name}`,
      `${LOAN_RECEIVED} · ${previous.person_name}`,
      `${LOAN_REPAID} · ${previous.person_name}`,
      `${LOAN_INTEREST_RECEIVED} · ${previous.person_name}`,
      `${LOAN_INTEREST_PAID} · ${previous.person_name}`,
    ]);
    for (const row of rows) {
      const nextNote = autoNotes.has(String(row.note ?? ''))
        ? `${row.category} · ${person}`
        : row.note;
      const updated = { ...row, counterparty_name: person, note: nextNote };
      await upsertDeviceExpense(previous.user_id, updated);
      await enqueuePut('expenses', updated, previous.user_id);
    }
  }
  void requestSync(previous.user_id);
  cacheInvalidate('loans');
  cacheInvalidate('expenses');
}

export async function createLoan(input: {
  userId: string;
  person_name: string;
  direction: 'lent' | 'borrowed';
  amount: number;
  remaining?: number;
  note?: string;
  originated_at?: string;
  due_date?: string | null;
  account_id?: string | null;
  interest_rate?: number | null;
  interest_period?: LoanInterestPeriod | null;
  interest_grace_days?: number;
  interest_cap_pct?: number | null;
  /** Bank/wallet fee taken when sending or receiving the original amount. */
  fee_amount?: number;
  /** When false, skip wallet + Home ledger (past loans already settled outside the app). */
  adjustBalance?: boolean;
  /** When true, the origin ledger counts toward monthly spend (lent) or income (borrowed). */
  count_in_budget?: boolean;
}): Promise<Loan> {
  if (isGuest() || isGuestUserId(input.userId)) {
    throw new Error('Create an account to track loans.');
  }
  const person = input.person_name.trim();
  if (!person) throw new Error('Enter a person name.');
  const amount = roundMoney(input.amount);
  if (amount <= 0) throw new Error('Enter a valid amount.');
  const remaining = roundMoney(input.remaining ?? amount);
  if (remaining < 0 || remaining > amount) {
    throw new Error('Remaining must be between 0 and the original amount.');
  }
  if (!input.account_id) throw new Error('Choose an account linked to this loan.');
  const originDate = input.originated_at ?? toDateInputValue(new Date());
  const fee = roundMoney(input.fee_amount ?? 0);
  if (fee < 0) throw new Error('Fee cannot be negative.');
  const interest = normalizeInterestInput({
    interest_rate: input.interest_rate,
    interest_period: input.interest_period,
    interest_grace_days: input.interest_grace_days,
    interest_cap_pct: input.interest_cap_pct,
    due_date: input.due_date,
  });

  const moveWallet = input.adjustBalance !== false;
  if (moveWallet) {
    await assertAccountUsable(input.account_id);
    if (input.direction === 'lent') {
      await assertSufficientFunds(input.account_id, amount + fee);
    }
  }

  const status = loanStatus(amount, remaining, 0);
  const now = new Date().toISOString();
  let loan: Loan = {
    id: newUuid(),
    user_id: input.userId,
    person_name: person,
    direction: input.direction,
    amount,
    remaining,
    note: input.note?.trim() || null,
    originated_at: originDate,
    due_date: input.due_date || null,
    account_id: input.account_id,
    status,
    written_off: false,
    written_off_principal: 0,
    written_off_interest: 0,
    interest_rate: interest.interest_rate ?? null,
    interest_period: interest.interest_period ?? null,
    interest_grace_days: Number(interest.interest_grace_days ?? 0),
    accrued_interest: 0,
    last_interest_calc: null,
    interest_cap_pct: interest.interest_cap_pct ?? null,
    interest_frozen: false,
    interest_paid_total: 0,
    created_at: now,
  };
  await upsertDeviceLoan(input.userId, loan);
  await enqueuePut('loans', loan, input.userId);

  if (moveWallet) {
    const posted: Expense[] = [];
    try {
      const origin = await postLoanLedger({
        userId: input.userId,
        loanId: loan.id,
        personName: person,
        accountId: input.account_id,
        amount,
        category: input.direction === 'lent' ? LOAN_LENT : LOAN_BORROWED,
        spentAt: originDate,
        note: input.note,
        countInBudget: Boolean(input.count_in_budget),
      });
      if (origin) posted.push(origin);
      if (fee > 0) {
        posted.push(
          await createExpense(input.userId, {
            amount: fee,
            category: BANK_FEE,
            note: input.note?.trim() || 'Bank fee',
            spent_at: originDate,
            type: 'expense',
            account_id: input.account_id,
            counterparty_name: person,
            loan_id: loan.id,
          })
        );
      }
    } catch (err) {
      await revertPostedLoanLedgers(posted);
      throw err;
    }
  } else if (remaining < amount) {
    const settledPart = roundMoney(amount - remaining);
    const payment: LoanPayment = {
      id: newUuid(),
      loan_id: loan.id,
      user_id: input.userId,
      amount: settledPart,
      principal_amount: settledPart,
      interest_amount: 0,
      account_id: input.account_id,
      paid_at: originDate,
      note: 'Recorded as already settled before tracking.',
      created_at: now,
      fee_amount: 0,
    };
    await upsertDevicePayment(input.userId, payment);
    await enqueuePut('loan_payments', payment, input.userId);
  }

  if (accruesInterest(loan)) {
    loan = await syncLoanInterest(loan);
  }

  cacheInvalidate('loans');
  cacheInvalidate('expenses');
  return loan;
}

export async function addLoanPayment(input: {
  userId: string;
  loan: Loan;
  amount: number;
  account_id?: string | null;
  note?: string;
  paid_at: string;
  fee_amount?: number;
  /** When true, payment ledgers count toward monthly spend (you repay) or income (they pay you). */
  count_in_budget?: boolean;
}): Promise<void> {
  const amount = roundMoney(input.amount);
  const fee = roundMoney(input.fee_amount ?? 0);
  if (amount <= 0) throw new Error('Enter a valid amount.');
  if (fee < 0) throw new Error('Fee cannot be negative.');
  if (!input.account_id) {
    throw new Error('Choose an account for this payment.');
  }

  return withLoanWriteLock(input.loan.id, async () => {
    let fresh = await getLoan(input.loan.id);
    if (!fresh) throw new Error('Loan not found.');
    if (fresh.status === 'paid' || (fresh.remaining <= 0 && (fresh.accrued_interest ?? 0) <= 0)) {
      throw new Error('This loan is already settled.');
    }

    const totalDue = loanTotalDue(fresh);
    if (amount > totalDue) {
      throw new Error(`Payment cannot exceed total due (${totalDue}).`);
    }

    const split = allocatePayment(fresh, amount);
    if (split.nextRemaining < 0) {
      throw new Error('Payment exceeds remaining principal.');
    }

    await assertAccountUsable(input.account_id!);
    const moneyOut = fresh.direction === 'borrowed';
    if (!moneyOut && fee >= amount) {
      throw new Error('Fee must be less than the amount received.');
    }
    if (moneyOut) {
      await assertSufficientFunds(input.account_id!, amount + fee);
    }

    // Re-read under the lock so concurrent taps cannot share the same remaining.
    const locked = await getDeviceLoan(input.userId, fresh.id);
    if (!locked) throw new Error('Loan not found.');
    if (
      Math.abs(locked.remaining - fresh.remaining) > 0.001 ||
      Math.abs((locked.accrued_interest ?? 0) - (fresh.accrued_interest ?? 0)) > 0.001
    ) {
      throw new Error('This loan was just updated. Try again.');
    }
    fresh = locked;
    const lockedSplit = allocatePayment(fresh, amount);
    if (lockedSplit.nextRemaining < 0) {
      throw new Error('Payment exceeds remaining principal.');
    }

    const status = loanStatus(fresh.amount, lockedSplit.nextRemaining, lockedSplit.nextAccrued);
    const now = new Date().toISOString();
    const nextLoan: Loan = {
      ...fresh,
      remaining: lockedSplit.nextRemaining,
      accrued_interest: lockedSplit.nextAccrued,
      status,
      written_off: false,
      interest_paid_total: roundMoney((fresh.interest_paid_total ?? 0) + lockedSplit.toInterest),
    };
    await upsertDeviceLoan(input.userId, nextLoan);
    await enqueuePut('loans', nextLoan, input.userId);

    const payment: LoanPayment = {
      id: newUuid(),
      loan_id: fresh.id,
      user_id: input.userId,
      amount,
      interest_amount: lockedSplit.toInterest,
      principal_amount: lockedSplit.toPrincipal,
      account_id: input.account_id!,
      note: input.note?.trim() || null,
      paid_at: input.paid_at,
      created_at: now,
      fee_amount: fee,
    };
    await upsertDevicePayment(input.userId, payment);
    await enqueuePut('loan_payments', payment, input.userId);

    const posted: Expense[] = [];
    try {
      const receive = fresh.direction === 'lent';
      if (lockedSplit.toInterest > 0) {
        const row = await postLoanLedger({
          userId: input.userId,
          loanId: fresh.id,
          personName: fresh.person_name,
          accountId: input.account_id!,
          amount: lockedSplit.toInterest,
          category: receive ? LOAN_INTEREST_RECEIVED : LOAN_INTEREST_PAID,
          spentAt: input.paid_at,
          note: input.note,
          countInBudget: Boolean(input.count_in_budget),
        });
        if (row) posted.push(row);
      }
      if (lockedSplit.toPrincipal > 0) {
        const row = await postLoanLedger({
          userId: input.userId,
          loanId: fresh.id,
          personName: fresh.person_name,
          accountId: input.account_id!,
          amount: lockedSplit.toPrincipal,
          category: receive ? LOAN_RECEIVED : LOAN_REPAID,
          spentAt: input.paid_at,
          note: input.note,
          countInBudget: Boolean(input.count_in_budget),
        });
        if (row) posted.push(row);
      }
      if (fee > 0) {
        const feeRow = await createExpense(input.userId, {
          amount: fee,
          category: BANK_FEE,
          note: input.note?.trim() || 'Bank fee',
          spent_at: input.paid_at,
          type: 'expense',
          account_id: input.account_id!,
          counterparty_name: fresh.person_name,
          loan_id: fresh.id,
        });
        posted.push(feeRow);
      }
    } catch (err) {
      await revertPostedLoanLedgers(posted);
      await deleteDevicePayment(input.userId, payment.id);
      await enqueueDelete('loan_payments', payment.id, input.userId);
      await upsertDeviceLoan(input.userId, fresh);
      await enqueuePut('loans', fresh, input.userId);
      throw err;
    }

    void requestSync(input.userId);
    cacheInvalidate('loans');
    cacheInvalidate('expenses');
  });
}

/** Forgive remaining. Wallet does not change. Delete is blocked — use this instead. */
export async function writeOffLoan(id: string): Promise<void> {
  const loan = await getLoan(id);
  if (!loan) throw new Error('Loan not found.');
  if (loan.status === 'paid' || (loan.remaining <= 0 && (loan.accrued_interest ?? 0) <= 0)) {
    throw new Error('This loan is already settled.');
  }
  const principal = roundMoney(loan.remaining);
  const interest = roundMoney(loan.accrued_interest ?? 0);
  const next: Loan = {
    ...loan,
    remaining: 0,
    accrued_interest: 0,
    status: 'paid',
    written_off: true,
    written_off_principal: principal,
    written_off_interest: interest,
    last_interest_calc: toDateInputValue(new Date()),
  };
  await upsertDeviceLoan(loan.user_id, next);
  await enqueuePut('loans', next, loan.user_id);
  void requestSync(loan.user_id);
  cacheInvalidate('loans');
}

/** Restore a written-off loan. Wallet still does not change. */
export async function undoWriteOffLoan(id: string): Promise<void> {
  const loan = await getLoan(id);
  if (!loan) throw new Error('Loan not found.');
  if (loan.status !== 'paid' || !loan.written_off) {
    throw new Error('This loan was not written off.');
  }

  let principal = roundMoney(loan.written_off_principal ?? 0);
  let interest = roundMoney(loan.written_off_interest ?? 0);
  if (principal <= 0 && interest <= 0) {
    const payments = await listLoanPayments(id).catch(() => []);
    const principalPaid = roundMoney(
      payments.reduce((sum, p) => sum + (p.principal_amount ?? p.amount - (p.interest_amount ?? 0)), 0)
    );
    principal = roundMoney(Math.max(0, loan.amount - principalPaid));
    interest = 0;
  }
  if (principal <= 0 && interest <= 0) {
    throw new Error('Nothing left to restore. This write-off had no remaining balance saved.');
  }

  const payload: Record<string, unknown> = {
    remaining: principal,
    accrued_interest: interest,
    status: loanStatus(loan.amount, principal, interest),
    written_off: false,
    written_off_principal: 0,
    written_off_interest: 0,
    last_interest_calc: toDateInputValue(new Date()),
  };
  let result = await supabase.from('loans').update(payload).eq('id', id).eq('status', 'paid').select('id');
  if (result.error && !supportsWriteOffSnapshot(result.error.message)) {
    delete payload.written_off_principal;
    delete payload.written_off_interest;
    result = await supabase.from('loans').update(payload).eq('id', id).eq('status', 'paid').select('id');
  }
  if (result.error && !supportsInterestColumns(result.error.message)) {
    result = await supabase
      .from('loans')
      .update({ remaining: principal, status: loanStatus(loan.amount, principal, 0), written_off: false })
      .eq('id', id)
      .eq('status', 'paid')
      .select('id');
  }
  const { data, error } = result;
  if (error) throw new Error(error.message);
  if (!data?.length) {
    throw new Error('This loan was just updated. Try again.');
  }
  cacheInvalidate('loans');
}

export async function undoLatestLoanPayment(input: { userId: string; loanId: string }): Promise<void> {
  return withLoanWriteLock(input.loanId, async () => {
    const loan = await getLoan(input.loanId);
    if (!loan) throw new Error('Loan not found.');

    const payments = await listLoanPayments(input.loanId);
    const latest = payments[0];
    if (!latest) throw new Error('No payment found to undo.');
    if (!latest.account_id) throw new Error('This payment has no account and cannot be reversed safely.');

    const interestPart = roundMoney(latest.interest_amount ?? 0);
    const storedPrincipal = roundMoney(latest.principal_amount ?? 0);
    const principalPart = roundMoney(
      storedPrincipal > 0 || latest.amount <= interestPart + 0.001
        ? storedPrincipal
        : latest.amount - interestPart
    );
    const feePart = roundMoney(latest.fee_amount ?? 0);

    await assertAccountUsable(latest.account_id);
    if (loan.direction === 'lent') {
      await assertSufficientFunds(latest.account_id, roundMoney(latest.amount - feePart));
    }

    const undoBalance = await applyBalanceMoves([
      {
        id: latest.account_id,
        delta:
          loan.direction === 'lent'
            ? -roundMoney(latest.amount - feePart)
            : roundMoney(latest.amount + feePart),
      },
    ]);

    try {
      const nextRemaining = roundMoney(Math.min(loan.amount, loan.remaining + principalPart));
      const nextAccrued = roundMoney((loan.accrued_interest ?? 0) + interestPart);
      const nextStatus = loanStatus(loan.amount, nextRemaining, nextAccrued);
      const nextPaidInterest = roundMoney(Math.max(0, (loan.interest_paid_total ?? 0) - interestPart));

      const nextLoan: Loan = {
        ...loan,
        remaining: nextRemaining,
        accrued_interest: nextAccrued,
        status: nextStatus,
        written_off: false,
        interest_paid_total: nextPaidInterest,
      };
      await upsertDeviceLoan(input.userId, nextLoan);
      await enqueuePut('loans', nextLoan, input.userId);

      await deleteDevicePayment(input.userId, latest.id);
      await enqueueDelete('loan_payments', latest.id, input.userId);

      const categories =
        loan.direction === 'lent'
          ? [LOAN_INTEREST_RECEIVED, LOAN_RECEIVED]
          : [LOAN_INTEREST_PAID, LOAN_REPAID];

      const expenses = await listDeviceExpenses(input.userId);
      const usedExpenseIds = new Set<string>();

      for (const category of categories) {
        const part = category.includes('Interest') ? interestPart : principalPart;
        if (part <= 0) continue;
        const candidates = expenses
          .filter(
            (e) =>
              e.loan_id === loan.id &&
              e.category === category &&
              Math.abs(e.amount - part) < 0.001 &&
              e.account_id === latest.account_id &&
              e.spent_at === latest.paid_at &&
              !usedExpenseIds.has(e.id)
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        const preferred =
          candidates.find((e) => e.created_at >= latest.created_at) ?? candidates[0];
        if (!preferred) continue;
        usedExpenseIds.add(preferred.id);
        await removeLoanLedgerExpense(input.userId, preferred.id);
      }

      if (feePart > 0) {
        const feeCandidates = expenses
          .filter(
            (e) =>
              e.loan_id === loan.id &&
              e.category === BANK_FEE &&
              Math.abs(e.amount - feePart) < 0.001 &&
              e.account_id === latest.account_id &&
              e.spent_at === latest.paid_at &&
              !usedExpenseIds.has(e.id)
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        const feeRow = feeCandidates.find((e) => e.created_at >= latest.created_at) ?? feeCandidates[0];
        if (feeRow) {
          usedExpenseIds.add(feeRow.id);
          await removeLoanLedgerExpense(input.userId, feeRow.id);
        }
      }
    } catch (err) {
      await undoBalance();
      throw err;
    }

    void requestSync(input.userId);
    cacheInvalidate('loans');
    cacheInvalidate('expenses');
    cacheInvalidate('accounts');
  });
}

export async function voidLoan(input: { userId: string; loanId: string }): Promise<void> {
  const loan = await getLoan(input.loanId);
  if (!loan) throw new Error('Loan not found.');
  const localPayments = await listLoanPayments(input.loanId);
  if (localPayments.length > 0) {
    throw new Error('This loan has payment history. Use repayment/write-off instead of void.');
  }
  if (!loan.account_id) {
    throw new Error('This loan has no linked account to reverse.');
  }
  await assertAccountUsable(loan.account_id);
  const linkedRows = (await listDeviceExpenses(input.userId)).filter((e) => e.loan_id === loan.id);
  const feeTotal = roundMoney(
    linkedRows
      .filter((row) => String(row.category) === BANK_FEE)
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0)
  );
  if (loan.direction === 'borrowed') {
    await assertSufficientFunds(loan.account_id, roundMoney(Math.max(0, loan.amount - feeTotal)));
  }

  const undoBalance = await applyBalanceMoves([
    {
      id: loan.account_id,
      delta:
        loan.direction === 'lent'
          ? roundMoney(loan.amount + feeTotal)
          : roundMoney(-loan.amount + feeTotal),
    },
  ]);
  try {
    for (const row of linkedRows) {
      await removeLoanLedgerExpense(input.userId, row.id);
    }
    await deleteDeviceLoan(input.userId, loan.id);
    await enqueueDelete('loans', loan.id, input.userId);
  } catch (err) {
    await undoBalance();
    throw err;
  }

  void requestSync(input.userId);
  cacheInvalidate('loans');
  cacheInvalidate('expenses');
  cacheInvalidate('accounts');
}

export function loanTotals(loans: Loan[]) {
  const open = loans.filter((l) => l.status !== 'paid');
  const owedToMe = open
    .filter((l) => l.direction === 'lent')
    .reduce((s, l) => s + loanTotalDue(l), 0);
  const iOwe = open
    .filter((l) => l.direction === 'borrowed')
    .reduce((s, l) => s + loanTotalDue(l), 0);
  return { owedToMe, iOwe, net: owedToMe - iOwe };
}

/** Open: overdue first, then soonest due, then no date; then highest amount due. Settled: newest first. */
export function sortLoansForSection(loans: Loan[], section: 'lent' | 'borrowed' | 'history'): Loan[] {
  const today = toDateInputValue(new Date());
  return [...loans].sort((a, b) => {
    if (section === 'history') {
      return (b.originated_at || b.created_at).localeCompare(a.originated_at || a.created_at);
    }
    const bucket = (loan: Loan) => {
      if (isLoanOverdue(loan, today)) return 0;
      if (loan.due_date) return 1;
      return 2;
    };
    const byBucket = bucket(a) - bucket(b);
    if (byBucket !== 0) return byBucket;
    if (a.due_date && b.due_date && a.due_date !== b.due_date) {
      return a.due_date.localeCompare(b.due_date);
    }
    const byDue = loanTotalDue(b) - loanTotalDue(a);
    if (Math.abs(byDue) > 0.001) return byDue;
    return a.person_name.localeCompare(b.person_name);
  });
}

/** Human-readable due summary for reminders. */
export function loanDueSummary(loan: Loan): string {
  const total = loanTotalDue(loan);
  const interest = roundMoney(loan.accrued_interest ?? 0);
  if (interest > 0) {
    return `${loan.person_name}: ${total} total (${interest} interest)`;
  }
  return `${loan.person_name}: ${total}`;
}

/** Open loan whose due date is before today (calendar day). */
export function isLoanOverdue(loan: Pick<Loan, 'due_date' | 'status'>, today = toDateInputValue(new Date())) {
  if (loan.status === 'paid' || !loan.due_date) return false;
  return loan.due_date < today;
}
