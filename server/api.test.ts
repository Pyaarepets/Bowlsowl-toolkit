import { handle, type Env } from './api';
import { MemoryKV } from './store';
import type { CreateOrderResponse, PublicMenu } from '../src/shared/ordering';
import { buildUpiUri, normalizePhone, normalizeUtr } from '../src/shared/ordering';

let kv: MemoryKV;
let clock = 1796200000000;
const env: Env = { ADMIN_PIN: '482913', now: () => clock };

const call = async (method: string, path: string, body?: unknown, token?: string) => {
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

const MENU: PublicMenu = {
  updatedAt: 0,
  business: { name: 'Bowl Sowl', upiId: '9327382503@ybl', acceptingOrders: true },
  items: [
    { id: 'pb', name: 'Peanut Butter Sandwich', category: 'Sandwich', price: '79', ingredients: ['Multigrain Bread', 'Peanut Butter'], available: true },
    { id: 'oats', name: 'Overnight Soaked Oats', category: 'Bowls', price: '99.5', ingredients: ['Oats', 'Milk', 'Chia Seeds'], available: true },
    { id: 'off', name: 'Seasonal Bowl', category: 'Bowls', price: '129', ingredients: [], available: false },
  ],
};

async function login() {
  return (await call('POST', '/admin/login', { pin: '482913' })).data.token as string;
}
async function publish(menu = MENU) {
  return call('PUT', '/admin/menu', menu, await login());
}
async function order(items = [{ id: 'pb', qty: 2 }, { id: 'oats', qty: 1 }]) {
  return call('POST', '/orders', { items, name: 'Riya', phone: '+91 98765 43210' });
}

beforeEach(() => {
  kv = new MemoryKV();
  clock = 1796200000000;
});

describe('shared helpers', () => {
  it('normalises Indian mobile numbers', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizePhone('09876543210')).toBe('9876543210');
    expect(normalizePhone('919876543210')).toBe('9876543210');
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('5876543210')).toBeNull();
  });
  it('accepts UTR / transaction ids', () => {
    expect(normalizeUtr(' 4123 5678 9012 ')).toBe('412356789012');
    expect(normalizeUtr('T2512011234567890123')).toBe('T2512011234567890123');
    expect(normalizeUtr('abc')).toBeNull();
  });
  it('builds a standard UPI link', () => {
    expect(buildUpiUri({ upiId: '9327382503@ybl', payeeName: 'Bowl Sowl', amount: '257.50', note: 'Bowl Sowl order BS-1' })).toBe(
      'upi://pay?pa=9327382503@ybl&pn=Bowl%20Sowl&am=257.50&cu=INR&tn=Bowl%20Sowl%20order%20BS-1',
    );
  });
});

describe('owner login & menu', () => {
  it('reports when the PIN is not configured', async () => {
    const r = await handle(new Request('https://x/api/admin/login', { method: 'POST', body: '{"pin":"1"}' }), kv, {});
    expect(r.status).toBe(503);
  });
  it('rejects wrong PINs and locks after repeated failures', async () => {
    for (let i = 0; i < 7; i++) expect((await call('POST', '/admin/login', { pin: '000000' })).status).toBe(401);
    expect((await call('POST', '/admin/login', { pin: '000000' })).status).toBe(401); // 8th → locks
    expect((await call('POST', '/admin/login', { pin: '482913' })).status).toBe(429);
    clock += 16 * 60000;
    expect((await call('POST', '/admin/login', { pin: '482913' })).status).toBe(200);
  });
  it('owner endpoints require a valid token', async () => {
    expect((await call('PUT', '/admin/menu', MENU)).status).toBe(401);
    expect((await call('GET', '/admin/orders', undefined, 'bogus.token')).status).toBe(401);
    expect((await publish()).status).toBe(200);
  });
  it('tokens expire and are invalidated by changing the PIN', async () => {
    const t = await login();
    const other = await handle(new Request('https://x/api/admin/orders', { headers: { authorization: `Bearer ${t}` } }), kv, { ADMIN_PIN: 'new-pin' });
    expect(other.status).toBe(401);
    clock += 181 * 86400000;
    expect((await call('GET', '/admin/orders', undefined, t)).status).toBe(401);
  });
  it('public menu hides unavailable items and never contains costs', async () => {
    await publish({ ...MENU, items: MENU.items.map((i) => ({ ...i, cost: '12.34' }) as never) });
    const r = await call('GET', '/menu');
    expect(r.data.items.map((i: any) => i.id)).toEqual(['pb', 'oats']);
    expect(JSON.stringify(r.data)).not.toContain('12.34');
    expect(r.data.items[1].price).toBe('99.50');
  });
  it('validates the published menu', async () => {
    const t = await login();
    expect((await call('PUT', '/admin/menu', { ...MENU, business: { ...MENU.business, upiId: 'not-upi' } }, t)).status).toBe(400);
    expect((await call('PUT', '/admin/menu', { ...MENU, items: [{ ...MENU.items[0], price: '-5' }] }, t)).status).toBe(400);
  });
});

describe('customer orders', () => {
  it('computes the total from menu prices, not from the browser', async () => {
    await publish();
    const r = await call('POST', '/orders', { items: [{ id: 'pb', qty: 2, price: '1' }, { id: 'oats', qty: 1 }], name: 'Riya', phone: '9876543210', total: '1' });
    expect(r.status).toBe(201);
    const o = (r.data as CreateOrderResponse).order;
    expect(o.total).toBe('257.50'); // 2×79 + 99.50
    expect(o.items.map((l) => l.lineTotal)).toEqual(['158.00', '99.50']);
    expect(o.status).toBe('awaiting_payment');
    expect(o.id).toMatch(/^BS-\d{6}-[A-Z0-9]{4}$/);
    expect(o.upiUri).toContain('am=257.50');
    expect(o.upiUri).toContain('pa=9327382503@ybl');
    expect(o.upiUri).toContain(encodeURIComponent(o.id));
  });
  it('rejects bad orders', async () => {
    expect((await order()).status).toBe(409); // no menu published yet
    await publish();
    expect((await call('POST', '/orders', { items: [{ id: 'pb', qty: 1 }], name: 'R', phone: '9876543210' })).status).toBe(400);
    expect((await call('POST', '/orders', { items: [{ id: 'pb', qty: 1 }], name: 'Riya', phone: '123' })).status).toBe(400);
    expect((await call('POST', '/orders', { items: [], name: 'Riya', phone: '9876543210' })).status).toBe(400);
    expect((await order([{ id: 'pb', qty: 0 }])).status).toBe(400);
    expect((await order([{ id: 'pb', qty: 1.5 }])).status).toBe(400);
    expect((await order([{ id: 'pb', qty: 21 }])).status).toBe(400);
    expect((await order([{ id: 'off', qty: 1 }])).data.code).toBe('MENU_CHANGED');
    expect((await order([{ id: 'nope', qty: 1 }])).status).toBe(409);
  });
  it('stops taking orders when the owner pauses ordering', async () => {
    await publish({ ...MENU, business: { ...MENU.business, acceptingOrders: false } });
    expect((await order()).status).toBe(409);
  });
  it('limits unpaid orders per phone', async () => {
    await publish();
    for (let i = 0; i < 5; i++) expect((await order()).status).toBe(201);
    expect((await order()).status).toBe(429);
  });
  it('a customer can only see their own order with its secret token', async () => {
    await publish();
    const { order: o, token } = (await order()).data as CreateOrderResponse;
    expect((await call('GET', `/orders/${o.id}?t=${token}`)).status).toBe(200);
    expect((await call('GET', `/orders/${o.id}?t=wrong`)).status).toBe(404);
    expect((await call('GET', `/orders/${o.id}`)).status).toBe(404);
    const view = (await call('GET', `/orders/${o.id}?t=${token}`)).data.order;
    expect(view.tokenHash).toBeUndefined();
  });
});

describe('payment verification flow', () => {
  it('customer submits UTR → owner verifies → preparing → ready → completed', async () => {
    await publish();
    const { order: o, token } = (await order()).data as CreateOrderResponse;
    const bad = await call('POST', `/orders/${o.id}/utr`, { t: token, utr: '12' });
    expect(bad.status).toBe(400);
    const u = await call('POST', `/orders/${o.id}/utr`, { t: token, utr: '4123 5678 9012' });
    expect(u.data.order.status).toBe('payment_to_verify');
    expect(u.data.order.utr).toBe('412356789012');
    expect((await call('POST', `/orders/${o.id}/utr`, { t: token, utr: '412356789099' })).status).toBe(409);

    const t = await login();
    const list = await call('GET', '/admin/orders', undefined, t);
    expect(list.data.orders[0]).toMatchObject({ id: o.id, status: 'payment_to_verify', utr: '412356789012', customer: { phone: '9876543210' } });
    expect(list.data.orders[0].tokenHash).toBeUndefined();

    expect((await call('POST', `/admin/orders/${o.id}/status`, { status: 'completed' }, t)).status).toBe(409); // must verify first
    for (const s of ['paid', 'preparing', 'ready', 'completed']) {
      const r = await call('POST', `/admin/orders/${o.id}/status`, { status: s }, t);
      expect(r.data.order.status).toBe(s);
    }
    const final = (await call('GET', `/orders/${o.id}?t=${token}`)).data.order;
    expect(final.history.map((h: any) => h.status)).toEqual(['awaiting_payment', 'payment_to_verify', 'paid', 'preparing', 'ready', 'completed']);
  });

  it('owner can reject (with reason) and customer can resubmit', async () => {
    await publish();
    const { order: o, token } = (await order()).data as CreateOrderResponse;
    await call('POST', `/orders/${o.id}/utr`, { t: token, utr: '412356789012' });
    const t = await login();
    expect((await call('POST', `/admin/orders/${o.id}/status`, { status: 'rejected' }, t)).status).toBe(400);
    const r = await call('POST', `/admin/orders/${o.id}/status`, { status: 'rejected', note: 'Not received in PhonePe' }, t);
    expect(r.data.order.rejectReason).toBe('Not received in PhonePe');
    const again = await call('POST', `/orders/${o.id}/utr`, { t: token, utr: '999956789012' });
    expect(again.data.order.status).toBe('payment_to_verify');
    expect(again.data.order.rejectReason).toBeUndefined();
  });

  it('flags a UTR that was already used on another order', async () => {
    await publish();
    const a = (await order()).data as CreateOrderResponse;
    const b = (await order()).data as CreateOrderResponse;
    await call('POST', `/orders/${a.order.id}/utr`, { t: a.token, utr: '412356789012' });
    await call('POST', `/orders/${b.order.id}/utr`, { t: b.token, utr: '412356789012' });
    const list = (await call('GET', '/admin/orders', undefined, await login())).data.orders;
    expect(list.find((x: any) => x.id === b.order.id).duplicateUtrOf).toBe(a.order.id);
    expect(list.find((x: any) => x.id === a.order.id).duplicateUtrOf).toBeUndefined();
    // the customer never sees the duplicate flag
    expect((await call('GET', `/orders/${b.order.id}?t=${b.token}`)).data.order.duplicateUtrOf).toBeUndefined();
  });

  it('customer can cancel only before paying; owner can mark cash orders paid', async () => {
    await publish();
    const a = (await order()).data as CreateOrderResponse;
    expect((await call('POST', `/orders/${a.order.id}/cancel`, { t: a.token })).data.order.status).toBe('cancelled');
    const b = (await order()).data as CreateOrderResponse;
    await call('POST', `/orders/${b.order.id}/utr`, { t: b.token, utr: '412356789012' });
    expect((await call('POST', `/orders/${b.order.id}/cancel`, { t: b.token })).status).toBe(409);
    const c = (await order()).data as CreateOrderResponse;
    expect((await call('POST', `/admin/orders/${c.order.id}/status`, { status: 'paid', note: 'Paid cash' }, await login())).data.order.status).toBe('paid');
  });

  it('owner order list supports "since" for cheap polling', async () => {
    await publish();
    await order();
    clock += 60000;
    const t = await login();
    expect((await call('GET', `/admin/orders?since=${clock}`, undefined, t)).data.orders.length).toBe(0);
    expect((await call('GET', `/admin/orders?since=0`, undefined, t)).data.orders.length).toBe(1);
  });
});
