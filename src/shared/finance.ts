/**
 * Bowl Sowl Finance – shared model, rules and calculations (client + server).
 * All amounts are decimal strings; all maths uses decimal.js (never floating point).
 */
import Decimal from 'decimal.js';

/* ------------------------------------------------------------------ */
/* Accounts                                                            */
/* ------------------------------------------------------------------ */

export type AccountType = 'cash' | 'upi' | 'bank' | 'other';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  openingBalance: string; // ₹ at the accounting start date
  archived?: boolean;
  createdAt: number;
}

export interface AccountsDoc {
  version: number;
  accounts: Account[];
}

export interface FinanceSettings {
  version: number;
  /** Counter sales from this date (IST, YYYY-MM-DD) onward are part of the books. */
  startDate: string;
  cashSalesAccountId: string;
  upiSalesAccountId: string;
}

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  cash: 'Cash in hand',
  upi: 'UPI / PhonePe',
  bank: 'Bank account',
  other: 'Other',
};

export function defaultAccounts(now: number): Account[] {
  return [
    { id: 'cash', name: 'Cash in hand', type: 'cash', openingBalance: '0.00', createdAt: now },
    { id: 'upi', name: 'UPI / PhonePe', type: 'upi', openingBalance: '0.00', createdAt: now },
    { id: 'bank', name: 'Bank account', type: 'bank', openingBalance: '0.00', createdAt: now },
  ];
}

/* ------------------------------------------------------------------ */
/* Transactions                                                        */
/* ------------------------------------------------------------------ */

/**
 * investment  – owner/partner money put into the business (capital, never revenue)
 * withdrawal  – owner takes money out (drawings, never an operating expense)
 * income      – manual income other than counter sales (counter sales come from orders)
 * expense     – money spent (direct costs, operating, assets, financing)
 * refund      – money returned to a customer (reduces revenue)
 * transfer    – between own accounts (never income or expense)
 * adjustment  – manual correction after reviewing a difference
 */
export type TxnType = 'investment' | 'withdrawal' | 'income' | 'expense' | 'refund' | 'transfer' | 'adjustment';

/** How a category is treated in reports. */
export type TxnClass =
  | 'capital' // investment
  | 'drawings' // owner/capital withdrawal
  | 'other_income' // income that is not counter sales
  | 'financing_in' // loan received
  | 'direct' // ingredients/packaging/consumables/wastage – cash only (profit uses recipe cost of bowls sold)
  | 'operating' // rent, salaries… – reduces net operating profit
  | 'finance_cost' // loan interest, bank charges – reduces net profit
  | 'capex' // equipment, furniture – asset, not an operating expense
  | 'financing_out' // loan principal repayment – not an expense
  | 'refund'
  | 'transfer'
  | 'adjustment';

export interface Category {
  name: string;
  type: TxnType;
  cls: TxnClass;
  group: string;
}

export const CATEGORIES: Category[] = [
  // Investments
  ...['Initial investment', 'Additional owner investment', 'Partner contribution', 'Working capital', 'Equipment investment', 'Infrastructure investment', 'Other capital'].map(
    (name) => ({ name, type: 'investment' as const, cls: 'capital' as const, group: 'Investment' }),
  ),
  // Withdrawals
  { name: 'Owner withdrawal', type: 'withdrawal', cls: 'drawings', group: 'Withdrawals' },
  { name: 'Capital withdrawal', type: 'withdrawal', cls: 'drawings', group: 'Withdrawals' },
  // Other income
  { name: 'Catering / bulk order', type: 'income', cls: 'other_income', group: 'Other income' },
  { name: 'Event / stall income', type: 'income', cls: 'other_income', group: 'Other income' },
  { name: 'Interest received', type: 'income', cls: 'other_income', group: 'Other income' },
  { name: 'Other business income', type: 'income', cls: 'other_income', group: 'Other income' },
  { name: 'Loan received', type: 'income', cls: 'financing_in', group: 'Loans' },
  // Expenses – direct costs
  ...['Ingredients', 'Packaging', 'Consumables', 'Wastage'].map((name) => ({ name, type: 'expense' as const, cls: 'direct' as const, group: 'Direct costs' })),
  // Expenses – operating
  ...['Rent', 'Electricity', 'Water', 'Internet', 'Salaries', 'Transportation', 'Marketing', 'Advertising', 'Maintenance', 'Miscellaneous'].map(
    (name) => ({ name, type: 'expense' as const, cls: 'operating' as const, group: 'Operating expenses' }),
  ),
  // Expenses – assets
  ...['Equipment', 'Furniture', 'Appliances', 'Kitchen setup'].map((name) => ({ name, type: 'expense' as const, cls: 'capex' as const, group: 'Assets (capital expenditure)' })),
  // Expenses – financial
  { name: 'Loan interest', type: 'expense', cls: 'finance_cost', group: 'Financial' },
  { name: 'Bank charges', type: 'expense', cls: 'finance_cost', group: 'Financial' },
  { name: 'Loan principal repayment', type: 'expense', cls: 'financing_out', group: 'Financial' },
  // System types
  { name: 'Customer refund', type: 'refund', cls: 'refund', group: 'Refunds' },
  { name: 'Transfer', type: 'transfer', cls: 'transfer', group: 'Transfers' },
  { name: 'Cash deposit to bank', type: 'transfer', cls: 'transfer', group: 'Transfers' },
  { name: 'Cash withdrawal from bank', type: 'transfer', cls: 'transfer', group: 'Transfers' },
  { name: 'UPI settlement to bank', type: 'transfer', cls: 'transfer', group: 'Transfers' },
  { name: 'Balance correction', type: 'adjustment', cls: 'adjustment', group: 'Adjustments' },
  { name: 'Cash discrepancy', type: 'adjustment', cls: 'adjustment', group: 'Adjustments' },
  { name: 'Opening balance correction', type: 'adjustment', cls: 'adjustment', group: 'Adjustments' },
];

export const categoriesFor = (type: TxnType) => CATEGORIES.filter((c) => c.type === type);
export const categoryOf = (type: TxnType, name: string) => CATEGORIES.find((c) => c.type === type && c.name === name);

export type PayMethod = 'cash' | 'upi' | 'bank' | 'card' | 'other';
export const PAY_METHOD_LABEL: Record<PayMethod, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', card: 'Card', other: 'Other' };

export interface Txn {
  id: string;
  type: TxnType;
  date: string; // YYYY-MM-DD (IST business date)
  amount: string; // always positive, 2 dp
  category: string;
  description?: string;
  accountId: string; // money in → this account; money out → from this account; transfer → from
  toAccountId?: string; // transfer only
  direction?: 'in' | 'out'; // adjustment only
  method?: PayMethod;
  status?: 'paid' | 'pending'; // expenses: pending = not paid yet (no money moved)
  vendor?: string; // expense
  investor?: string; // investment / withdrawal
  reference?: string; // income / refund (e.g. order id)
  orderId?: string; // refund
  notes?: string;
  attachmentId?: string;
  source?: { type: 'purchase' | 'recurring'; id: string };
  createdAt: number;
  updatedAt: number;
}

export type TxnInput = Omit<Txn, 'id' | 'createdAt' | 'updatedAt'>;

export interface Recurring {
  id: string;
  name: string;
  category: string; // expense category
  amount: string;
  accountId: string;
  method?: PayMethod;
  vendor?: string;
  frequency: 'monthly' | 'weekly';
  day: number; // monthly: 1–28, weekly: 0 (Sun) – 6 (Sat)
  startDate: string; // first due date on or after this
  lastPosted?: string; // date of last posted occurrence
  active: boolean;
}

export interface RecurringDoc {
  version: number;
  items: Recurring[];
}

/** Counter sales of one IST day, maintained by the server from paid orders. */
export interface DayStats {
  date: string;
  orders: number;
  cash: { orders: number; amount: string };
  upi: { orders: number; amount: string };
  items: Record<string, { name: string; qty: number; amount: string }>;
  orderIds: string[];
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export const ZERO = new Decimal(0);
export const D = (v: string | number | Decimal | undefined | null) => new Decimal(v ?? 0);

export function istDate(ms: number): string {
  return new Date(ms + 330 * 60000).toISOString().slice(0, 10);
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Validate an amount string: positive, ≤ 2 decimals, ≤ ₹1 crore. */
export function parseAmount(v: unknown): string | null {
  const s = String(v ?? '').replace(/[,₹\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const d = new Decimal(s);
  if (d.lte(0) || d.gt(10_000_000)) return null;
  return d.toFixed(2);
}

/** Signed effect of a transaction on each account it touches (pending expenses move nothing). */
export function txnEffects(t: Pick<Txn, 'type' | 'amount' | 'accountId' | 'toAccountId' | 'direction' | 'status'>): { accountId: string; delta: Decimal }[] {
  const a = D(t.amount);
  switch (t.type) {
    case 'investment':
    case 'income':
      return [{ accountId: t.accountId, delta: a }];
    case 'expense':
      return t.status === 'pending' ? [] : [{ accountId: t.accountId, delta: a.neg() }];
    case 'withdrawal':
    case 'refund':
      return [{ accountId: t.accountId, delta: a.neg() }];
    case 'transfer':
      return [
        { accountId: t.accountId, delta: a.neg() },
        { accountId: t.toAccountId ?? '', delta: a },
      ];
    case 'adjustment':
      return [{ accountId: t.accountId, delta: t.direction === 'out' ? a.neg() : a }];
  }
}

/** Counter sales effects of a day: cash → cash account, UPI → UPI account. */
export function salesEffects(day: DayStats, s: Pick<FinanceSettings, 'cashSalesAccountId' | 'upiSalesAccountId' | 'startDate'>) {
  if (day.date < s.startDate) return [];
  return [
    { accountId: s.cashSalesAccountId, delta: D(day.cash.amount) },
    { accountId: s.upiSalesAccountId, delta: D(day.upi.amount) },
  ];
}

export function validateTxn(input: Partial<TxnInput>, accounts: Account[]): string[] {
  const e: string[] = [];
  const types: TxnType[] = ['investment', 'withdrawal', 'income', 'expense', 'refund', 'transfer', 'adjustment'];
  if (!input.type || !types.includes(input.type)) return ['Unknown entry type'];
  if (!input.date || !isValidDate(input.date)) e.push('Enter a valid date');
  if (!parseAmount(input.amount)) e.push('Enter an amount greater than ₹0 (max 2 decimals)');
  if (!input.category || !categoryOf(input.type, input.category)) e.push('Choose a category');
  const ids = new Set(accounts.filter((a) => !a.archived).map((a) => a.id));
  if (!input.accountId || !ids.has(input.accountId)) e.push('Choose an account');
  if (input.type === 'transfer') {
    if (!input.toAccountId || !ids.has(input.toAccountId)) e.push('Choose the account the money goes to');
    else if (input.toAccountId === input.accountId) e.push('Choose two different accounts');
  }
  if (input.type === 'adjustment' && input.direction !== 'in' && input.direction !== 'out') e.push('Choose whether the adjustment adds or removes money');
  if (input.type === 'adjustment' && !String(input.notes ?? '').trim()) e.push('Explain the reason for the adjustment');
  if (input.status && input.status !== 'paid' && input.status !== 'pending') e.push('Invalid status');
  if (input.status === 'pending' && input.type !== 'expense') e.push('Only expenses can be pending');
  return e;
}

/* ------------------------------------------------------------------ */
/* Balances & summaries                                                */
/* ------------------------------------------------------------------ */

/** Balance of every account up to and including `upTo` (or all time). */
export function accountBalances(
  accounts: Account[],
  txns: Txn[],
  days: DayStats[],
  s: Pick<FinanceSettings, 'cashSalesAccountId' | 'upiSalesAccountId' | 'startDate'>,
  upTo?: string,
): Map<string, Decimal> {
  const bal = new Map(accounts.map((a) => [a.id, D(a.openingBalance)]));
  const add = (id: string, d: Decimal) => bal.set(id, (bal.get(id) ?? ZERO).add(d));
  for (const t of txns) if (!upTo || t.date <= upTo) for (const x of txnEffects(t)) add(x.accountId, x.delta);
  for (const d of days) if (!upTo || d.date <= upTo) for (const x of salesEffects(d, s)) add(x.accountId, x.delta);
  return bal;
}

export interface PeriodSummary {
  sales: Decimal; // counter sales (paid orders)
  cashSales: Decimal;
  upiSales: Decimal;
  orders: number;
  refunds: Decimal;
  revenue: Decimal; // sales − refunds
  otherIncome: Decimal;
  loansIn: Decimal;
  investment: Decimal;
  withdrawals: Decimal;
  direct: Decimal; // cash spent on direct costs
  operating: Decimal;
  financeCost: Decimal;
  capex: Decimal;
  loanRepayment: Decimal;
  pending: Decimal; // unpaid expenses
  inflow: Decimal; // all money in (excl. transfers)
  outflow: Decimal; // all money out (excl. transfers, pending)
  netCash: Decimal;
}

/** Money summary of a date range (inclusive). Transfers excluded; adjustments counted as cash movements only. */
export function summarize(txns: Txn[], days: DayStats[], s: Pick<FinanceSettings, 'startDate'>, from: string, to: string): PeriodSummary {
  const z = (): Decimal => ZERO;
  const r: PeriodSummary = {
    sales: z(), cashSales: z(), upiSales: z(), orders: 0, refunds: z(), revenue: z(), otherIncome: z(), loansIn: z(), investment: z(), withdrawals: z(),
    direct: z(), operating: z(), financeCost: z(), capex: z(), loanRepayment: z(), pending: z(), inflow: z(), outflow: z(), netCash: z(),
  };
  for (const d of days) {
    if (d.date < from || d.date > to || d.date < s.startDate) continue;
    r.cashSales = r.cashSales.add(d.cash.amount);
    r.upiSales = r.upiSales.add(d.upi.amount);
    r.orders += d.orders;
  }
  r.sales = r.cashSales.add(r.upiSales);
  r.inflow = r.sales;
  for (const t of txns) {
    if (t.date < from || t.date > to) continue;
    const a = D(t.amount);
    const cls = categoryOf(t.type, t.category)?.cls;
    if (t.type === 'expense' && t.status === 'pending') {
      r.pending = r.pending.add(a);
      continue;
    }
    switch (cls) {
      case 'capital': r.investment = r.investment.add(a); r.inflow = r.inflow.add(a); break;
      case 'drawings': r.withdrawals = r.withdrawals.add(a); r.outflow = r.outflow.add(a); break;
      case 'other_income': r.otherIncome = r.otherIncome.add(a); r.inflow = r.inflow.add(a); break;
      case 'financing_in': r.loansIn = r.loansIn.add(a); r.inflow = r.inflow.add(a); break;
      case 'direct': r.direct = r.direct.add(a); r.outflow = r.outflow.add(a); break;
      case 'operating': r.operating = r.operating.add(a); r.outflow = r.outflow.add(a); break;
      case 'finance_cost': r.financeCost = r.financeCost.add(a); r.outflow = r.outflow.add(a); break;
      case 'capex': r.capex = r.capex.add(a); r.outflow = r.outflow.add(a); break;
      case 'financing_out': r.loanRepayment = r.loanRepayment.add(a); r.outflow = r.outflow.add(a); break;
      case 'refund': r.refunds = r.refunds.add(a); r.outflow = r.outflow.add(a); break;
      case 'adjustment':
        if (t.direction === 'out') r.outflow = r.outflow.add(a);
        else r.inflow = r.inflow.add(a);
        break;
      default:
        break; // transfers move money between own accounts only
    }
  }
  r.revenue = r.sales.sub(r.refunds);
  r.netCash = r.inflow.sub(r.outflow);
  return r;
}

export interface CapitalSummary {
  initial: Decimal;
  additional: Decimal;
  total: Decimal;
  withdrawn: Decimal;
  balance: Decimal; // invested − withdrawn
  assets: Decimal; // spent on equipment/furniture/…
  utilisation: Decimal | null; // assets ÷ total invested × 100
}

export function capitalSummary(txns: Txn[]): CapitalSummary {
  let initial = ZERO, additional = ZERO, withdrawn = ZERO, assets = ZERO;
  for (const t of txns) {
    const cls = categoryOf(t.type, t.category)?.cls;
    if (cls === 'capital') {
      if (t.category === 'Initial investment') initial = initial.add(t.amount);
      else additional = additional.add(t.amount);
    } else if (cls === 'drawings') withdrawn = withdrawn.add(t.amount);
    else if (cls === 'capex' && t.status !== 'pending') assets = assets.add(t.amount);
  }
  const total = initial.add(additional);
  return { initial, additional, total, withdrawn, balance: total.sub(withdrawn), assets, utilisation: total.gt(0) ? assets.div(total).mul(100) : null };
}

/* ------------------------------------------------------------------ */
/* Recurring expenses                                                  */
/* ------------------------------------------------------------------ */

function addDays(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Due dates of a recurring expense after its last posting, up to `today` (oldest first, max 12). */
export function dueDates(r: Recurring, today: string): string[] {
  if (!r.active) return [];
  const out: string[] = [];
  let cursor = r.lastPosted ? addDays(r.lastPosted, 1) : r.startDate;
  if (cursor < r.startDate) cursor = r.startDate;
  for (let i = 0; i < 400 && cursor <= today && out.length < 12; i++) {
    const d = new Date(cursor + 'T00:00:00Z');
    const hit = r.frequency === 'monthly' ? d.getUTCDate() === Math.min(Math.max(r.day, 1), 28) : d.getUTCDay() === r.day;
    if (hit) out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}
