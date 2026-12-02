import { handle, type Env } from './api';
import { MemoryKV } from './store';
import type { Menu, Order } from '../src/shared/ordering';
import type { AccountsDoc, DayStats, FinanceSettings, Txn } from '../src/shared/finance';

let kv: MemoryKV;
let clock = Date.UTC(2026, 11, 2, 6, 0); // 2 Dec 2026, 11:30 IST
const env: Env = { ADMIN_PIN: '482913', now: () => clock };
let T = '';

const call = async (method: string, path: string, body?: unknown, token: string | null = T) => {
  const res = await handle(
    new Request('https://bowlsowl.test/api' + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    kv,
    env,
  );
  return { status: res.status, data: (await res.json()) as any };
};

const MENU: Menu = {
  updatedAt: 0,
  business: { name: 'Bowl Sowl', upiId: '9327382503@ybl' },
  items: [{ id: 'pb', name: 'PB Oats', category: 'Bowls', price: '99', available: true }, { id: 'cb', name: 'Choco Oats', category: 'Bowls', price: '119', available: true }],
};

const state = async () => (await call('GET', '/admin/finance/state')).data as { accounts: AccountsDoc; settings: FinanceSettings };
const days = async (from = '2026-12-01', to = '2026-12-31') => (await call('GET', `/admin/finance/days?from=${from}&to=${to}`)).data.days as DayStats[];
const addTx = (t: Record<string, unknown>) => call('POST', '/admin/finance/tx', { date: '2026-12-02', ...t });
const sell = async (method: 'cash' | 'upi', items = [{ id: 'pb', qty: 1 }]) => (await call('POST', '/admin/orders', { items, phone: '9876543210', method })).data.order as Order;

beforeEach(async () => {
  kv = new MemoryKV();
  clock = Date.UTC(2026, 11, 2, 6, 0);
  T = (await call('POST', '/admin/login', { pin: '482913' }, null)).data.token;
  await call('PUT', '/admin/menu', MENU);
});

describe('access', () => {
  it('every finance endpoint needs the PIN', async () => {
    for (const [m, p] of [['GET', '/admin/finance/state'], ['GET', '/admin/finance/tx'], ['POST', '/admin/finance/tx'], ['GET', '/admin/finance/export'], ['POST', '/admin/finance/import']] as const)
      expect((await call(m, p, m === 'POST' ? {} : undefined, null)).status).toBe(401);
  });
  it('health reports which store is used', async () => {
    expect((await call('GET', '/health', undefined, null)).data.store).toBe('production');
  });
});

describe('accounts & settings', () => {
  it('creates default accounts and settings on first use', async () => {
    const s = await state();
    expect(s.accounts.accounts.map((a) => a.id)).toEqual(['cash', 'upi', 'bank']);
    expect(s.settings).toMatchObject({ startDate: '2026-12-02', cashSalesAccountId: 'cash', upiSalesAccountId: 'upi' });
  });
  it('version check stops two phones overwriting each other', async () => {
    const s = await state();
    const edited = s.accounts.accounts.map((a) => (a.id === 'cash' ? { ...a, openingBalance: '1500' } : a));
    const ok = await call('PUT', '/admin/finance/accounts', { version: s.accounts.version, accounts: edited });
    expect(ok.data.accounts[0].openingBalance).toBe('1500.00');
    expect((await call('PUT', '/admin/finance/accounts', { version: s.accounts.version, accounts: edited })).status).toBe(409); // second phone, stale
  });
  it('accounts can be archived but never deleted', async () => {
    const s = await state();
    expect((await call('PUT', '/admin/finance/accounts', { version: s.accounts.version, accounts: s.accounts.accounts.slice(0, 2) })).status).toBe(400);
  });
  it('settings validation', async () => {
    const s = await state();
    expect((await call('PUT', '/admin/finance/settings', { ...s.settings, startDate: '2026-13-01' })).status).toBe(400);
    expect((await call('PUT', '/admin/finance/settings', { ...s.settings, upiSalesAccountId: 'bank' })).data.upiSalesAccountId).toBe('bank');
  });
});

describe('transactions', () => {
  it('create, list by month, validate', async () => {
    await state();
    expect((await addTx({ type: 'investment', category: 'Initial investment', amount: '20000', accountId: 'bank', investor: 'Owner' })).status).toBe(201);
    expect((await addTx({ type: 'expense', category: 'Rent', amount: '-5', accountId: 'bank' })).status).toBe(400);
    expect((await addTx({ type: 'expense', category: 'Initial investment', amount: '5', accountId: 'bank' })).status).toBe(400);
    const list = (await call('GET', '/admin/finance/tx?from=2026-12&to=2026-12')).data.txns as Txn[];
    expect(list.map((t) => [t.type, t.amount, t.investor])).toEqual([['investment', '20000.00', 'Owner']]);
    await addTx({ type: 'income', category: 'Other business income', amount: '10', accountId: 'cash', date: '2025-06-01' });
    expect((await call('GET', '/admin/finance/tx?all=1')).data.txns.map((t: Txn) => t.date)).toEqual(['2025-06-01', '2026-12-02']);
  });
  it('edits keep an audit history; date changes move the entry to the right month', async () => {
    await state();
    const t = (await addTx({ type: 'expense', category: 'Electricity', amount: '200', accountId: 'bank', status: 'paid' })).data.txn as Txn;
    clock += 1000;
    const u = await call('PUT', `/admin/finance/tx/${t.id}`, { ...t, amount: '250', date: '2026-11-30' });
    expect(u.data.txn.amount).toBe('250.00');
    expect((await call('GET', '/admin/finance/tx?from=2026-11&to=2026-11')).data.txns.length).toBe(1);
    expect((await call('GET', '/admin/finance/tx?from=2026-12&to=2026-12')).data.txns.length).toBe(0);
    expect((await call('PUT', `/admin/finance/tx/${t.id}`, { ...t, amount: '300' })).status).toBe(409); // stale copy from another phone
    clock += 1000;
    await call('DELETE', `/admin/finance/tx/${t.id}`);
    const audit = (await call('GET', '/admin/finance/audit?month=2026-12')).data.items;
    expect(audit.map((a: any) => [a.action, a.before.amount])).toEqual([['delete', '250.00'], ['update', '200.00']]);
  });
  it('the type of an entry cannot be changed', async () => {
    await state();
    const t = (await addTx({ type: 'income', category: 'Other business income', amount: '500', accountId: 'cash' })).data.txn as Txn;
    expect((await call('PUT', `/admin/finance/tx/${t.id}`, { ...t, type: 'investment', category: 'Initial investment' })).status).toBe(400);
  });
});

describe('counter sales → daily totals (never duplicated)', () => {
  it('counts only paid orders, once, in the IST day they were paid', async () => {
    await state();
    await sell('cash');
    const u = await sell('upi', [{ id: 'cb', qty: 2 }]);
    let d = (await days())[0];
    expect([d.orders, d.cash.amount, d.upi.amount]).toEqual([1, '99.00', '0.00']); // UPI not paid yet
    await call('POST', `/admin/orders/${u.id}/paid`, {});
    await call('POST', `/admin/orders/${u.id}/paid`, {}); // double tap
    d = (await days())[0];
    expect([d.orders, d.cash.amount, d.upi.amount, d.items.cb.qty]).toEqual([2, '99.00', '238.00', 2]);
  });
  it('cancelled orders never count; deleted paid orders are removed', async () => {
    await state();
    const u = await sell('upi');
    await call('POST', `/admin/orders/${u.id}/cancel`, {});
    const c = await sell('cash');
    await call('DELETE', `/admin/orders/${c.id}`);
    const d = await days();
    expect(d.length === 0 || d[0].orders === 0).toBe(true);
  });
  it('first use rebuilds totals from orders taken before the finance module existed', async () => {
    await sell('cash');
    await sell('cash', [{ id: 'cb', qty: 1 }]);
    await kv.delete('stats/meta');
    for (const k of await kv.list('stats/day/')) await kv.delete(k);
    await state();
    const d = (await days())[0];
    expect([d.orders, d.cash.amount]).toEqual([2, '218.00']);
    expect((await call('POST', '/admin/finance/rebuild-stats')).data.days).toBe(1);
  });
});

describe('ingredient purchase payments', () => {
  it('one cashbook entry per purchase – saving again updates it, never duplicates', async () => {
    await state();
    const a = await call('PUT', '/admin/finance/purchase-link/p1', { date: '2026-12-02', amount: '250', accountId: 'cash', status: 'paid', description: 'Rolled Oats 1 kg' });
    expect(a.status).toBe(201);
    const b = await call('PUT', '/admin/finance/purchase-link/p1', { date: '2026-12-02', amount: '270', accountId: 'cash', status: 'paid' });
    expect(b.data.txn.id).toBe(a.data.txn.id);
    const list = (await call('GET', '/admin/finance/tx')).data.txns as Txn[];
    expect(list.map((t) => [t.category, t.amount, t.source?.id])).toEqual([['Ingredients', '270.00', 'p1']]);
    await call('PUT', '/admin/finance/purchase-link/p2', { date: '2026-12-02', amount: '600', accountId: 'cash', status: 'pending', category: 'Packaging' });
    await call('DELETE', '/admin/finance/purchase-link/p1');
    expect(((await call('GET', '/admin/finance/tx')).data.txns as Txn[]).map((t) => [t.category, t.status])).toEqual([['Packaging', 'pending']]);
  });
});

describe('receipts & backup', () => {
  it('stores small photos only', async () => {
    const small = 'data:image/jpeg;base64,' + 'A'.repeat(1000);
    const id = (await call('POST', '/admin/finance/attachments', { dataUrl: small })).data.id;
    expect((await call('GET', `/admin/finance/attachments/${id}`)).data.dataUrl).toBe(small);
    expect((await call('POST', '/admin/finance/attachments', { dataUrl: 'data:text/html;base64,AAAA' })).status).toBe(400);
    expect((await call('POST', '/admin/finance/attachments', { dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(500_000) })).status).toBe(400);
  });
  it('restore only adds missing entries and never overwrites or deletes', async () => {
    await state();
    await addTx({ type: 'investment', category: 'Initial investment', amount: '20000', accountId: 'bank' });
    const backup = (await call('GET', '/admin/finance/export')).data;
    expect(backup.app).toBe('bowlsoul-finance');
    // a new entry made after the backup, and a changed account
    await addTx({ type: 'expense', category: 'Rent', amount: '5000', accountId: 'bank', status: 'paid' });
    const s = await state();
    await call('PUT', '/admin/finance/accounts', { version: s.accounts.version, accounts: s.accounts.accounts.map((a) => ({ ...a, openingBalance: '700' })) });
    const r = (await call('POST', '/admin/finance/import', backup)).data;
    expect(r.added).toBe(0);
    expect((await call('GET', '/admin/finance/tx')).data.txns.length).toBe(2);
    expect((await state()).accounts.accounts[0].openingBalance).toBe('700.00');
    // into an empty store everything comes back
    kv = new MemoryKV();
    T = (await call('POST', '/admin/login', { pin: '482913' }, null)).data.token;
    expect((await call('POST', '/admin/finance/import', backup)).data.added).toBeGreaterThan(3);
    expect((await call('GET', '/admin/finance/tx')).data.txns.length).toBe(1);
    expect((await call('POST', '/admin/finance/import', { foo: 1 })).status).toBe(400);
  });
});
