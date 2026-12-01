import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import Decimal from 'decimal.js';
import type { KV } from './store';
import { addSubscription, countSubscriptions, getVapid, hasSubscription, notifyOwner, removeSubscription, validSubscription, type PushEnv } from './push';
import { money as fmtMoney } from './format';
import {
  MAX_LINES, MAX_QTY, NEXT_STATUSES, buildUpiUri, isValidVpa, normalizePhone, normalizeUtr,
  type BusinessInfo, type CreateOrderRequest, type CustomerOrderView, type MenuItem, type Order, type OrderStatus, type PublicMenu,
} from '../src/shared/ordering';

export interface Env extends PushEnv {
  ADMIN_PIN?: string;
  ADMIN_SECRET?: string; // optional extra secret for signing owner tokens
  now?: () => number;
}

const TOKEN_DAYS = 180;
const LOCK_AFTER = 8; // failed PIN attempts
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

function signingKey(env: Env) {
  return sha(`bowlsowl-owner|${env.ADMIN_PIN ?? ''}|${env.ADMIN_SECRET ?? ''}`);
}
function issueToken(env: Env, now: number) {
  const exp = now + TOKEN_DAYS * 86400000;
  const sig = createHmac('sha256', signingKey(env)).update(String(exp)).digest('hex');
  return `${exp}.${sig}`;
}
function checkToken(env: Env, token: string | null, now: number) {
  if (!env.ADMIN_PIN || !token) return false;
  const [exp, sig] = token.split('.');
  if (!exp || !sig || Number(exp) < now) return false;
  const want = createHmac('sha256', signingKey(env)).update(exp).digest('hex');
  return safeEq(sig, want);
}

function orderId(now: number) {
  const d = new Date(now + 330 * 60000); // IST date in the id
  const ymd = d.toISOString().slice(2, 10).replace(/-/g, '');
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const r = randomBytes(4);
  const suffix = Array.from(r.subarray(0, 4), (b) => alphabet[b % alphabet.length]).join('');
  return `BS-${ymd}-${suffix}`;
}

function clean(s: unknown, max: number) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function customerView(o: Order): CustomerOrderView {
  const { duplicateUtrOf: _d, ...rest } = o;
  return { ...rest, upiUri: buildUpiUri({ upiId: o.upiId, payeeName: o.payeeName, amount: o.total, note: o.upiNote }) };
}

const DEFAULT_MENU: PublicMenu = {
  updatedAt: 0,
  business: { name: 'Bowl Sowl', upiId: '', acceptingOrders: false },
  items: [],
};

/* ---------------- validation of owner-published menu ---------------- */

function validateMenu(input: unknown): { menu?: PublicMenu; error?: string } {
  const m = input as PublicMenu;
  if (!m || typeof m !== 'object' || !m.business || !Array.isArray(m.items)) return { error: 'Invalid menu' };
  const b = m.business;
  if (!isValidVpa(b.upiId)) return { error: 'Invalid UPI ID' };
  if (m.items.length > 200) return { error: 'Too many menu items' };
  const items: MenuItem[] = [];
  const ids = new Set<string>();
  for (const it of m.items) {
    const price = new Decimal(String(it?.price ?? 'x').match(/^\d+(\.\d{1,2})?$/) ? it.price : 'NaN');
    if (!it?.id || ids.has(it.id) || !clean(it.name, 80) || price.isNaN() || price.lte(0) || price.gt(100000)) return { error: `Invalid menu item: ${clean(it?.name, 40) || it?.id}` };
    ids.add(it.id);
    items.push({
      id: clean(it.id, 64),
      name: clean(it.name, 80),
      category: clean(it.category, 40) || 'Menu',
      variant: clean(it.variant, 60) || undefined,
      description: clean(it.description, 300) || undefined,
      price: price.toFixed(2),
      ingredients: (Array.isArray(it.ingredients) ? it.ingredients : []).slice(0, 40).map((x) => clean(x, 60)).filter(Boolean),
      nutrition: it.nutrition && typeof it.nutrition === 'object' ? {
        energy: it.nutrition.energy ? clean(it.nutrition.energy, 10) : undefined,
        protein: it.nutrition.protein ? clean(it.nutrition.protein, 10) : undefined,
        fiber: it.nutrition.fiber ? clean(it.nutrition.fiber, 10) : undefined,
        carbs: it.nutrition.carbs ? clean(it.nutrition.carbs, 10) : undefined,
        fat: it.nutrition.fat ? clean(it.nutrition.fat, 10) : undefined,
        sugar: it.nutrition.sugar ? clean(it.nutrition.sugar, 10) : undefined,
        complete: !!it.nutrition.complete,
      } : undefined,
      available: it.available !== false,
    });
  }
  const business: BusinessInfo = {
    name: clean(b.name, 60) || 'Bowl Sowl',
    upiId: b.upiId.trim(),
    acceptingOrders: !!b.acceptingOrders,
    message: clean(b.message, 200) || undefined,
  };
  return { menu: { updatedAt: 0, business, items } };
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
  const ownerToken = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '') || null;
  const isOwner = () => checkToken(env, ownerToken, now);

  try {
    /* ---- public ---- */
    if (path === '/health' && method === 'GET') return json(200, { ok: true, ownerConfigured: !!env.ADMIN_PIN });

    if (path === '/push/key' && method === 'GET') return json(200, { publicKey: (await getVapid(kv, env)).publicKey });

    if (path === '/menu' && method === 'GET') {
      const menu = (await kv.get<PublicMenu>('menu')) ?? DEFAULT_MENU;
      return json(200, { ...menu, items: menu.items.filter((i) => i.available) });
    }

    if (path === '/orders' && method === 'POST') {
      const r = await body<CreateOrderRequest>();
      if (!r) return fail(400, 'Invalid request');
      const menu = await kv.get<PublicMenu>('menu');
      if (!menu || !menu.business.acceptingOrders || !isValidVpa(menu.business.upiId)) return fail(409, 'Sorry, we are not taking orders right now.');
      const name = clean(r.name, 60);
      const phone = normalizePhone(r.phone);
      if (name.length < 2) return fail(400, 'Please enter your name');
      if (!phone) return fail(400, 'Please enter a valid 10-digit mobile number');
      if (!Array.isArray(r.items) || !r.items.length) return fail(400, 'Your cart is empty');
      if (r.items.length > MAX_LINES) return fail(400, 'Too many items');

      // prices always come from the published menu, never from the browser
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
        if (!it || !it.available) return fail(409, 'Some items are no longer available. Please refresh the menu.', { code: 'MENU_CHANGED' });
        if (qty > MAX_QTY) return fail(400, `Quantity must be 1–${MAX_QTY}`);
        const line = new Decimal(it.price).mul(qty);
        total = total.add(line);
        items.push({ id, name: it.name + (it.variant ? ` (${it.variant})` : ''), price: it.price, qty, lineTotal: line.toFixed(2) });
      }

      // basic abuse guard: at most 5 unpaid orders per phone in the last 6 hours
      const open = (await listOrders(kv)).filter((o) => o.customer.phone === phone && o.status === 'awaiting_payment' && now - o.createdAt < 6 * 3600000);
      if (open.length >= 5) return fail(429, 'You have several unpaid orders. Please pay or cancel them first.');

      let id = orderId(now);
      while (await kv.get(`orders/${id}`)) id = orderId(now);
      const token = randomBytes(18).toString('base64url');
      const order: Order & { tokenHash: string } = {
        id,
        createdAt: now,
        updatedAt: now,
        status: 'awaiting_payment',
        customer: { name, phone, note: clean(r.note, 300) || undefined },
        items,
        total: total.toFixed(2),
        upiNote: `${menu.business.name} order ${id}`.slice(0, 50),
        upiId: menu.business.upiId,
        payeeName: menu.business.name,
        history: [{ at: now, status: 'awaiting_payment', by: 'customer' }],
        tokenHash: sha(token),
      };
      await kv.set(`orders/${id}`, order);
      const summary = items.map((l) => `${l.qty}× ${l.name}`).join(', ');
      await notifyOwner(kv, env, {
        title: `🥣 New order ${fmtMoney(order.total)} – ${name}`,
        body: `${summary}\nWaiting for payment · ${id}`,
        tag: id,
        url: '#/orders',
      }).catch((e) => console.error(e));
      return json(201, { order: customerView(stripToken(order)), token });
    }

    const m = path.match(/^\/orders\/(BS-[A-Z0-9-]{6,20})(?:\/(utr|cancel))?$/);
    if (m) {
      const action = m[2];
      const payload = method === 'POST' ? ((await body<{ t?: string; utr?: string }>()) ?? {}) : {};
      const token = method === 'GET' ? url.searchParams.get('t') : (payload.t ?? null);
      const o = await kv.get<Order & { tokenHash: string }>(`orders/${m[1]}`);
      if (!o || !token || !safeEq(sha(String(token)), o.tokenHash)) return fail(404, 'Order not found');

      if (!action && method === 'GET') return json(200, { order: customerView(stripToken(o)) });

      if (action === 'utr' && method === 'POST') {
        const utr = normalizeUtr(payload.utr ?? '');
        if (!utr) return fail(400, 'Enter the 12-digit UTR / UPI reference number from your payment app');
        if (o.status !== 'awaiting_payment' && o.status !== 'rejected') return fail(409, 'Payment reference already received for this order');
        const prev = await kv.get<string>(`utr/${utr}`);
        o.utr = utr;
        o.duplicateUtrOf = prev && prev !== o.id ? prev : undefined;
        o.rejectReason = undefined;
        o.status = 'payment_to_verify';
        o.updatedAt = now;
        o.history.push({ at: now, status: 'payment_to_verify', by: 'customer', note: `UTR ${utr}` });
        await kv.set(`orders/${o.id}`, o);
        if (!prev) await kv.set(`utr/${utr}`, o.id);
        await notifyOwner(kv, env, {
          title: `💰 Payment to verify ${fmtMoney(o.total)} – ${o.customer.name}`,
          body: `UTR ${utr}${o.duplicateUtrOf ? ` ⚠ already used on ${o.duplicateUtrOf}` : ''}\nCheck PhonePe, then confirm · ${o.id}`,
          tag: o.id,
          url: '#/orders',
        }).catch((e) => console.error(e));
        return json(200, { order: customerView(stripToken(o)) });
      }

      if (action === 'cancel' && method === 'POST') {
        if (o.status !== 'awaiting_payment') return fail(409, 'This order can no longer be cancelled here. Please contact us.');
        o.status = 'cancelled';
        o.updatedAt = now;
        o.history.push({ at: now, status: 'cancelled', by: 'customer' });
        await kv.set(`orders/${o.id}`, o);
        return json(200, { order: customerView(stripToken(o)) });
      }
      return fail(405, 'Method not allowed');
    }

    /* ---- owner ---- */
    if (path === '/admin/login' && method === 'POST') {
      if (!env.ADMIN_PIN) return fail(503, 'Owner PIN is not set up yet. Add ADMIN_PIN in Netlify → Site configuration → Environment variables, then redeploy.', { code: 'NOT_CONFIGURED' });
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

    if (path.startsWith('/admin/')) {
      if (!isOwner()) return fail(401, 'Please log in again', { code: 'AUTH' });

      if (path === '/admin/menu' && method === 'PUT') {
        const v = validateMenu(await body());
        if (!v.menu) return fail(400, v.error ?? 'Invalid menu');
        v.menu.updatedAt = now;
        await kv.set('menu', v.menu);
        return json(200, { ok: true, updatedAt: now, items: v.menu.items.length });
      }

      if (path === '/admin/push/subscribe' && method === 'POST') {
        const r = await body<{ subscription?: unknown; label?: string }>();
        if (!validSubscription(r?.subscription)) return fail(400, 'Invalid notification subscription');
        const devices = await addSubscription(kv, r!.subscription as never, clean(r?.label, 60) || 'Phone', now);
        return json(200, { ok: true, devices });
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
        const r = await notifyOwner(kv, env, { title: '🔔 Bowl Sowl notifications are on', body: 'You will get an alert like this for every new order.', tag: 'test', url: '#/orders' });
        return json(200, r);
      }

      if (path === '/admin/orders' && method === 'GET') {
        const since = Number(url.searchParams.get('since') ?? 0);
        const all = (await listOrders(kv)).filter((o) => o.updatedAt >= since).sort((a, b) => b.createdAt - a.createdAt).slice(0, 300);
        return json(200, { orders: all.map(stripToken), serverTime: now });
      }

      const s = path.match(/^\/admin\/orders\/(BS-[A-Z0-9-]{6,20})\/status$/);
      if (s && method === 'POST') {
        const r = await body<{ status?: OrderStatus; note?: string }>();
        const o = await kv.get<Order & { tokenHash: string }>(`orders/${s[1]}`);
        if (!o) return fail(404, 'Order not found');
        const next = r?.status as OrderStatus;
        if (!next || !NEXT_STATUSES[o.status].includes(next)) return fail(409, `Cannot change from "${o.status}" to "${next}"`);
        const note = clean(r?.note, 200) || undefined;
        if (next === 'rejected' && !note) return fail(400, 'Please give a reason');
        o.status = next;
        o.updatedAt = now;
        if (next === 'rejected') o.rejectReason = note;
        o.history.push({ at: now, status: next, by: 'owner', note });
        await kv.set(`orders/${o.id}`, o);
        return json(200, { order: stripToken(o) });
      }
      return fail(404, 'Not found');
    }

    return fail(404, 'Not found');
  } catch (e) {
    console.error(e);
    return fail(500, 'Something went wrong. Please try again.');
  }
}

function stripToken<T extends { tokenHash?: string }>(o: T): Omit<T, 'tokenHash'> {
  const { tokenHash: _t, ...rest } = o;
  return rest;
}

async function listOrders(kv: KV): Promise<(Order & { tokenHash: string })[]> {
  const keys = await kv.list('orders/');
  const out = await Promise.all(keys.map((k) => kv.get<Order & { tokenHash: string }>(k)));
  return out.filter((o): o is Order & { tokenHash: string } => !!o);
}
