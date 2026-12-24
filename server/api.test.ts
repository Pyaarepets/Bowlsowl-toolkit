import { cashChange, cashSuggestions, receiptText } from '../src/shared/ordering';
import { handle, type Env } from './api';
import { MemoryKV } from './store';
import type { Menu, Order } from '../src/shared/ordering';
import { buildUpiUri, monthKey, monthOfOrderId, normalizePhone } from '../src/shared/ordering';

let kv: MemoryKV;
let clock = Date.UTC(2026, 11, 1, 6, 0); // 1 Dec 2026, 11:30 IST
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

const MENU: Menu = {
  updatedAt: 0,
  business: { name: 'Bowl Sowl', upiId: '9327382503@ybl' },
  items: [
    { id: 'pb', name: 'Peanut Butter Sandwich', category: 'Sandwich', price: '79', available: true },
    { id: 'oats', name: 'Overnight Soaked Oats', category: 'Bowls', price: '99.5', available: true },
    { id: 'off', name: 'Seasonal Bowl', category: 'Bowls', price: '129', available: false },
  ],
};

let T = '';
const order = (o: Record<string, unknown>) => call('POST', '/admin/orders', { items: [{ id: 'pb', qty: 2 }, { id: 'oats', qty: 1 }], phone: '98765 43210', method: 'upi', ...o }, T);

beforeEach(async () => {
  kv = new MemoryKV();
  clock = Date.UTC(2026, 11, 1, 6, 0);
  T = (await call('POST', '/admin/login', { pin: '482913' })).data.token;
  await call('PUT', '/admin/menu', MENU, T);
});

describe('helpers', () => {
  it('phone, UPI link, months', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizePhone('12345')).toBeNull();
    expect(buildUpiUri({ upiId: '9327382503@ybl', payeeName: 'Bowl Sowl', amount: '257.50', note: 'Bowl Sowl BS-1' })).toBe(
      'upi://pay?pa=9327382503@ybl&pn=Bowl%20Sowl&am=257.50&cu=INR&tn=Bowl%20Sowl%20BS-1',
    );
    expect(monthKey(Date.UTC(2026, 10, 30, 19, 0))).toBe('2026-12'); // 1 Dec 00:30 IST
    expect(monthOfOrderId('BS-261201-K7Q2')).toBe('2026-12');
  });
});

describe('PIN & access', () => {
  it('everything except health/login needs the PIN', async () => {
    for (const [m, p] of [['GET', '/admin/menu'], ['POST', '/admin/orders'], ['GET', '/admin/orders'], ['GET', '/admin/customers'], ['GET', '/admin/customers/9876543210']] as const)
      expect((await call(m, p, m === 'POST' ? {} : undefined)).status).toBe(401);
    expect((await call('GET', '/menu')).status).toBe(404); // no public menu any more
    expect((await call('POST', '/orders', {})).status).toBe(404); // no public ordering
  });
  it('wrong PINs lock the login for 15 minutes', async () => {
    for (let i = 0; i < 8; i++) expect((await call('POST', '/admin/login', { pin: '000000' })).status).toBe(401);
    expect((await call('POST', '/admin/login', { pin: '482913' })).status).toBe(429);
    clock += 16 * 60000;
    expect((await call('POST', '/admin/login', { pin: '482913' })).status).toBe(200);
  });
  it('counter phone reads the published menu', async () => {
    const m = (await call('GET', '/admin/menu', undefined, T)).data as Menu;
    expect(m.items.map((i) => i.price)).toEqual(['79.00', '99.50', '129.00']);
  });
});

describe('UPI orders', () => {
  it('creates an unpaid order with a QR for the exact amount (price from menu, not browser)', async () => {
    const r = await call('POST', '/admin/orders', { items: [{ id: 'pb', qty: 2, price: '1' }, { id: 'oats', qty: 1 }], phone: '9876543210', method: 'upi', total: '1' }, T);
    expect(r.status).toBe(201);
    const o = r.data.order;
    expect(o).toMatchObject({ status: 'awaiting_payment', method: 'upi', total: '257.50', customer: { phone: '9876543210' } });
    expect(o.id).toMatch(/^BS-261201-[A-Z0-9]{4}$/);
    expect(o.upiUri).toBe(`upi://pay?pa=9327382503@ybl&pn=Bowl%20Sowl&am=257.50&cu=INR&tn=Bowl%20Sowl%20${o.id}`);
  });
  it('staff taps "Payment received" → paid, customer visit recorded; double tap is safe', async () => {
    const o = (await order({ name: 'Riya' })).data.order as Order;
    expect((await call('GET', '/admin/customers/9876543210', undefined, T)).status).toBe(404); // not counted until paid
    const p = await call('POST', `/admin/orders/${o.id}/paid`, {}, T);
    expect(p.data.order).toMatchObject({ status: 'paid', visitNo: 1 });
    expect((await call('POST', `/admin/orders/${o.id}/paid`, {}, T)).data.order.visitNo).toBe(1);
    const c = (await call('GET', '/admin/customers/9876543210', undefined, T)).data.customer;
    expect(c).toMatchObject({ phone: '9876543210', name: 'Riya', visits: 1, spent: '257.50' });
  });
  it('unpaid orders can be cancelled and never count as visits', async () => {
    const o = (await order({})).data.order as Order;
    expect((await call('POST', `/admin/orders/${o.id}/cancel`, {}, T)).data.order.status).toBe('cancelled');
    expect((await call('POST', `/admin/orders/${o.id}/paid`, {}, T)).status).toBe(409);
    expect((await call('GET', '/admin/customers', undefined, T)).data.customers).toEqual([]);
  });
});

describe('cash orders & customers', () => {
  it('cash orders are paid immediately and build the customer history', async () => {
    const a = (await order({ method: 'cash', name: 'Riya' })).data.order;
    expect(a).toMatchObject({ status: 'paid', method: 'cash', visitNo: 1 });
    expect(a.upiUri).toBeUndefined();
    clock += 3 * 86400000;
    const b = (await order({ method: 'cash', items: [{ id: 'pb', qty: 1 }], name: '' })).data.order;
    expect(b.visitNo).toBe(2);
    expect(b.customer.name).toBe('Riya'); // remembered from the first visit
    const c = (await call('GET', '/admin/customers/9876543210', undefined, T)).data.customer;
    expect(c).toMatchObject({ visits: 2, spent: '336.50', name: 'Riya', lastOrderId: b.id });
    expect(c.lastVisit - c.firstVisit).toBe(3 * 86400000);
  });
  it('walk-in without a number is allowed but not counted as a customer', async () => {
    const r = await call('POST', '/admin/orders', { items: [{ id: 'pb', qty: 1 }], method: 'cash' }, T);
    expect(r.data.order).toMatchObject({ status: 'paid', customer: {} });
    expect((await call('GET', '/admin/customers', undefined, T)).data.customers).toEqual([]);
  });
  it('validates orders', async () => {
    expect((await order({ phone: '123' })).status).toBe(400);
    expect((await order({ method: 'card' })).status).toBe(400);
    expect((await order({ items: [] })).status).toBe(400);
    expect((await order({ items: [{ id: 'pb', qty: 0 }] })).status).toBe(400);
    expect((await order({ items: [{ id: 'pb', qty: 1.5 }] })).status).toBe(400);
    expect((await order({ items: [{ id: 'off', qty: 1 }] })).data.code).toBe('MENU_CHANGED');
  });
});

describe('deleting orders (test / mistaken orders)', () => {
  it('needs the PIN and an existing order', async () => {
    const o = (await order({ method: 'cash' })).data.order as Order;
    expect((await call('DELETE', `/admin/orders/${o.id}`)).status).toBe(401);
    expect((await call('DELETE', '/admin/orders/BS-261201-ZZZZ', undefined, T)).status).toBe(404);
  });

  it('deleting the only paid order removes the customer completely', async () => {
    const o = (await order({ method: 'cash', name: 'Test' })).data.order as Order;
    expect((await call('DELETE', `/admin/orders/${o.id}`, undefined, T)).data).toEqual({ ok: true, id: o.id });
    expect((await call('GET', '/admin/orders', undefined, T)).data.orders).toEqual([]);
    expect((await call('GET', '/admin/customers', undefined, T)).data.customers).toEqual([]);
    expect(await kv.get(`deleted/${o.id}`)).toMatchObject({ id: o.id, deletedAt: clock }); // kept for safety
  });

  it('deleting a test order rebuilds visits, spend and visit numbers', async () => {
    const test = (await order({ method: 'cash', items: [{ id: 'pb', qty: 1 }], name: 'Riya' })).data.order as Order; // visit 1 (test)
    clock += 86400000;
    const real1 = (await order({ method: 'cash', items: [{ id: 'oats', qty: 1 }] })).data.order as Order; // visit 2
    clock += 86400000;
    const real2 = (await order({ method: 'cash', items: [{ id: 'pb', qty: 2 }] })).data.order as Order; // visit 3
    expect(real2.visitNo).toBe(3);
    await call('DELETE', `/admin/orders/${test.id}`, undefined, T);
    const c = (await call('GET', '/admin/customers/9876543210', undefined, T)).data.customer;
    expect(c).toMatchObject({ visits: 2, spent: '257.50', name: 'Riya', firstVisit: real1.paidAt, lastVisit: real2.paidAt, lastOrderId: real2.id });
    const list = (await call('GET', '/admin/orders', undefined, T)).data.orders as Order[];
    expect(list.map((o) => [o.id, o.visitNo])).toEqual([[real2.id, 2], [real1.id, 1]]);
  });

  it('deleting an unpaid or cancelled order does not touch customers', async () => {
    await order({ method: 'cash' });
    const u = (await order({})).data.order as Order;
    await call('DELETE', `/admin/orders/${u.id}`, undefined, T);
    expect((await call('GET', '/admin/customers/9876543210', undefined, T)).data.customer.visits).toBe(1);
  });
});

describe('order history by month', () => {
  it('lists this month by default and other months on request', async () => {
    await order({ method: 'cash' });
    clock = Date.UTC(2027, 0, 2, 6, 0);
    await order({ method: 'cash' });
    expect((await call('GET', '/admin/orders', undefined, T)).data.orders.length).toBe(1);
    expect((await call('GET', '/admin/orders?month=2026-12', undefined, T)).data.orders.length).toBe(1);
    expect((await call('GET', '/admin/orders?month=bad', undefined, T)).status).toBe(400);
    expect((await call('GET', '/admin/customers/9876543210', undefined, T)).data.customer.visits).toBe(2);
  });
});

describe('cash and change', () => {
  it('works out the change: ₹69 + ₹129 = ₹198, customer gives ₹500 → return ₹302', () => {
    expect(cashChange('198.00', '500')).toEqual({ change: '302.00', short: '0.00' });
    expect(cashChange('198.00', '198')).toEqual({ change: '0.00', short: '0.00' });
    expect(cashChange('198.00', '150')).toEqual({ change: '0.00', short: '48.00' });
    expect(cashChange('99.50', '100')).toEqual({ change: '0.50', short: '0.00' });
    expect(cashChange('198.00', 'abc')).toBeNull();
    expect(cashChange('198.00', '-5')).toBeNull();
    expect(cashSuggestions('198.00')).toEqual(['198', '200', '500', '1000', '2000']);
    expect(cashSuggestions('257.50')).toEqual(['257.50', '260', '300', '500', '1000', '2000']);
  });
  it('stores cash given and change on the order; refuses less than the total', async () => {
    // 2 × 79 + 99.5 = 257.50
    const r = await order({ method: 'cash', cashGiven: '500' });
    expect(r.status).toBe(201);
    expect(r.data.order).toMatchObject({ status: 'paid', total: '257.50', cashGiven: '500.00', change: '242.50' });
    const short = await order({ method: 'cash', cashGiven: '200' });
    expect(short.status).toBe(400);
    expect(short.data.error).toMatch(/57.50 less/);
    expect((await order({ method: 'cash' })).data.order.cashGiven).toBeUndefined(); // still optional
  });
});

describe('WhatsApp receipt', () => {
  it('shows item names, amounts and total – never the description / ingredients', async () => {
    const menu = { ...MENU, items: [{ id: 'co', name: 'Classic Oats', category: 'Bowls', variant: 'Overnight Soaked Oats, Chia Seeds, Peanut Butter, mixed Seed', price: '99', available: true }, { id: 'og', name: 'OG Protein Oats', category: 'Bowls', variant: 'Overnight Soaked Oats, Protein Rich Musli', price: '129', available: true }] };
    await call('PUT', '/admin/menu', menu, T);
    const r = await call('POST', '/admin/orders', { items: [{ id: 'co', qty: 1 }, { id: 'og', qty: 2 }], phone: '9876543210', name: 'Saswati', method: 'cash', cashGiven: '500' }, T);
    const o = r.data.order;
    expect(o.items[0]).toMatchObject({ name: 'Classic Oats', variant: 'Overnight Soaked Oats, Chia Seeds, Peanut Butter, mixed Seed' });
    const text = receiptText(o);
    expect(text).toBe([
      'Thank you for visiting Bowl Sowl, Saswati! 🥣',
      `Order #${o.token} (${o.id})`,
      '',
      '1 × Classic Oats – ₹99.00',
      '2 × OG Protein Oats – ₹258.00',
      '',
      'Total (3 items): ₹357.00 (Cash)',
      'Cash given ₹500.00 · Change ₹143.00',
      'Healthy Khao ❤️ Mood Banao 😋',
    ].join('\n'));
    expect(text).not.toMatch(/Chia|Musli/);
    // orders saved before this fix ("Name (description)") use the menu name
    const legacy = { ...o, items: [{ ...o.items[0], name: 'Classic Oats (Overnight Soaked Oats, Chia Seeds)', variant: undefined }] };
    expect(receiptText(legacy, new Map([['co', 'Classic Oats']]))).toContain('1 × Classic Oats – ₹99.00');
  });
});

describe('order queue, notes and order numbers', () => {
  const queue = async () => (await call('GET', '/admin/queue', undefined, T)).data;
  const prep = (id: string, step: string) => call('POST', `/admin/orders/${id}/prep`, { prep: step }, T);

  it('every new order gets the next number for the day and joins the queue, oldest first', async () => {
    const a = (await order({ method: 'cash', note: '  No sugar  ' })).data.order;
    clock += 60000;
    const b = (await order({ phone: '', name: 'Walk-in' })).data.order;
    expect([a.token, b.token]).toEqual([1, 2]);
    expect(a.note).toBe('No sugar');
    expect(a.prep).toBe('new');
    const q = await queue();
    expect(q.open.map((o: Order) => o.token)).toEqual([1, 2]);
    expect(q.open[1].upiUri).toMatch(/^upi:\/\/pay/); // unpaid UPI still shows its QR
    // numbers restart the next day (IST)
    clock = Date.UTC(2026, 11, 1, 19, 0); // 2 Dec 00:30 IST
    expect((await order({})).data.order.token).toBe(1);
  });

  it('new → making → ready → done; done moves to "completed today" and can be undone', async () => {
    const o = (await order({ method: 'cash' })).data.order;
    expect((await prep(o.id, 'making')).data.order.prep).toBe('making');
    expect((await prep(o.id, 'ready')).data.order.prep).toBe('ready');
    await prep(o.id, 'done');
    let q = await queue();
    expect(q.open).toHaveLength(0);
    expect(q.done.map((x: Order) => x.id)).toEqual([o.id]);
    await prep(o.id, 'ready'); // undo
    q = await queue();
    expect(q.open.map((x: Order) => x.id)).toEqual([o.id]);
    expect(q.done).toHaveLength(0);
    expect((await prep(o.id, 'eaten')).status).toBe(400);
    expect((await call('POST', `/admin/orders/${o.id}/prep`, { prep: 'done' })).status).toBe(401); // PIN needed
  });

  it('cancelled and deleted orders leave the queue; payment stays separate from the kitchen', async () => {
    const a = (await order({})).data.order;
    const b = (await order({ method: 'cash' })).data.order;
    await call('POST', `/admin/orders/${a.id}/cancel`, {}, T);
    expect((await prep(a.id, 'making')).status).toBe(409);
    await call('DELETE', `/admin/orders/${b.id}`, undefined, T);
    expect((await queue()).open).toHaveLength(0);
    const c = (await order({})).data.order;
    await prep(c.id, 'done');
    expect((await call('POST', `/admin/orders/${c.id}/paid`, {}, T)).data.order.status).toBe('paid'); // still payable after hand-over
  });

  it('the customer\'s latest note is remembered for next time', async () => {
    await order({ method: 'cash', note: 'Less sweet' });
    expect((await call('GET', '/admin/customers/9876543210', undefined, T)).data.customer.lastNote).toBe('Less sweet');
  });

  it('self-orders (customer mode) are never paid automatically – staff collect cash or check UPI', async () => {
    const cash = (await order({ method: 'cash', source: 'kiosk', cashGiven: '1000' })).data.order;
    expect(cash.status).toBe('awaiting_payment');
    expect(cash.source).toBe('kiosk');
    expect(cash.cashGiven).toBeUndefined();
    expect(cash.upiUri).toBeUndefined();
    const upi = (await order({ source: 'kiosk' })).data.order;
    expect(upi.status).toBe('awaiting_payment');
    expect(upi.upiUri).toContain('am=257.50');
    expect((await call('GET', '/admin/customers/9876543210', undefined, T)).status).toBe(404); // no visit until paid
    expect((await call('POST', `/admin/orders/${cash.id}/paid`, {}, T)).data.order.visitNo).toBe(1);
  });

  it('receipt shows the short order number', async () => {
    const o = (await order({ method: 'cash' })).data.order;
    expect(receiptText(o)).toContain(`Order #1 (${o.id})`);
  });
});

describe('pay later (at pickup)', () => {
  it('is unpaid with a QR ready; paying records how the money actually came', async () => {
    const o = (await order({ method: 'later', source: 'kiosk' })).data.order;
    expect(o.status).toBe('awaiting_payment');
    expect(o.method).toBe('later');
    expect(o.upiUri).toContain('am=257.50'); // QR ready in case they pay by UPI at pickup
    expect(receiptText(o)).toContain('(Payment pending)');
    const no = await call('POST', `/admin/orders/${o.id}/paid`, {}, T);
    expect(no.status).toBe(400);
    expect(no.data.code).toBe('HOW_PAID');
    expect((await call('POST', `/admin/orders/${o.id}/paid`, { method: 'card' }, T)).status).toBe(400);
    const paid = (await call('POST', `/admin/orders/${o.id}/paid`, { method: 'cash' }, T)).data.order;
    expect(paid.status).toBe('paid');
    expect(paid.method).toBe('cash');
    expect(paid.visitNo).toBe(1);
    expect(receiptText(paid)).toContain('(Cash)');
  });

  it('counts in the right cash / UPI total once paid, never before', async () => {
    const days = async () => (await call('GET', '/admin/finance/days?from=2026-12-01&to=2026-12-01', undefined, T)).data.days;
    const o = (await order({ method: 'later' })).data.order;
    expect(await days()).toEqual([]);
    await call('POST', `/admin/orders/${o.id}/paid`, { method: 'upi' }, T);
    const [d] = await days();
    expect(d.upi).toEqual({ orders: 1, amount: '257.50' });
    expect(d.cash).toEqual({ orders: 0, amount: '0.00' });
  });

  it('a "cash" self-order paid by QR instead is recorded as UPI', async () => {
    const o = (await order({ method: 'cash', source: 'kiosk' })).data.order;
    expect((await call('POST', `/admin/orders/${o.id}/paid`, { method: 'upi' }, T)).data.order.method).toBe('upi');
  });

  it('instagram link: from @name, name or profile link; anything else is ignored', async () => {
    const { instagramUrl } = await import('../src/shared/ordering');
    expect(instagramUrl('@bowl.sowl')).toBe('https://instagram.com/bowl.sowl');
    expect(instagramUrl('bowlsowl')).toBe('https://instagram.com/bowlsowl');
    expect(instagramUrl('https://www.instagram.com/bowlsowl/?igsh=abc123')).toBe('https://instagram.com/bowlsowl');
    expect(instagramUrl('instagram.com/bowlsowl')).toBe('https://instagram.com/bowlsowl');
    expect(instagramUrl('https://www.instagram.com/bowlsowl.in?knvt=YW5oNnJmdnd4ZHUx&utm_source=qr')).toBe('https://instagram.com/bowlsowl.in');
    expect(instagramUrl('https://evil.example/bowlsowl')).toBeNull();
    expect(instagramUrl('https://instagram.com/p/xyz')).toBeNull();
    expect(instagramUrl('javascript:alert(1)')).toBeNull();
    await call('PUT', '/admin/menu', { ...MENU, instagram: 'https://evil.example/x' }, T);
    expect((await call('GET', '/admin/menu', undefined, T)).data.instagram).toBeUndefined();
    await call('PUT', '/admin/menu', { ...MENU, instagram: '@bowlsowl' }, T);
    expect((await call('GET', '/admin/menu', undefined, T)).data.instagram).toBe('https://instagram.com/bowlsowl');
  });
});

describe('scan to order (customer phone)', () => {
  const shop = async () => (await call('GET', '/admin/shop', undefined, T)).data;
  const open = async () => { const c = await shop(); await call('PUT', '/admin/shop', { accepting: true }, T); return c.code as string; };
  const qr = (code: string, o: Record<string, unknown> = {}, ip = '1.2.3.4') => handle(
    new Request(`https://bowlsowl.test/api/shop/${code}/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-nf-client-connection-ip': ip }, body: JSON.stringify({ items: [{ id: 'pb', qty: 1 }], phone: '9876543210', method: 'upi', ...o }) }),
    kv, env,
  ).then(async (r) => ({ status: r.status, data: (await r.json()) as any }));

  it('starts switched off with a secret code; the owner settings need the PIN', async () => {
    expect((await call('GET', '/admin/shop')).status).toBe(401);
    const c = await shop();
    expect(c.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(c.accepting).toBe(false);
    expect((await shop()).code).toBe(c.code); // stays the same
    const m = await call('GET', `/shop/${c.code}/menu`);
    expect(m.data.open).toBe(false);
    expect(m.data.items).toEqual([]);
    expect((await qr(c.code)).data.code).toBe('CLOSED');
    expect((await call('GET', '/shop/ABCDEFGH/menu')).data.code).toBe('BAD_CODE');
  });

  it('public menu: available items only, nothing internal', async () => {
    await call('PUT', '/admin/menu', { ...MENU, items: MENU.items.map((i) => ({ ...i, variant: 'secret recipe' })), instagram: '@bowlsowl.in' }, T);
    const m = (await call('GET', `/shop/${await open()}/menu`)).data;
    expect(m.open).toBe(true);
    expect(m.items.map((i: any) => i.id)).toEqual(['pb', 'oats']);
    expect(JSON.stringify(m)).not.toContain('secret recipe');
    expect(JSON.stringify(m)).not.toContain('upiId');
    expect(m.instagram).toBe('https://instagram.com/bowlsowl.in');
  });

  it('order needs a mobile number; is never paid by the customer; status page needs the key', async () => {
    const code = await open();
    expect((await qr(code, { phone: '' })).data.code).toBe('PHONE');
    const r = await qr(code, { name: 'Riya', note: 'Parcel' });
    expect(r.status).toBe(201);
    const { order: o, key } = r.data;
    expect(o.token).toBe(1);
    expect(o.status).toBe('awaiting_payment');
    expect(o.upiUri).toContain('am=79.00');
    expect(JSON.stringify(r.data)).not.toContain('9876543210'); // the phone number is not sent back
    expect((await call('GET', `/shop/orders/${o.id}`)).status).toBe(404);
    expect((await call('GET', `/shop/orders/${o.id}?k=wrong`)).status).toBe(404);
    expect((await call('GET', `/shop/orders/${o.id}?k=${key}`)).data.order.prep).toBe('new');
    // staff see it in the queue as a QR order
    const q = (await call('GET', '/admin/queue', undefined, T)).data.open[0];
    expect(q.source).toBe('qr');
    expect(q.customer.phone).toBe('9876543210');
    // "I have paid" is only a note for staff
    const s = (await call('POST', `/shop/orders/${o.id}/says-paid?k=${key}`)).data.order;
    expect(s.status).toBe('awaiting_payment');
    expect(s.saysPaidAt).toBe(clock);
    const { paymentLabel } = await import('../src/shared/ordering');
    expect(paymentLabel((await call('GET', '/admin/queue', undefined, T)).data.open[0])).toBe('Customer says paid – check UPI');
    // progress shows on the customer's page
    await call('POST', `/admin/orders/${o.id}/prep`, { prep: 'ready' }, T);
    expect((await call('GET', `/shop/orders/${o.id}?k=${key}`)).data.order.prep).toBe('ready');
    await call('POST', `/admin/orders/${o.id}/paid`, {}, T);
    expect((await call('GET', `/shop/orders/${o.id}?k=${key}`)).data.order.status).toBe('paid');
  });

  it('a returning customer\'s saved name is never shown to whoever types the number', async () => {
    await order({ method: 'cash', name: 'Riya Sharma' });
    const r = await qr(await open());
    expect(r.data.order.name).toBeUndefined();
    expect(JSON.stringify(r.data)).not.toContain('Riya');
  });

  it('"pay at the counter instead" turns a UPI order into pay later', async () => {
    const { order: o, key } = (await qr(await open())).data;
    const r = (await call('POST', `/shop/orders/${o.id}/pay-at-counter?k=${key}`)).data.order;
    expect(r.method).toBe('later');
    expect(r.upiUri).toBeTruthy(); // the QR is still there for paying at pickup
  });

  it('limits: 2 unfinished orders per mobile, 6 per connection in 30 min', async () => {
    const code = await open();
    expect((await qr(code)).status).toBe(201);
    expect((await qr(code)).status).toBe(201);
    const third = await qr(code);
    expect(third.status).toBe(429);
    expect(third.data.code).toBe('TOO_MANY');
    for (let i = 0; i < 4; i++) expect((await qr(code, { phone: `98000000${10 + i}` })).status).toBe(201);
    expect((await qr(code, { phone: '9800000099' })).status).toBe(429); // 7th from the same connection
    expect((await qr(code, { phone: '9800000099' }, '5.6.7.8')).status).toBe(201); // another phone is fine
    clock += 31 * 60000;
    expect((await qr(code, { phone: '9800000098' })).status).toBe(201);
  });

  it('a new code stops the old QR; the switch closes ordering', async () => {
    const code = await open();
    const next = (await call('POST', '/admin/shop/new-code', undefined, T)).data;
    expect(next.code).not.toBe(code);
    expect(next.accepting).toBe(true);
    expect((await qr(code)).data.code).toBe('BAD_CODE');
    expect((await qr(next.code)).status).toBe(201);
    await call('PUT', '/admin/shop', { accepting: false }, T);
    expect((await qr(next.code)).data.code).toBe('CLOSED');
  });
});

describe('discounts', () => {
  it('discountTotal: exact decimals, must be less than the bill', async () => {
    const { discountTotal } = await import('../src/shared/ordering');
    expect(discountTotal('257.50', '12')).toEqual({ discount: '12.00', total: '245.50' });
    expect(discountTotal('0.30', '0.10')).toEqual({ discount: '0.10', total: '0.20' }); // no 0.19999…
    expect(discountTotal('257.50', '')).toEqual({ discount: '0.00', total: '257.50' });
    expect(discountTotal('257.50', '0')).toEqual({ discount: '0.00', total: '257.50' });
    expect('error' in discountTotal('257.50', '257.50')).toBe(true);
    expect('error' in discountTotal('257.50', '-5')).toBe(true);
    expect('error' in discountTotal('257.50', '1.234')).toBe(true);
  });

  it('counter order with a discount: QR, cash change, totals and receipt use the final amount', async () => {
    const o = (await order({ discount: '12', discountNote: 'Late 12 min' })).data.order;
    expect(o.subtotal).toBe('257.50');
    expect(o.discount).toBe('12.00');
    expect(o.total).toBe('245.50');
    expect(o.upiUri).toContain('am=245.50');
    expect(receiptText(o)).toContain('Subtotal: ₹257.50');
    expect(receiptText(o)).toContain('Discount (Late 12 min): −₹12.00');
    expect(receiptText(o)).toContain('₹245.50 (UPI)');
    const c = (await order({ method: 'cash', discount: '7.50', cashGiven: '300' })).data.order;
    expect(c.total).toBe('250.00');
    expect(c.change).toBe('50.00');
    expect((await order({ discount: '300' })).data.code).toBe('DISCOUNT');
    // revenue counts what was received
    await call('POST', `/admin/orders/${o.id}/paid`, {}, T);
    const [d] = (await call('GET', '/admin/finance/days?from=2026-12-01&to=2026-12-01', undefined, T)).data.days;
    expect(d.upi.amount).toBe('245.50');
    expect(d.cash.amount).toBe('250.00');
    expect((await call('GET', '/admin/customers/9876543210', undefined, T)).data.customer.spent).toBe('495.50');
  });

  it('discount at hand-over on an unpaid order; change or remove it; not after payment', async () => {
    const o = (await order({ method: 'later' })).data.order;
    let r = (await call('POST', `/admin/orders/${o.id}/discount`, { discount: '15', note: 'Late 15 min' }, T)).data.order;
    expect([r.subtotal, r.discount, r.total, r.discountNote]).toEqual(['257.50', '15.00', '242.50', 'Late 15 min']);
    expect(r.upiUri).toContain('am=242.50');
    r = (await call('POST', `/admin/orders/${o.id}/discount`, { discount: '20' }, T)).data.order; // changed, still from the original bill
    expect([r.subtotal, r.total]).toEqual(['257.50', '237.50']);
    r = (await call('POST', `/admin/orders/${o.id}/discount`, { discount: '0' }, T)).data.order;
    expect(r.total).toBe('257.50');
    expect(r.discount).toBeUndefined();
    await call('POST', `/admin/orders/${o.id}/paid`, { method: 'cash' }, T);
    expect((await call('POST', `/admin/orders/${o.id}/discount`, { discount: '5' }, T)).status).toBe(409);
  });

  it('customers cannot give themselves a discount (kiosk / QR); the status page shows a staff discount', async () => {
    expect((await order({ source: 'kiosk', discount: '50' })).data.order.total).toBe('257.50');
    const code = (await call('GET', '/admin/shop', undefined, T)).data.code;
    await call('PUT', '/admin/shop', { accepting: true }, T);
    const q = (await call('POST', `/shop/${code}/orders`, { items: [{ id: 'pb', qty: 1 }], phone: '9876543210', method: 'later', discount: '50' })).data;
    expect(q.order.total).toBe('79.00');
    await call('POST', `/admin/orders/${q.order.id}/discount`, { discount: '4', note: 'Late 4 min' }, T);
    const s = (await call('GET', `/shop/orders/${q.order.id}?k=${q.key}`)).data.order;
    expect([s.subtotal, s.discount, s.total, s.discountNote]).toEqual(['79.00', '4.00', '75.00', 'Late 4 min']);
  });
});

describe('order timer', () => {
  it('fmtDuration and time taken from arrival to hand-over (undo clears it)', async () => {
    const { fmtDuration, timeTaken } = await import('../src/shared/ordering');
    expect(fmtDuration(0)).toBe('0:00');
    expect(fmtDuration(247_000)).toBe('4:07');
    expect(fmtDuration(3_725_000)).toBe('1:02:05');
    const o = (await order({ method: 'cash' })).data.order;
    clock += 5 * 60000;
    await call('POST', `/admin/orders/${o.id}/prep`, { prep: 'ready' }, T);
    clock += 7 * 60000 + 34000;
    const d = (await call('POST', `/admin/orders/${o.id}/prep`, { prep: 'done' }, T)).data.order;
    expect(d.doneAt).toBe(clock);
    expect(fmtDuration(timeTaken(d)!)).toBe('12:34');
    const u = (await call('POST', `/admin/orders/${o.id}/prep`, { prep: 'ready' }, T)).data.order;
    expect(u.doneAt).toBeUndefined();
    expect(timeTaken(u)).toBeNull();
  });
});
