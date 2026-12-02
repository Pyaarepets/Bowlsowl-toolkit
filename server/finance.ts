import { randomBytes } from 'node:crypto';
import Decimal from 'decimal.js';
import type { KV } from './store';
import {
  defaultAccounts, istDate, isValidDate, parseAmount, validateTxn, categoryOf,
  type Account, type AccountsDoc, type DayStats, type FinanceSettings, type Recurring, type RecurringDoc, type Txn, type TxnInput,
} from '../src/shared/finance';
import type { Order } from '../src/shared/ordering';

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */
const K = {
  accounts: 'fin/accounts',
  settings: 'fin/settings',
  recurring: 'fin/recurring',
  tx: (month: string, id: string) => `fin/tx/${month}/${id}`,
  txIndex: (id: string) => `fin/txi/${id}`, // id → month of its date
  audit: (month: string, id: string) => `fin/audit/${month}/${id}`,
  purchaseLink: (purchaseId: string) => `fin/src/purchase/${purchaseId}`,
  attachment: (id: string) => `fin/attach/${id}`,
  day: (date: string) => `stats/day/${date}`,
  statsMeta: 'stats/meta',
};

const newId = (p: string) => `${p}${Date.now().toString(36)}${randomBytes(5).toString('hex')}`;
const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || undefined;

type Json = (status: number, body: unknown) => Response;

/* ------------------------------------------------------------------ */
/* Daily sales totals (kept up to date from orders)                    */
/* ------------------------------------------------------------------ */

const emptyDay = (date: string): DayStats => ({ date, orders: 0, cash: { orders: 0, amount: '0.00' }, upi: { orders: 0, amount: '0.00' }, items: {}, orderIds: [] });

function applyOrder(d: DayStats, o: Order, sign: 1 | -1) {
  const has = d.orderIds.includes(o.id);
  if (sign === 1 && has) return false; // already counted – never double count
  if (sign === -1 && !has) return false;
  const m = o.method === 'cash' ? d.cash : d.upi;
  m.orders += sign;
  m.amount = new Decimal(m.amount).add(new Decimal(o.total).mul(sign)).toFixed(2);
  d.orders += sign;
  for (const l of o.items) {
    const it = d.items[l.id] ?? { name: l.name, qty: 0, amount: '0.00' };
    it.qty += sign * l.qty;
    it.amount = new Decimal(it.amount).add(new Decimal(l.lineTotal).mul(sign)).toFixed(2);
    if (it.qty <= 0) delete d.items[l.id];
    else d.items[l.id] = it;
  }
  d.orderIds = sign === 1 ? [...d.orderIds, o.id] : d.orderIds.filter((x) => x !== o.id);
  return true;
}

/** Called when an order becomes paid (+1) or a paid order is deleted (−1). */
export async function statsOnOrder(kv: KV, o: Order, sign: 1 | -1) {
  if (o.status !== 'paid' && sign === 1) return;
  const date = istDate(o.paidAt ?? o.createdAt);
  const d = (await kv.get<DayStats>(K.day(date))) ?? emptyDay(date);
  if (applyOrder(d, o, sign)) await kv.set(K.day(date), d);
}

/** Rebuild all daily totals from the stored orders (one-time, or on request). */
export async function rebuildStats(kv: KV, now: number) {
  const days = new Map<string, DayStats>();
  for (const key of await kv.list('orders/')) {
    const o = await kv.get<Order>(key);
    if (!o || o.status !== 'paid' || !/^orders\/\d{4}-\d{2}\//.test(key)) continue;
    const date = istDate(o.paidAt ?? o.createdAt);
    const d = days.get(date) ?? emptyDay(date);
    applyOrder(d, o, 1);
    days.set(date, d);
  }
  for (const key of await kv.list('stats/day/')) if (!days.has(key.slice('stats/day/'.length))) await kv.delete(key);
  for (const d of days.values()) await kv.set(K.day(d.date), d);
  await kv.set(K.statsMeta, { rebuiltAt: now, version: 1 });
  return days.size;
}

/* ------------------------------------------------------------------ */
/* Documents with optimistic versioning                                */
/* ------------------------------------------------------------------ */

async function getAccounts(kv: KV, now: number): Promise<AccountsDoc> {
  const doc = await kv.get<AccountsDoc>(K.accounts);
  if (doc) return doc;
  const fresh = { version: 1, accounts: defaultAccounts(now) };
  await kv.set(K.accounts, fresh);
  return fresh;
}

async function getSettings(kv: KV, now: number): Promise<FinanceSettings> {
  const s = await kv.get<FinanceSettings>(K.settings);
  if (s) return s;
  const fresh: FinanceSettings = { version: 1, startDate: istDate(now), cashSalesAccountId: 'cash', upiSalesAccountId: 'upi' };
  await kv.set(K.settings, fresh);
  return fresh;
}

const getRecurring = async (kv: KV): Promise<RecurringDoc> => (await kv.get<RecurringDoc>(K.recurring)) ?? { version: 0, items: [] };

function validAccounts(list: unknown): { accounts?: Account[]; error?: string } {
  if (!Array.isArray(list) || !list.length || list.length > 20) return { error: 'Invalid accounts' };
  const ids = new Set<string>();
  const out: Account[] = [];
  for (const a of list as Account[]) {
    const name = clean(a?.name, 40);
    const ob = String(a?.openingBalance ?? '').replace(/[,₹\s]/g, '');
    if (!a?.id || ids.has(a.id) || !/^[a-z0-9-]{1,40}$/.test(a.id) || !name) return { error: 'Each account needs a name' };
    if (!['cash', 'upi', 'bank', 'other'].includes(a.type)) return { error: 'Invalid account type' };
    if (!/^-?\d+(\.\d{1,2})?$/.test(ob)) return { error: `Opening balance of ${name} must be a number` };
    ids.add(a.id);
    out.push({ id: a.id, name, type: a.type, openingBalance: new Decimal(ob).toFixed(2), archived: !!a.archived, createdAt: Number(a.createdAt) || 0 });
  }
  return { accounts: out };
}

/* ------------------------------------------------------------------ */
/* Transactions                                                        */
/* ------------------------------------------------------------------ */

function normaliseTxn(input: Partial<TxnInput>): TxnInput {
  const t: TxnInput = {
    type: input.type!,
    date: input.date!,
    amount: parseAmount(input.amount)!,
    category: input.category!,
    accountId: input.accountId!,
    description: clean(input.description, 120),
    notes: clean(input.notes, 500),
  };
  if (t.type === 'transfer') t.toAccountId = input.toAccountId;
  if (t.type === 'adjustment') t.direction = input.direction;
  if (t.type === 'expense') {
    t.status = input.status === 'pending' ? 'pending' : 'paid';
    t.vendor = clean(input.vendor, 80);
  }
  if (t.type === 'investment' || t.type === 'withdrawal') t.investor = clean(input.investor, 60);
  if (t.type === 'income' || t.type === 'refund') t.reference = clean(input.reference, 60);
  if (t.type === 'refund') t.orderId = clean(input.orderId, 20);
  if (input.method && ['cash', 'upi', 'bank', 'card', 'other'].includes(input.method)) t.method = input.method;
  if (input.attachmentId && /^a[0-9a-z]{6,40}$/.test(input.attachmentId)) t.attachmentId = input.attachmentId;
  if (input.source && (input.source.type === 'purchase' || input.source.type === 'recurring') && /^[\w-]{1,64}$/.test(input.source.id)) t.source = { type: input.source.type, id: input.source.id };
  return t;
}

async function audit(kv: KV, now: number, action: 'update' | 'delete', before: Txn, after?: Txn) {
  const id = newId('u');
  await kv.set(K.audit(istDate(now).slice(0, 7), id), { id, at: now, action, txId: before.id, before, after });
}

async function readTxn(kv: KV, id: string): Promise<Txn | null> {
  const month = await kv.get<string>(K.txIndex(id));
  return month ? kv.get<Txn>(K.tx(month, id)) : null;
}

async function writeTxn(kv: KV, t: Txn, previousMonth?: string) {
  const month = t.date.slice(0, 7);
  if (previousMonth && previousMonth !== month) await kv.delete(K.tx(previousMonth, t.id));
  await kv.set(K.tx(month, t.id), t);
  await kv.set(K.txIndex(t.id), month);
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 120) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Router: /admin/finance/* (caller has already checked the PIN)       */
/* ------------------------------------------------------------------ */

export async function handleFinance(
  path: string, method: string, url: URL, body: <T>() => Promise<T | null>, kv: KV, now: number, json: Json, fail: (s: number, e: string, x?: Record<string, unknown>) => Response,
): Promise<Response | null> {
  if (!path.startsWith('/admin/finance/')) return null;
  const p = path.slice('/admin/finance'.length);

  if (p === '/state' && method === 'GET') {
    const [accounts, settings, recurring, meta] = await Promise.all([getAccounts(kv, now), getSettings(kv, now), getRecurring(kv), kv.get(K.statsMeta)]);
    if (!meta) await rebuildStats(kv, now); // first use: build daily totals from existing orders
    return json(200, { accounts, settings, recurring, today: istDate(now) });
  }

  if (p === '/accounts' && method === 'PUT') {
    const r = await body<{ version?: number; accounts?: Account[] }>();
    const cur = await getAccounts(kv, now);
    if (r?.version !== cur.version) return fail(409, 'Accounts were changed on another phone. Reload and try again.', { code: 'STALE' });
    const v = validAccounts(r.accounts);
    if (!v.accounts) return fail(400, v.error ?? 'Invalid accounts');
    const removed = cur.accounts.filter((a) => !v.accounts!.some((b) => b.id === a.id));
    if (removed.length) return fail(400, 'Accounts cannot be deleted – archive them instead.');
    const doc = { version: cur.version + 1, accounts: v.accounts };
    await kv.set(K.accounts, doc);
    return json(200, doc);
  }

  if (p === '/settings' && method === 'PUT') {
    const r = await body<Partial<FinanceSettings>>();
    const cur = await getSettings(kv, now);
    if (r?.version !== cur.version) return fail(409, 'Settings were changed on another phone. Reload and try again.', { code: 'STALE' });
    const acc = (await getAccounts(kv, now)).accounts.map((a) => a.id);
    if (!r.startDate || !isValidDate(r.startDate)) return fail(400, 'Enter a valid start date');
    if (!acc.includes(String(r.cashSalesAccountId)) || !acc.includes(String(r.upiSalesAccountId))) return fail(400, 'Choose accounts for cash and UPI sales');
    const doc: FinanceSettings = { version: cur.version + 1, startDate: r.startDate, cashSalesAccountId: r.cashSalesAccountId!, upiSalesAccountId: r.upiSalesAccountId! };
    await kv.set(K.settings, doc);
    return json(200, doc);
  }

  if (p === '/recurring' && method === 'PUT') {
    const r = await body<RecurringDoc>();
    const cur = await getRecurring(kv);
    if (r?.version !== cur.version) return fail(409, 'Recurring expenses were changed on another phone. Reload and try again.', { code: 'STALE' });
    if (!Array.isArray(r.items) || r.items.length > 50) return fail(400, 'Invalid recurring expenses');
    const acc = (await getAccounts(kv, now)).accounts.map((a) => a.id);
    const items: Recurring[] = [];
    for (const x of r.items) {
      const amount = parseAmount(x.amount);
      const name = clean(x.name, 60);
      if (!name || !amount || !categoryOf('expense', x.category) || !acc.includes(x.accountId) || !isValidDate(x.startDate) || !['monthly', 'weekly'].includes(x.frequency))
        return fail(400, `Check the recurring expense "${name ?? ''}"`);
      const day = Math.trunc(Number(x.day));
      if (x.frequency === 'monthly' ? !(day >= 1 && day <= 28) : !(day >= 0 && day <= 6)) return fail(400, `Check the day of "${name}"`);
      items.push({ id: /^[\w-]{1,40}$/.test(x.id) ? x.id : newId('r'), name, category: x.category, amount, accountId: x.accountId, method: x.method, vendor: clean(x.vendor, 80), frequency: x.frequency, day, startDate: x.startDate, lastPosted: x.lastPosted && isValidDate(x.lastPosted) ? x.lastPosted : undefined, active: x.active !== false });
    }
    const doc = { version: cur.version + 1, items };
    await kv.set(K.recurring, doc);
    return json(200, doc);
  }

  if (p === '/tx' && method === 'GET' && url.searchParams.get('all') === '1') {
    const keys = await kv.list('fin/tx/');
    const txns = (await Promise.all(keys.map((k) => kv.get<Txn>(k)))).filter((t): t is Txn => !!t).sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
    return json(200, { txns });
  }

  if (p === '/tx' && method === 'GET') {
    const from = url.searchParams.get('from') ?? istDate(now).slice(0, 7);
    const to = url.searchParams.get('to') ?? from;
    if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to) || from > to) return fail(400, 'Invalid month range');
    const keys = (await Promise.all(monthsBetween(from, to).map((m) => kv.list(`fin/tx/${m}/`)))).flat();
    const txns = (await Promise.all(keys.map((k) => kv.get<Txn>(k)))).filter((t): t is Txn => !!t).sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
    return json(200, { txns });
  }

  if (p === '/days' && method === 'GET') {
    const from = url.searchParams.get('from') ?? '';
    const to = url.searchParams.get('to') ?? '';
    if (!isValidDate(from) || !isValidDate(to) || from > to) return fail(400, 'Invalid date range');
    const keys = (await Promise.all(monthsBetween(from.slice(0, 7), to.slice(0, 7)).map((m) => kv.list(`stats/day/${m}`)))).flat();
    const days = (await Promise.all(keys.filter((k) => { const d = k.slice(10); return d >= from && d <= to; }).map((k) => kv.get<DayStats>(k))))
      .filter((d): d is DayStats => !!d)
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    return json(200, { days });
  }

  if (p === '/rebuild-stats' && method === 'POST') return json(200, { days: await rebuildStats(kv, now) });

  if (p === '/tx' && method === 'POST') {
    const r = await body<Partial<TxnInput>>();
    if (!r) return fail(400, 'Invalid request');
    const accounts = (await getAccounts(kv, now)).accounts;
    const errors = validateTxn(r, accounts);
    if (errors.length) return fail(400, errors.join('. '));
    const t: Txn = { ...normaliseTxn(r), id: newId('t'), createdAt: now, updatedAt: now };
    await writeTxn(kv, t);
    return json(201, { txn: t });
  }

  const one = p.match(/^\/tx\/(t[0-9a-z]{6,40})$/);
  if (one && (method === 'PUT' || method === 'DELETE')) {
    const before = await readTxn(kv, one[1]);
    if (!before) return fail(404, 'Entry not found');
    if (method === 'DELETE') {
      await audit(kv, now, 'delete', before);
      await kv.delete(K.tx(before.date.slice(0, 7), before.id));
      await kv.delete(K.txIndex(before.id));
      if (before.source?.type === 'purchase') await kv.delete(K.purchaseLink(before.source.id));
      return json(200, { ok: true });
    }
    const r = await body<Partial<TxnInput> & { updatedAt?: number }>();
    if (!r) return fail(400, 'Invalid request');
    if (r.updatedAt !== before.updatedAt) return fail(409, 'This entry was changed on another phone. Reload and try again.', { code: 'STALE' });
    if (r.type !== before.type) return fail(400, 'The type of an entry cannot change');
    const errors = validateTxn(r, (await getAccounts(kv, now)).accounts);
    if (errors.length) return fail(400, errors.join('. '));
    const after: Txn = { ...normaliseTxn({ ...r, source: before.source }), id: before.id, createdAt: before.createdAt, updatedAt: Math.max(now, before.updatedAt + 1) };
    await audit(kv, now, 'update', before, after);
    await writeTxn(kv, after, before.date.slice(0, 7));
    return json(200, { txn: after });
  }

  /* Ingredient purchase (owner phone) → exactly one cashbook entry per purchase */
  const pl = p.match(/^\/purchase-link\/([\w-]{1,64})$/);
  if (pl && method === 'PUT') {
    const r = await body<{ date?: string; amount?: string; accountId?: string; status?: 'paid' | 'pending'; category?: string; description?: string; vendor?: string }>();
    if (!r) return fail(400, 'Invalid request');
    const category = r.category === 'Packaging' || r.category === 'Consumables' ? r.category : 'Ingredients';
    const input: Partial<TxnInput> = { type: 'expense', category, date: r.date, amount: r.amount, accountId: r.accountId, status: r.status === 'pending' ? 'pending' : 'paid', description: r.description, vendor: r.vendor, source: { type: 'purchase', id: pl[1] } };
    const errors = validateTxn(input, (await getAccounts(kv, now)).accounts);
    if (errors.length) return fail(400, errors.join('. '));
    const existingId = await kv.get<string>(K.purchaseLink(pl[1]));
    const before = existingId ? await readTxn(kv, existingId) : null;
    if (before) {
      const after: Txn = { ...normaliseTxn(input), id: before.id, createdAt: before.createdAt, updatedAt: Math.max(now, before.updatedAt + 1) };
      await audit(kv, now, 'update', before, after);
      await writeTxn(kv, after, before.date.slice(0, 7));
      return json(200, { txn: after });
    }
    const t: Txn = { ...normaliseTxn(input), id: newId('t'), createdAt: now, updatedAt: now };
    await writeTxn(kv, t);
    await kv.set(K.purchaseLink(pl[1]), t.id);
    return json(201, { txn: t });
  }
  if (pl && method === 'DELETE') {
    const id = await kv.get<string>(K.purchaseLink(pl[1]));
    const before = id ? await readTxn(kv, id) : null;
    if (before) {
      await audit(kv, now, 'delete', before);
      await kv.delete(K.tx(before.date.slice(0, 7), before.id));
      await kv.delete(K.txIndex(before.id));
    }
    await kv.delete(K.purchaseLink(pl[1]));
    return json(200, { ok: true });
  }

  /* Receipt photos */
  if (p === '/attachments' && method === 'POST') {
    const r = await body<{ dataUrl?: string }>();
    const data = String(r?.dataUrl ?? '');
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) return fail(400, 'Only photos (JPEG/PNG/WebP) can be attached');
    if (data.length > 400_000) return fail(400, 'Photo is too large');
    const id = newId('a');
    await kv.set(K.attachment(id), { id, dataUrl: data, createdAt: now });
    return json(201, { id });
  }
  const att = p.match(/^\/attachments\/(a[0-9a-z]{6,40})$/);
  if (att && method === 'GET') {
    const a = await kv.get<{ dataUrl: string }>(K.attachment(att[1]));
    return a ? json(200, a) : fail(404, 'Photo not found');
  }

  /* Audit history */
  if (p === '/audit' && method === 'GET') {
    const month = url.searchParams.get('month') ?? istDate(now).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) return fail(400, 'Invalid month');
    const keys = await kv.list(`fin/audit/${month}/`);
    const items = (await Promise.all(keys.map((k) => kv.get<{ at: number }>(k)))).filter(Boolean).sort((a, b) => b!.at - a!.at);
    return json(200, { items });
  }

  /* Backup: download everything under fin/ ; restore only ADDS what is missing */
  if (p === '/export' && method === 'GET') {
    const keys = await kv.list('fin/');
    const entries: Record<string, unknown> = {};
    for (const k of keys) entries[k] = await kv.get(k);
    return json(200, { app: 'bowlsoul-finance', version: 1, exportedAt: new Date(now).toISOString(), entries });
  }
  if (p === '/import' && method === 'POST') {
    const r = await body<{ app?: string; entries?: Record<string, unknown> }>();
    if (r?.app !== 'bowlsoul-finance' || !r.entries || typeof r.entries !== 'object') return fail(400, 'This file is not a Bowl Sowl finance backup');
    let added = 0;
    let skipped = 0;
    for (const [k, v] of Object.entries(r.entries)) {
      if (!/^fin\/[\w/.-]{1,160}$/.test(k) || v === null || typeof v === 'undefined') continue;
      if ((await kv.get(k)) !== null) { skipped++; continue; } // never overwrite or delete existing data
      await kv.set(k, v);
      added++;
    }
    return json(200, { added, skipped });
  }

  return fail(404, 'Not found');
}
