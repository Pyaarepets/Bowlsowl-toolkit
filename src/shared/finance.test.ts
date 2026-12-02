import {
  accountBalances, capitalSummary, categoryOf, defaultAccounts, dueDates, istDate, parseAmount, summarize, txnEffects, validateTxn,
  type DayStats, type Recurring, type Txn, type TxnInput,
} from './finance';

const accounts = defaultAccounts(0);
const S = { cashSalesAccountId: 'cash', upiSalesAccountId: 'upi', startDate: '2026-12-01' };
let n = 0;
const tx = (p: Partial<TxnInput> & Pick<TxnInput, 'type' | 'category' | 'amount' | 'date' | 'accountId'>): Txn => ({ id: `t${n++}`, createdAt: n, updatedAt: n, ...p });
const day = (date: string, cash: string, upi: string, orders = 1): DayStats => ({ date, orders, cash: { orders, amount: cash }, upi: { orders: 0, amount: upi }, items: {}, orderIds: [] });

describe('your example: ₹20,000 investment, then one trading day', () => {
  const txns = [
    tx({ type: 'investment', category: 'Initial investment', amount: '20000', date: '2026-11-30', accountId: 'bank' }),
    tx({ type: 'expense', category: 'Ingredients', amount: '800', date: '2026-12-01', accountId: 'cash', status: 'paid' }),
    tx({ type: 'expense', category: 'Electricity', amount: '200', date: '2026-12-01', accountId: 'bank', status: 'paid' }),
    tx({ type: 'expense', category: 'Packaging', amount: '150', date: '2026-12-01', accountId: 'cash', status: 'paid' }),
  ];
  const days = [day('2026-12-01', '1500.00', '2000.00', 30)];

  it('day 1: inflow ₹3,500 · outflow ₹1,150 · net ₹2,350', () => {
    const s = summarize(txns, days, S, '2026-12-01', '2026-12-01');
    expect([s.inflow, s.outflow, s.netCash].map((x) => x.toFixed(2))).toEqual(['3500.00', '1150.00', '2350.00']);
    expect(s.sales.toFixed(2)).toBe('3500.00');
    expect(s.investment.toFixed(2)).toBe('0.00'); // investment was the day before – and is never revenue
  });

  it('closing balance ₹22,350 in total, with separate account balances', () => {
    const b = accountBalances(accounts, txns, days, S);
    expect([...b.values()].reduce((a, x) => a.add(x)).toFixed(2)).toBe('22350.00');
    expect(Object.fromEntries([...b].map(([k, v]) => [k, v.toFixed(2)]))).toEqual({ cash: '550.00', upi: '2000.00', bank: '19800.00' });
  });
});

describe('accounting rules', () => {
  it('investment is capital, never revenue; withdrawals are drawings, never expenses', () => {
    const s = summarize([
      tx({ type: 'investment', category: 'Partner contribution', amount: '5000', date: '2026-12-02', accountId: 'bank' }),
      tx({ type: 'withdrawal', category: 'Owner withdrawal', amount: '1000', date: '2026-12-02', accountId: 'cash' }),
    ], [], S, '2026-12-01', '2026-12-31');
    expect(s.revenue.toFixed(2)).toBe('0.00');
    expect(s.investment.toFixed(2)).toBe('5000.00');
    expect(s.withdrawals.toFixed(2)).toBe('1000.00');
    expect(s.operating.toFixed(2)).toBe('0.00');
  });

  it('transfers move money between accounts but are not income or expense', () => {
    const t = tx({ type: 'transfer', category: 'Cash deposit to bank', amount: '700', date: '2026-12-02', accountId: 'cash', toAccountId: 'bank' });
    const s = summarize([t], [], S, '2026-12-01', '2026-12-31');
    expect([s.inflow, s.outflow].map((x) => x.toFixed(2))).toEqual(['0.00', '0.00']);
    const b = accountBalances(accounts, [t], [], S);
    expect([b.get('cash')!.toFixed(2), b.get('bank')!.toFixed(2)]).toEqual(['-700.00', '700.00']);
  });

  it('loan principal and assets are tracked separately from operating expenses', () => {
    const s = summarize([
      tx({ type: 'expense', category: 'Loan principal repayment', amount: '2000', date: '2026-12-03', accountId: 'bank', status: 'paid' }),
      tx({ type: 'expense', category: 'Loan interest', amount: '150', date: '2026-12-03', accountId: 'bank', status: 'paid' }),
      tx({ type: 'expense', category: 'Equipment', amount: '9000', date: '2026-12-03', accountId: 'bank', status: 'paid' }),
      tx({ type: 'expense', category: 'Rent', amount: '5000', date: '2026-12-03', accountId: 'bank', status: 'paid' }),
    ], [], S, '2026-12-01', '2026-12-31');
    expect([s.loanRepayment, s.financeCost, s.capex, s.operating].map((x) => x.toFixed(2))).toEqual(['2000.00', '150.00', '9000.00', '5000.00']);
    expect(s.outflow.toFixed(2)).toBe('16150.00');
  });

  it('pending expenses do not move money until paid', () => {
    const p = tx({ type: 'expense', category: 'Ingredients', amount: '640', date: '2026-12-03', accountId: 'cash', status: 'pending' });
    expect(txnEffects(p)).toEqual([]);
    const s = summarize([p], [], S, '2026-12-01', '2026-12-31');
    expect([s.pending.toFixed(2), s.outflow.toFixed(2)]).toEqual(['640.00', '0.00']);
  });

  it('refunds reduce revenue and the account they were paid from', () => {
    const r = tx({ type: 'refund', category: 'Customer refund', amount: '99', date: '2026-12-01', accountId: 'upi', orderId: 'BS-261201-K7Q2' });
    const s = summarize([r], [day('2026-12-01', '0', '317.00')], S, '2026-12-01', '2026-12-01');
    expect([s.sales, s.refunds, s.revenue].map((x) => x.toFixed(2))).toEqual(['317.00', '99.00', '218.00']);
    expect(accountBalances(accounts, [r], [day('2026-12-01', '0', '317.00')], S).get('upi')!.toFixed(2)).toBe('218.00');
  });

  it('sales before the accounting start date are not in the books', () => {
    const days = [day('2026-11-30', '500', '0'), day('2026-12-01', '300', '0')];
    expect(summarize([], days, S, '2026-11-01', '2026-12-31').sales.toFixed(2)).toBe('300.00');
    expect(accountBalances(accounts, [], days, S).get('cash')!.toFixed(2)).toBe('300.00');
  });

  it('adjustments add or remove money and need a reason; balances up to a date', () => {
    const a = tx({ type: 'adjustment', category: 'Cash discrepancy', amount: '200', date: '2026-12-05', accountId: 'cash', direction: 'out', notes: 'short' });
    expect(accountBalances(accounts, [a], [], S, '2026-12-04').get('cash')!.toFixed(2)).toBe('0.00');
    expect(accountBalances(accounts, [a], [], S, '2026-12-05').get('cash')!.toFixed(2)).toBe('-200.00');
    expect(validateTxn({ type: 'adjustment', category: 'Cash discrepancy', amount: '200', date: '2026-12-05', accountId: 'cash', direction: 'out' }, accounts).join()).toMatch(/reason/);
  });

  it('opening balances count', () => {
    const acc = accounts.map((x) => (x.id === 'cash' ? { ...x, openingBalance: '1250.50' } : x));
    expect(accountBalances(acc, [], [], S).get('cash')!.toFixed(2)).toBe('1250.50');
  });

  it('exact decimals: 0.10 + 0.20 is exactly 0.30', () => {
    const s = summarize([
      tx({ type: 'income', category: 'Other business income', amount: '0.10', date: '2026-12-02', accountId: 'cash' }),
      tx({ type: 'income', category: 'Other business income', amount: '0.20', date: '2026-12-02', accountId: 'cash' }),
    ], [], S, '2026-12-01', '2026-12-31');
    expect(s.otherIncome.toString()).toBe('0.3');
  });
});

describe('validation & categories', () => {
  it('validates entries', () => {
    const ok: Partial<TxnInput> = { type: 'expense', category: 'Rent', amount: '5000', date: '2026-12-01', accountId: 'bank', status: 'paid' };
    expect(validateTxn(ok, accounts)).toEqual([]);
    expect(validateTxn({ ...ok, amount: '-5' }, accounts).length).toBe(1);
    expect(validateTxn({ ...ok, amount: '1.234' }, accounts).length).toBe(1);
    expect(validateTxn({ ...ok, date: '2026-02-30' }, accounts).length).toBe(1);
    expect(validateTxn({ ...ok, category: 'Initial investment' }, accounts).length).toBe(1); // wrong type
    expect(validateTxn({ ...ok, accountId: 'nope' }, accounts).length).toBe(1);
    expect(validateTxn({ type: 'transfer', category: 'Transfer', amount: '10', date: '2026-12-01', accountId: 'cash', toAccountId: 'cash' }, accounts).join()).toMatch(/two different/);
    expect(validateTxn({ ...ok, type: 'income', category: 'Other business income', status: 'pending' }, accounts).join()).toMatch(/Only expenses/);
  });
  it('amount parsing', () => {
    expect(parseAmount('₹1,250.5')).toBe('1250.50');
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });
  it('category classes', () => {
    expect(categoryOf('expense', 'Ingredients')?.cls).toBe('direct');
    expect(categoryOf('expense', 'Equipment')?.cls).toBe('capex');
    expect(categoryOf('income', 'Loan received')?.cls).toBe('financing_in');
  });
  it('IST business date', () => {
    expect(istDate(Date.UTC(2026, 10, 30, 19, 0))).toBe('2026-12-01'); // 00:30 IST
  });
});

describe('capital summary', () => {
  it('investment, withdrawals, assets, utilisation', () => {
    const c = capitalSummary([
      tx({ type: 'investment', category: 'Initial investment', amount: '20000', date: '2026-11-30', accountId: 'bank' }),
      tx({ type: 'investment', category: 'Additional owner investment', amount: '5000', date: '2026-12-10', accountId: 'bank' }),
      tx({ type: 'withdrawal', category: 'Capital withdrawal', amount: '2000', date: '2026-12-20', accountId: 'bank' }),
      tx({ type: 'expense', category: 'Appliances', amount: '7500', date: '2026-12-02', accountId: 'bank', status: 'paid' }),
    ]);
    expect([c.initial, c.additional, c.total, c.withdrawn, c.balance, c.assets].map((x) => x.toFixed(2))).toEqual(['20000.00', '5000.00', '25000.00', '2000.00', '23000.00', '7500.00']);
    expect(c.utilisation!.toFixed(1)).toBe('30.0');
  });
});

describe('recurring expenses', () => {
  const rent: Recurring = { id: 'r', name: 'Rent', category: 'Rent', amount: '5000', accountId: 'bank', frequency: 'monthly', day: 5, startDate: '2026-10-01', active: true };
  it('lists due dates since the last posting', () => {
    expect(dueDates(rent, '2026-12-10')).toEqual(['2026-10-05', '2026-11-05', '2026-12-05']);
    expect(dueDates({ ...rent, lastPosted: '2026-11-05' }, '2026-12-10')).toEqual(['2026-12-05']);
    expect(dueDates({ ...rent, lastPosted: '2026-12-05' }, '2026-12-10')).toEqual([]);
    expect(dueDates({ ...rent, active: false }, '2026-12-10')).toEqual([]);
  });
  it('weekly', () => {
    // 2026-12-07 is a Monday
    expect(dueDates({ ...rent, frequency: 'weekly', day: 1, startDate: '2026-12-01' }, '2026-12-15')).toEqual(['2026-12-07', '2026-12-14']);
  });
});
