import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import Decimal from 'decimal.js';
import type { KV } from './store';
import { addSubscription, countSubscriptions, getVapid, hasSubscription, notifyOwner, removeSubscription, validSubscription, type PushEnv } from './push';
import { money as fmtMoney } from './format';
import { handleFinance, statsOnOrder } from './finance';
import { handleBackup } from './backup';
import {
  MAX_LINES, MAX_QTY, PREP_STEPS, buildUpiUri, cashChange, discountTotal, instagramUrl, istDay, isValidVpa, monthKey, monthOfOrderId, normalizePhone,
  QR_IP_WINDOW_MS, QR_MAX_OPEN_PER_PHONE, QR_MAX_PER_IP,
  type CreateOrderRequest, type Customer, type OrderSource, type PublicMenu, type PublicOrder, type PublicOrderResponse, type ShopConfig, type Menu, type MenuItem, type Order, type PrepStatus, type QueueResponse,
} from '../src/shared/ordering';

export interface Env extends PushEnv {
  ADMIN_PIN?: string;
  ADMIN_SECRET?: string; // optional extra secret for signing tokens
  /** 'production' or 'preview' – shown on /health so test deploys can be verified. */
  STORE_LABEL?: string;
  now?: () => number;
}

const TOKEN_DAYS = 180;
const LOCK_AFTER = 8;
const LOCK_MINUTES = 15;

/* ---------------- helpers ---------------- */

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json(status, { error, ...extra });

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const signingKey = (env: Env) => sha(`bowlsowl-owner|${env.ADMIN_PIN ?? ''}|${env.ADMIN_SECRET ?? ''}`);
function issueToken(env: Env, now: number) {
  const exp = now + TOKEN_DAYS * 86400000;
  return `${exp}.${createHmac('sha256', signingKey(env)).update(String(exp)).digest('hex')}`;
}
function checkToken(env: Env, token: string | null, now: number) {
  if (!env.ADMIN_PIN || !token) return false;
  const [exp, sig] = token.split('.');
  if (!exp || !sig || Number(exp) < now) return false;
  return safeEq(sig, createHmac('sha256', signingKey(env)).update(exp).digest('hex'));
}

function newOrderId(now: number) {
  const ymd = new Date(now + 330 * 60000).toISOString().slice(2, 10).replace(/-/g, ''); // IST date
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return `BS-${ymd}-${Array.from(randomBytes(4), (b) => alphabet[b % alphabet.length]).join('')}`;
}
const orderKey = (id: string) => `orders/${monthOfOrderId(id)}/${id}`;

function clean(s: unknown, max: number) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function withUpi(o: Order) {
  // Pay-later orders get the QR too, for when the customer pays by UPI at pickup.
  return (o.method === 'upi' || o.method === 'later') && o.status === 'awaiting_payment' && isValidVpa(o.upiId)
    ? { ...o, upiUri: buildUpiUri({ upiId: o.upiId, payeeName: o.payeeName, amount: o.total, note: o.upiNote }) }
    : o;
}

function validateMenu(input: unknown): { menu?: Menu; error?: string } {
  const m = input as Menu;
  if (!m || typeof m !== 'object' || !m.business || !Array.isArray(m.items)) return { error: 'Invalid menu' };
  if (!isValidVpa(m.business.upiId)) return { error: 'Invalid UPI ID' };
  if (m.items.length > 300) return { error: 'Too many menu items' };
  const ids = new Set<string>();
  const items: MenuItem[] = [];
  for (const it of m.items) {
    const ok = /^\d+(\.\d{1,2})?$/.test(String(it?.price ?? ''));
    const price = new Decimal(ok ? it.price : 0);
    if (!it?.id || ids.has(it.id) || !clean(it.name, 80) || !ok || price.lte(0) || price.gt(100000)) return { error: `Invalid menu item: ${clean(it?.name, 40) || it?.id}` };
    ids.add(it.id);
    items.push({ id: clean(it.id, 64), name: clean(it.name, 80), category: clean(it.category, 40) || 'Menu', variant: clean(it.variant, 60) || undefined, price: price.toFixed(2), available: it.available !== false });
  }
  const instagram = instagramUrl(m.instagram) ?? undefined;
  const quickNotes = Array.isArray(m.quickNotes) ? [...new Set(m.quickNotes.map((n) => clean(n, 30)).filter(Boolean))].slice(0, 12) : undefined;
  return { menu: { updatedAt: 0, business: { name: clean(m.business.name, 60) || 'Bowl Sowl', upiId: m.business.upiId.trim() }, items, ...(quickNotes ? { quickNotes } : {}), ...(instagram ? { instagram } : {}) } };
}

/* ---- order queue: one small key per open order (no shared list → no lost updates) ---- */
const queueKey = (id: string) => `queue/open/${id}`;
const doneKey = (day: string, id: string) => `queue/done/${day}/${id}`;

/** Next short order number for today (IST). Numbers restart at #1 every day. */
async function nextToken(kv: KV, now: number): Promise<number> {
  const key = `queue/token/${istDay(now)}`;
  const n = ((await kv.get<{ n: number }>(key))?.n ?? 0) + 1;
  await kv.set(key, { n });
  return n;
}

async function leaveQueue(kv: KV, o: Order) {
  await kv.delete(queueKey(o.id));
}

async function notifyNewSelfOrder(kv: KV, env: Env, o: Order) {
  await notifyOwner(kv, env, {
    title: `${o.source === 'qr' ? '🌐 Online order' : '🧾 Self-order'} #${o.token} – ${o.method === 'cash' ? 'collect cash' : o.method === 'later' ? 'pays at pickup' : 'check UPI payment'} ${fmtMoney(o.total)}`,
    body: `${o.items.map((l) => `${l.qty}× ${l.name}`).join(', ')}${o.note ? ` · Note: ${o.note}` : ''}`,
    tag: o.id,
    url: '#/queue',
  }).catch((e) => console.error(e));
}

/** Record a paid order on the customer's profile; returns the visit number. */
async function recordVisit(kv: KV, o: Order, now: number): Promise<number | undefined> {
  const phone = o.customer.phone;
  if (!phone) return undefined;
  const c = (await kv.get<Customer>(`customers/${phone}`)) ?? { phone, firstVisit: now, lastVisit: now, visits: 0, spent: '0.00' };
  c.visits += 1;
  c.lastVisit = now;
  c.spent = new Decimal(c.spent).add(o.total).toFixed(2);
  c.lastOrderId = o.id;
  if (o.customer.name) c.name = o.customer.name;
  if (o.note) c.lastNote = o.note;
  await kv.set(`customers/${phone}`, c);
  return c.visits;
}

/**
 * Rebuild a customer's record from their remaining paid orders (used after deleting an order).
 * Also renumbers visitNo on those orders so visit #1, #2… stay correct.
 */
async function rebuildCustomer(kv: KV, phone: string) {
  const keys = await kv.list('orders/');
  const mine = (await Promise.all(keys.map((k) => kv.get<Order>(k))))
    .filter((o): o is Order => !!o && o.status === 'paid' && o.customer.phone === phone)
    .sort((a, b) => (a.paidAt ?? a.createdAt) - (b.paidAt ?? b.createdAt));
  if (!mine.length) {
    await kv.delete(`customers/${phone}`);
    return;
  }
  let spent = new Decimal(0);
  let name: string | undefined;
  for (const [i, o] of mine.entries()) {
    spent = spent.add(o.total);
    name = o.customer.name || name;
    if (o.visitNo !== i + 1) {
      o.visitNo = i + 1;
      await kv.set(orderKey(o.id), o);
    }
  }
  const last = mine[mine.length - 1];
  const c: Customer = {
    phone, name,
    firstVisit: mine[0].paidAt ?? mine[0].createdAt,
    lastVisit: last.paidAt ?? last.createdAt,
    visits: mine.length,
    spent: spent.toFixed(2),
    lastOrderId: last.id,
  };
  await kv.set(`customers/${phone}`, c);
}

async function notifyPaid(kv: KV, env: Env, o: Order) {
  const who = o.customer.name || (o.customer.phone ? `…${o.customer.phone.slice(-4)}` : 'Walk-in');
  const visit = o.visitNo && o.visitNo > 1 ? ` · visit #${o.visitNo}` : o.visitNo === 1 ? ' · new customer' : '';
  await notifyOwner(kv, env, {
    title: `🥣 ${fmtMoney(o.total)} ${o.method === 'cash' ? 'cash' : 'UPI'} – ${who}`,
    body: `${o.items.map((l) => `${l.qty}× ${l.name}`).join(', ')}${visit}`,
    tag: o.id,
    url: '#/sales',
  }).catch((e) => console.error(e));
}

/** Create an order (counter, kiosk or QR). Returns the saved order, or an error response. */
async function placeOrder(kv: KV, env: Env, now: number, r: CreateOrderRequest | null, src: OrderSource): Promise<Order | Response> {
  if (!r) return fail(400, 'Invalid request');
  const menu = await kv.get<Menu>('menu');
  if (!menu || !menu.items.length) return fail(409, 'The menu is empty. Publish your menu from the owner phone first.');
  const pay = r.method;
  if (pay !== 'upi' && pay !== 'cash' && pay !== 'later') return fail(400, 'Choose UPI, cash or pay later');
  const kiosk = src !== 'counter'; // the customer placed it: staff confirm the payment
  if (pay === 'upi' && !isValidVpa(menu.business.upiId)) return fail(409, 'Set your UPI ID in Settings first.');
  let phone: string | undefined;
  if (src === 'qr' && !normalizePhone(r.phone ?? '')) return fail(400, 'Enter your 10-digit mobile number', { code: 'PHONE' });
  if (r.phone !== undefined && r.phone !== '') {
    const p = normalizePhone(r.phone);
    if (!p) return fail(400, 'Enter a valid 10-digit mobile number');
    phone = p;
  }
  if (!Array.isArray(r.items) || !r.items.length) return fail(400, 'Add at least one item');
  if (r.items.length > MAX_LINES) return fail(400, 'Too many items');
  const byId = new Map(menu.items.map((i) => [i.id, i]));
  const merged = new Map<string, number>();
  for (const l of r.items) {
    const qty = Number(l?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) return fail(400, `Quantity must be 1–${MAX_QTY}`);
    merged.set(String(l.id), (merged.get(String(l.id)) ?? 0) + qty);
  }
  let total = new Decimal(0);
  const items = [];
  for (const [id, qty] of merged) {
    const it = byId.get(id);
    if (!it || !it.available) return fail(409, 'An item is no longer on the menu. Refresh the menu.', { code: 'MENU_CHANGED' });
    if (qty > MAX_QTY) return fail(400, `Quantity must be 1–${MAX_QTY}`);
    const line = new Decimal(it.price).mul(qty); // price always from the published menu
    total = total.add(line);
    items.push({ id, name: it.name, ...(it.variant ? { variant: it.variant } : {}), price: it.price, qty, lineTotal: line.toFixed(2) });
  }
  // Staff discount (counter only – customers can't give themselves one)
  const dc = src === 'counter' ? discountTotal(total.toFixed(2), r.discount) : { discount: '0.00', total: total.toFixed(2) };
  if ('error' in dc) return fail(400, dc.error, { code: 'DISCOUNT' });
  // Returning customer: reuse the saved name when staff didn't type one.
  let name = clean(r.name, 60) || undefined;
  // (Not for QR orders: a stranger typing a number must never see the saved name.)
  if (phone && !name && src !== 'qr') name = (await kv.get<Customer>(`customers/${phone}`))?.name;
  let id = newOrderId(now);
  while (await kv.get(orderKey(id))) id = newOrderId(now);
  const o: Order = {
    id, createdAt: now, updatedAt: now,
    // Self-orders are never marked paid by the customer: staff confirm the UPI money or take the cash.
    status: pay === 'cash' && !kiosk ? 'paid' : 'awaiting_payment',
    method: pay,
    source: src,
    ...(src === 'qr' ? { viewKey: randomBytes(12).toString('base64url') } : {}),
    token: await nextToken(kv, now),
    prep: 'new',
    prepAt: now,
    customer: { phone, name },
    items, total: dc.total,
    ...(dc.discount !== '0.00' ? { subtotal: total.toFixed(2), discount: dc.discount, discountNote: clean(r.discountNote, 60) || undefined } : {}),
    note: clean(r.note, 200) || undefined,
    upiNote: `${menu.business.name} ${id}`.slice(0, 50), upiId: menu.business.upiId, payeeName: menu.business.name,
  };
  if (pay === 'cash' && !kiosk && r.cashGiven !== undefined && r.cashGiven !== null && String(r.cashGiven).trim() !== '') {
    const c = cashChange(o.total, String(r.cashGiven));
    if (!c) return fail(400, 'Enter the cash received as a number, e.g. 500');
    if (Number(c.short) > 0) return fail(400, `Cash received is ₹${c.short} less than the total ₹${o.total}`);
    o.cashGiven = Number(r.cashGiven).toFixed(2);
    o.change = c.change;
  }
  if (o.status === 'paid') {
    o.paidAt = now;
    o.visitNo = await recordVisit(kv, o, now);
  }
  await kv.set(orderKey(id), o);
  await kv.set(queueKey(id), { id, at: now });
  if (o.status === 'paid') {
    await statsOnOrder(kv, o, 1);
    await notifyPaid(kv, env, o);
  } else if (kiosk) await notifyNewSelfOrder(kv, env, o);
  return o;
}

/* ---------------- Scan to order: public part (customer's own phone) ---------------- */

const SHOP_KEY = 'shop/config';
function newShopCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
}
/** The shop's QR settings; created (switched off) the first time the owner opens them. */
async function shopConfig(kv: KV, now: number, create = false): Promise<ShopConfig | null> {
  const c = await kv.get<ShopConfig>(SHOP_KEY);
  if (c || !create) return c;
  const fresh = { code: newShopCode(), accepting: false, updatedAt: now };
  await kv.set(SHOP_KEY, fresh);
  return fresh;
}
function publicMenu(menu: Menu | null, open: boolean): PublicMenu {
  return {
    open: open && !!menu?.items.some((i) => i.available),
    name: menu?.business.name ?? 'Bowl Sowl',
    items: open && menu ? menu.items.filter((i) => i.available).map(({ id, name, category, price }) => ({ id, name, category, price })) : [],
    ...(menu?.quickNotes ? { quickNotes: menu.quickNotes } : {}),
    ...(menu?.instagram ? { instagram: menu.instagram } : {}),
  };
}
function publicOrder(o: Order, menu: Menu | null): PublicOrder {
  const u = withUpi(o) as Order & { upiUri?: string };
  return {
    id: o.id, token: o.token, createdAt: o.createdAt, status: o.status, prep: o.prep ?? 'new', method: o.method, total: o.total,
    name: o.customer.name, items: o.items.map(({ name, qty, lineTotal }) => ({ name, qty, lineTotal })), note: o.note, saysPaidAt: o.saysPaidAt,
    ...(o.discount ? { subtotal: o.subtotal, discount: o.discount, discountNote: o.discountNote } : {}),
    ...(u.upiUri ? { upiUri: u.upiUri } : {}), upiId: o.upiId, payeeName: o.payeeName,
    ...(menu?.instagram ? { instagram: menu.instagram } : {}),
  };
}
/** The connection's IP, hashed (only used to slow down floods of fake orders; never stored in clear). */
function clientKey(req: Request) {
  const ip = req.headers.get('x-nf-client-connection-ip') || (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  return sha(`bowlsowl-ip|${ip}`).slice(0, 24);
}

async function handleShop(req: Request, path: string, method: string, url: URL, body: <T>() => Promise<T | null>, kv: KV, env: Env, now: number): Promise<Response | null> {
  const m = path.match(/^\/shop\/([A-Z0-9]{8})\/(menu|orders)$/);
  if (m) {
    const cfg = await shopConfig(kv, now);
    if (!cfg || !safeEq(m[1], cfg.code)) return fail(404, 'This QR code is no longer in use. Please ask at the counter for the new one.', { code: 'BAD_CODE' });
    const menu = await kv.get<Menu>('menu');
    if (m[2] === 'menu' && method === 'GET') return json(200, publicMenu(menu, cfg.accepting));
    if (m[2] === 'orders' && method === 'POST') {
      if (!cfg.accepting) return fail(409, 'Ordering from your phone is closed right now. Please order at the counter.', { code: 'CLOSED' });
      const r = await body<CreateOrderRequest>();
      const phone = normalizePhone(r?.phone ?? '');
      if (!r || !phone) return fail(400, 'Enter your 10-digit mobile number', { code: 'PHONE' });
      // Limits against fake orders: unfinished orders per mobile number, and new orders per connection.
      const open = (await Promise.all((await kv.list('queue/open/')).map((k) => kv.get<Order>(orderKey(k.slice(k.lastIndexOf('/') + 1))))))
        .filter((o): o is Order => !!o && o.source === 'qr' && o.customer.phone === phone && o.status !== 'cancelled' && o.prep !== 'done' && now - o.createdAt < 6 * 3600000);
      if (open.length >= QR_MAX_OPEN_PER_PHONE) return fail(429, 'You already have an order being made. Please collect it first, or ask at the counter.', { code: 'TOO_MANY' });
      const ipKey = `qr/ip/${clientKey(req)}`;
      const recent = ((await kv.get<{ t: number[] }>(ipKey))?.t ?? []).filter((t) => now - t < QR_IP_WINDOW_MS);
      if (recent.length >= QR_MAX_PER_IP) return fail(429, 'Too many orders from this phone. Please order at the counter.', { code: 'TOO_MANY' });
      const o = await placeOrder(kv, env, now, { items: r.items, phone, name: r.name, note: r.note, method: r.method }, 'qr');
      if (o instanceof Response) return o;
      await kv.set(ipKey, { t: [...recent, now] });
      return json(201, { order: publicOrder(o, menu), key: o.viewKey! } satisfies PublicOrderResponse);
    }
    return fail(405, 'Not allowed');
  }

  // The customer's status page: needs the order's secret key, so nobody can look up other orders.
  const v = path.match(/^\/shop\/orders\/(BS-\d{6}-[A-Z0-9]{4})(?:\/(says-paid|pay-at-counter))?$/);
  if (v) {
    const o = await kv.get<Order>(orderKey(v[1]));
    const k = url.searchParams.get('k') ?? '';
    if (!o || !o.viewKey || !safeEq(k, o.viewKey)) return fail(404, 'Order not found');
    const menu = await kv.get<Menu>('menu');
    if (!v[2] && method === 'GET') return json(200, { order: publicOrder(o, menu), key: k } satisfies PublicOrderResponse);
    if (v[2] && method === 'POST') {
      if (o.status === 'awaiting_payment' && o.method === 'upi') {
        if (v[2] === 'says-paid' && !o.saysPaidAt) {
          // Only a note for the staff – the order stays unpaid until they see the money in the UPI app.
          o.saysPaidAt = now;
          o.updatedAt = now;
          await kv.set(orderKey(o.id), o);
          await notifyOwner(kv, env, { title: `📱 #${o.token} says paid ${fmtMoney(o.total)} – check UPI`, body: `${o.customer.name ?? 'Customer'} · ${o.items.map((l) => `${l.qty}× ${l.name}`).join(', ')}`, tag: o.id, url: '#/queue' }).catch((e) => console.error(e));
        } else if (v[2] === 'pay-at-counter') {
          o.method = 'later';
          o.saysPaidAt = undefined;
          o.updatedAt = now;
          await kv.set(orderKey(o.id), o);
        }
      }
      return json(200, { order: publicOrder(o, menu), key: k } satisfies PublicOrderResponse);
    }
    return fail(405, 'Not allowed');
  }
  return null;
}

/* ---------------- router ---------------- */

export async function handle(req: Request, kv: KV, env: Env): Promise<Response> {
  const now = env.now?.() ?? Date.now();
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, '').replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();
  const body = async <T>() => {
    try {
      const text = await req.text();
      if (text.length > 200_000) throw new Error('too large');
      return (text ? JSON.parse(text) : {}) as T;
    } catch {
      return null;
    }
  };
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '') || null;

  try {
    if (path === '/health' && method === 'GET') return json(200, { ok: true, ownerConfigured: !!env.ADMIN_PIN, store: env.STORE_LABEL ?? 'production' });
    if (path === '/push/key' && method === 'GET') return json(200, { publicKey: (await getVapid(kv, env)).publicKey });

    if (path === '/admin/login' && method === 'POST') {
      if (!env.ADMIN_PIN) return fail(503, 'PIN is not set up yet. Add ADMIN_PIN in Netlify → Environment variables, then redeploy.', { code: 'NOT_CONFIGURED' });
      const lock = (await kv.get<{ fails: number; until: number }>('auth/lock')) ?? { fails: 0, until: 0 };
      if (lock.until > now) return fail(429, `Too many wrong PINs. Try again in ${Math.ceil((lock.until - now) / 60000)} min.`);
      const r = await body<{ pin?: string }>();
      if (r?.pin && safeEq(sha(String(r.pin)), sha(env.ADMIN_PIN))) {
        await kv.set('auth/lock', { fails: 0, until: 0 });
        return json(200, { token: issueToken(env, now) });
      }
      const fails = lock.fails + 1;
      await kv.set('auth/lock', fails >= LOCK_AFTER ? { fails: 0, until: now + LOCK_MINUTES * 60000 } : { fails, until: 0 });
      return fail(401, 'Wrong PIN');
    }

    if (path.startsWith('/shop/')) return (await handleShop(req, path, method, url, body, kv, env, now)) ?? fail(404, 'Not found');
    if (!path.startsWith('/admin/')) return fail(404, 'Not found');
    if (!checkToken(env, token, now)) return fail(401, 'Please log in again', { code: 'AUTH' });

    /* ---- finance (both owner phones) ---- */
    const fin = await handleFinance(path, method, url, body, kv, now, json, fail);
    if (fin) return fin;
    const bk = await handleBackup(path, method, body, kv, now, json, fail);
    if (bk) return bk;

    /* ---- menu (published from the owner phone, used by the counter phone) ---- */
    if (path === '/admin/menu' && method === 'GET') return json(200, (await kv.get<Menu>('menu')) ?? { updatedAt: 0, business: { name: 'Bowl Sowl', upiId: '' }, items: [] });
    if (path === '/admin/menu' && method === 'PUT') {
      const v = validateMenu(await body());
      if (!v.menu) return fail(400, v.error ?? 'Invalid menu');
      v.menu.updatedAt = now;
      await kv.set('menu', v.menu);
      return json(200, { ok: true, updatedAt: now, items: v.menu.items.length });
    }

    /* ---- Scan to order: the owner's switch, and a new code when the old QR must stop working ---- */
    if (path === '/admin/shop' && method === 'GET') return json(200, await shopConfig(kv, now, true));
    if (path === '/admin/shop' && method === 'PUT') {
      const r = await body<{ accepting?: boolean }>();
      if (typeof r?.accepting !== 'boolean') return fail(400, 'Invalid request');
      const c = (await shopConfig(kv, now, true))!;
      const next = { ...c, accepting: r.accepting, updatedAt: now };
      await kv.set(SHOP_KEY, next);
      return json(200, next);
    }
    if (path === '/admin/shop/new-code' && method === 'POST') {
      const c = (await shopConfig(kv, now, true))!;
      const next = { ...c, code: newShopCode(), updatedAt: now };
      await kv.set(SHOP_KEY, next);
      return json(200, next);
    }

    /* ---- orders ---- */
    if (path === '/admin/orders' && method === 'POST') {
      const r = await body<CreateOrderRequest>();
      const o = await placeOrder(kv, env, now, r, r?.source === 'kiosk' ? 'kiosk' : 'counter');
      return o instanceof Response ? o : json(201, { order: withUpi(o) });
    }

    const act = path.match(/^\/admin\/orders\/(BS-\d{6}-[A-Z0-9]{4})\/(paid|cancel)$/);
    if (act && method === 'POST') {
      const o = await kv.get<Order>(orderKey(act[1]));
      if (!o) return fail(404, 'Order not found');
      if (act[2] === 'paid') {
        if (o.status === 'paid') return json(200, { order: o }); // double tap is harmless
        if (o.status !== 'awaiting_payment') return fail(409, 'This order was cancelled');
        // How it was actually paid: needed for pay-later orders; also lets a "cash" order be paid by UPI and vice versa.
        const how = (await body<{ method?: string }>())?.method;
        if (how !== undefined && how !== 'cash' && how !== 'upi') return fail(400, 'Paid by cash or UPI?');
        if (o.method === 'later' && !how) return fail(400, 'Choose how the customer paid: cash or UPI', { code: 'HOW_PAID' });
        if (how) o.method = how;
        o.status = 'paid';
        o.paidAt = now;
        o.updatedAt = now;
        o.visitNo = await recordVisit(kv, o, now);
        await kv.set(orderKey(o.id), o);
        await statsOnOrder(kv, o, 1);
        await notifyPaid(kv, env, o);
        return json(200, { order: o });
      }
      if (o.status !== 'awaiting_payment') return fail(409, 'Only unpaid orders can be cancelled');
      o.status = 'cancelled';
      o.updatedAt = now;
      await kv.set(orderKey(o.id), o);
      await leaveQueue(kv, o);
      return json(200, { order: o });
    }

    const del = path.match(/^\/admin\/orders\/(BS-\d{6}-[A-Z0-9]{4})$/);
    if (del && method === 'DELETE') {
      const o = await kv.get<Order>(orderKey(del[1]));
      if (!o) return fail(404, 'Order not found');
      await kv.set(`deleted/${del[1]}`, { ...o, deletedAt: now }); // kept in case of a mistake
      await kv.delete(orderKey(o.id));
      await leaveQueue(kv, o);
      if (o.status === 'paid') await statsOnOrder(kv, o, -1);
      if (o.status === 'paid' && o.customer.phone) await rebuildCustomer(kv, o.customer.phone);
      return json(200, { ok: true, id: o.id });
    }

    // Discount on an unpaid order (e.g. at hand-over: "late 12 min → ₹12 off"). "0" removes it.
    const discM = path.match(/^\/admin\/orders\/(BS-\d{6}-[A-Z0-9]{4})\/discount$/);
    if (discM && method === 'POST') {
      const r = await body<{ discount?: string; note?: string }>();
      const o = await kv.get<Order>(orderKey(discM[1]));
      if (!o) return fail(404, 'Order not found');
      if (o.status !== 'awaiting_payment') return fail(409, o.status === 'paid' ? 'This order is already paid – a discount can only be given before payment.' : 'This order was cancelled');
      const sub = o.subtotal ?? o.total;
      const dc = discountTotal(sub, r?.discount);
      if ('error' in dc) return fail(400, dc.error, { code: 'DISCOUNT' });
      o.total = dc.total;
      if (dc.discount === '0.00') { delete o.subtotal; delete o.discount; delete o.discountNote; }
      else { o.subtotal = sub; o.discount = dc.discount; o.discountNote = clean(r?.note, 60) || undefined; }
      o.updatedAt = now;
      await kv.set(orderKey(o.id), o);
      return json(200, { order: withUpi(o) });
    }

    const prepM = path.match(/^\/admin\/orders\/(BS-\d{6}-[A-Z0-9]{4})\/prep$/);
    if (prepM && method === 'POST') {
      const r = await body<{ prep?: string }>();
      const prep = r?.prep as PrepStatus;
      if (!PREP_STEPS.includes(prep)) return fail(400, 'Invalid step');
      const o = await kv.get<Order>(orderKey(prepM[1]));
      if (!o) return fail(404, 'Order not found');
      if (o.status === 'cancelled') return fail(409, 'This order was cancelled');
      const was = o.prep;
      const wasAt = o.prepAt ?? now;
      o.prep = prep;
      o.prepAt = now;
      if (prep === 'done') o.doneAt = now;
      else delete o.doneAt;
      o.updatedAt = now;
      await kv.set(orderKey(o.id), o);
      if (prep === 'done') {
        await kv.delete(queueKey(o.id));
        await kv.set(doneKey(istDay(now), o.id), { id: o.id, at: now });
      } else {
        await kv.set(queueKey(o.id), { id: o.id, at: o.createdAt });
        if (was === 'done') await kv.delete(doneKey(istDay(wasAt), o.id)); // undo
      }
      return json(200, { order: withUpi(o) });
    }

    if (path === '/admin/queue' && method === 'GET') {
      const load = async (prefix: string) => (await Promise.all((await kv.list(prefix)).map(async (k) => kv.get<Order>(orderKey(k.slice(k.lastIndexOf('/') + 1)))))).filter((o): o is Order => !!o);
      const open = (await load('queue/open/')).filter((o) => o.status !== 'cancelled' && o.prep !== 'done').sort((a, b) => a.createdAt - b.createdAt);
      const done = (await load(`queue/done/${istDay(now)}/`)).filter((o) => o.prep === 'done').sort((a, b) => (b.prepAt ?? 0) - (a.prepAt ?? 0)).slice(0, 30);
      return json(200, { open: open.map(withUpi), done, serverTime: now } satisfies QueueResponse);
    }

    if (path === '/admin/orders' && method === 'GET') {
      const month = url.searchParams.get('month') ?? monthKey(now);
      if (!/^\d{4}-\d{2}$/.test(month)) return fail(400, 'Invalid month');
      const keys = await kv.list(`orders/${month}/`);
      const orders = (await Promise.all(keys.map((k) => kv.get<Order>(k)))).filter((o): o is Order => !!o).sort((a, b) => b.createdAt - a.createdAt);
      return json(200, { month, orders: orders.map(withUpi), serverTime: now });
    }

    /* ---- customers ---- */
    if (path === '/admin/customers' && method === 'GET') {
      const keys = await kv.list('customers/');
      const list = (await Promise.all(keys.map((k) => kv.get<Customer>(k)))).filter((c): c is Customer => !!c);
      return json(200, { customers: list });
    }
    const cm = path.match(/^\/admin\/customers\/(\d{10})$/);
    if (cm && method === 'GET') {
      const c = await kv.get<Customer>(`customers/${cm[1]}`);
      return c ? json(200, { customer: c }) : fail(404, 'New customer', { code: 'NEW' });
    }

    /* ---- push notifications ---- */
    if (path === '/admin/push/subscribe' && method === 'POST') {
      const r = await body<{ subscription?: unknown; label?: string }>();
      if (!validSubscription(r?.subscription)) return fail(400, 'Invalid notification subscription');
      return json(200, { ok: true, devices: await addSubscription(kv, r!.subscription as never, clean(r?.label, 60) || 'Phone', now) });
    }
    if (path === '/admin/push/unsubscribe' && method === 'POST') {
      const r = await body<{ endpoint?: string }>();
      if (r?.endpoint) await removeSubscription(kv, String(r.endpoint));
      return json(200, { ok: true, devices: await countSubscriptions(kv) });
    }
    if (path === '/admin/push/status' && method === 'GET') {
      const ep = url.searchParams.get('endpoint');
      return json(200, { subscribed: ep ? await hasSubscription(kv, ep) : false, devices: await countSubscriptions(kv) });
    }
    if (path === '/admin/push/test' && method === 'POST') {
      return json(200, await notifyOwner(kv, env, { title: '🔔 Bowl Sowl notifications are on', body: 'You will get an alert like this for every paid order.', tag: 'test', url: '#/sales' }));
    }

    return fail(404, 'Not found');
  } catch (e) {
    console.error(e);
    return fail(500, 'Something went wrong. Please try again.');
  }
}
