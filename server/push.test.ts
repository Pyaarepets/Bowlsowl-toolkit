import { createECDH, randomBytes } from 'node:crypto';
import webpush from 'web-push';
// http_ece is web-push's own encryption dependency; used here to decrypt like a phone would.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import ece from 'http_ece';
import { handle, type Env } from './api';
import { MemoryKV } from './store';
import type { PushSubscriptionJSON } from './push';
import type { Menu } from '../src/shared/ordering';

let kv: MemoryKV;
let sent: { sub: PushSubscriptionJSON; payload: any }[];
let failWith: number | null;
const env: Env = {
  ADMIN_PIN: '482913',
  sendPush: async (sub, payload) => {
    if (failWith) throw Object.assign(new Error('push service error'), { statusCode: failWith });
    sent.push({ sub, payload: JSON.parse(payload) });
    return { statusCode: 201 };
  },
};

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

function fakeSubscription(): PushSubscriptionJSON & { privateKey: Buffer } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomBytes(16).toString('hex'),
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
    privateKey: ecdh.getPrivateKey(),
  } as never;
}

const MENU: Menu = {
  updatedAt: 0,
  business: { name: 'Bowl Sowl', upiId: '9327382503@ybl' },
  items: [{ id: 'pb', name: 'Peanut Butter Sandwich', category: 'Sandwich', price: '79', available: true }],
};

async function owner() {
  const t = (await call('POST', '/admin/login', { pin: '482913' })).data.token as string;
  await call('PUT', '/admin/menu', MENU, t);
  return t;
}

beforeEach(() => {
  kv = new MemoryKV();
  sent = [];
  failWith = null;
});

describe('push notifications to the owner', () => {
  it('creates VAPID keys once and reuses them', async () => {
    const a = (await call('GET', '/push/key')).data.publicKey;
    const b = (await call('GET', '/push/key')).data.publicKey;
    expect(a).toMatch(/^[A-Za-z0-9_-]{80,90}$/);
    expect(b).toBe(a);
  });

  it('only the owner can subscribe, and subscriptions are validated', async () => {
    const sub = fakeSubscription();
    expect((await call('POST', '/admin/push/subscribe', { subscription: sub })).status).toBe(401);
    const t = await owner();
    expect((await call('POST', '/admin/push/subscribe', { subscription: { endpoint: 'http://evil', keys: {} } }, t)).status).toBe(400);
    const r = await call('POST', '/admin/push/subscribe', { subscription: sub, label: 'Redmi Note' }, t);
    expect(r.data.devices).toBe(1);
    // same phone again = still one device
    expect((await call('POST', '/admin/push/subscribe', { subscription: sub }, t)).data.devices).toBe(1);
    expect((await call('GET', `/admin/push/status?endpoint=${encodeURIComponent(sub.endpoint)}`, undefined, t)).data).toEqual({ subscribed: true, devices: 1 });
  });

  it('notifies when an order is paid (cash at once, UPI after "Payment received")', async () => {
    const t = await owner();
    await call('POST', '/admin/push/subscribe', { subscription: fakeSubscription() }, t);
    await call('POST', '/admin/push/subscribe', { subscription: fakeSubscription() }, t); // two phones
    await call('POST', '/admin/orders', { items: [{ id: 'pb', qty: 2 }], phone: '9876543210', name: 'Riya', method: 'cash' }, t);
    expect(sent.length).toBe(2);
    expect(sent[0].payload).toMatchObject({ title: '🥣 ₹158 cash – Riya', url: '#/sales' });
    expect(sent[0].payload.body).toBe('2× Peanut Butter Sandwich · new customer');
    sent = [];
    const o = (await call('POST', '/admin/orders', { items: [{ id: 'pb', qty: 1 }], phone: '9876543210', method: 'upi' }, t)).data.order;
    expect(sent.length).toBe(0); // not paid yet
    await call('POST', `/admin/orders/${o.id}/paid`, {}, t);
    expect(sent[0].payload.title).toBe('🥣 ₹79 UPI – Riya');
    expect(sent[0].payload.body).toContain('visit #2');
  });

  it('an order still succeeds if the push service is down', async () => {
    const t = await owner();
    await call('POST', '/admin/push/subscribe', { subscription: fakeSubscription() }, t);
    failWith = 500;
    expect((await call('POST', '/admin/orders', { items: [{ id: 'pb', qty: 1 }], phone: '9876543210', method: 'cash' }, t)).status).toBe(201);
    expect((await call('GET', '/admin/push/status', undefined, t)).data.devices).toBe(1); // kept – temporary error
  });

  it('removes phones that uninstalled / revoked notifications (410)', async () => {
    const t = await owner();
    await call('POST', '/admin/push/subscribe', { subscription: fakeSubscription() }, t);
    failWith = 410;
    const r = await call('POST', '/admin/push/test', undefined, t);
    expect(r.data).toEqual({ sent: 0, failed: 0, removed: 1 });
    expect((await call('GET', '/admin/push/status', undefined, t)).data.devices).toBe(0);
  });

  it('test endpoint and unsubscribe', async () => {
    const t = await owner();
    const sub = fakeSubscription();
    await call('POST', '/admin/push/subscribe', { subscription: sub }, t);
    expect((await call('POST', '/admin/push/test', undefined, t)).data.sent).toBe(1);
    await call('POST', '/admin/push/unsubscribe', { endpoint: sub.endpoint }, t);
    expect((await call('POST', '/admin/push/test', undefined, t)).data.sent).toBe(0);
  });
});

describe('real Web Push encryption (what the phone receives)', () => {
  it('payload encrypted by web-push decrypts with the phone key; VAPID header is signed', async () => {
    const keys = webpush.generateVAPIDKeys();
    const sub = fakeSubscription();
    const payload = JSON.stringify({ title: '🥣 New order ₹158 – Riya', body: '2× Peanut Butter Sandwich', tag: 'BS-1', url: '#/orders' });
    const req = webpush.generateRequestDetails(sub, payload, {
      vapidDetails: { subject: 'mailto:owner@bowlsowl.app', publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 3600,
      urgency: 'high',
    });
    expect(req.endpoint).toBe(sub.endpoint);
    expect(req.headers['Content-Encoding']).toBe('aes128gcm');
    expect(String(req.headers.Authorization)).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    expect(req.headers.Urgency).toBe('high');

    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(sub.privateKey);
    const plain = ece.decrypt(req.body as Buffer, { version: 'aes128gcm', privateKey: ecdh, authSecret: sub.keys.auth });
    expect(JSON.parse(plain.toString('utf8'))).toEqual(JSON.parse(payload));
  });
});
