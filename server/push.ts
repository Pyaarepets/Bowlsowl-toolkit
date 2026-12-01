import { createHash } from 'node:crypto';
import webpush from 'web-push';
import type { KV } from './store';

/**
 * Web Push to the owner's phones. VAPID keys are created on first use and kept in the
 * site's private store (or taken from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY env vars).
 */

export interface PushSubscriptionJSON {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export interface StoredSub {
  sub: PushSubscriptionJSON;
  label: string;
  createdAt: number;
}

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

export type PushSender = (sub: PushSubscriptionJSON, payload: string, vapid: Vapid) => Promise<{ statusCode: number }>;

export interface PushEnv {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  sendPush?: PushSender; // injected in tests
  pushTimeoutMs?: number;
}

interface Vapid {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export async function getVapid(kv: KV, env: PushEnv): Promise<Vapid> {
  const subject = env.VAPID_SUBJECT || 'mailto:owner@bowlsowl.app';
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject };
  const stored = await kv.get<Vapid>('push/vapid');
  if (stored) return { ...stored, subject };
  const keys = webpush.generateVAPIDKeys();
  const v = { publicKey: keys.publicKey, privateKey: keys.privateKey, subject };
  await kv.set('push/vapid', v);
  return v;
}

const subKey = (endpoint: string) => 'push/subs/' + createHash('sha256').update(endpoint).digest('hex').slice(0, 32);

export function validSubscription(s: unknown): s is PushSubscriptionJSON {
  const x = s as PushSubscriptionJSON;
  return (
    !!x &&
    typeof x.endpoint === 'string' &&
    /^https:\/\/[^\s]{8,2000}$/.test(x.endpoint) &&
    !!x.keys &&
    typeof x.keys.p256dh === 'string' &&
    /^[A-Za-z0-9_-]{40,200}=*$/.test(x.keys.p256dh) &&
    typeof x.keys.auth === 'string' &&
    /^[A-Za-z0-9_-]{10,60}=*$/.test(x.keys.auth)
  );
}

export async function addSubscription(kv: KV, sub: PushSubscriptionJSON, label: string, now: number) {
  await kv.set<StoredSub>(subKey(sub.endpoint), { sub: { endpoint: sub.endpoint, keys: sub.keys }, label: label.slice(0, 60), createdAt: now });
  return (await kv.list('push/subs/')).length;
}

export async function removeSubscription(kv: KV, endpoint: string) {
  await kv.delete(subKey(endpoint));
}

export async function hasSubscription(kv: KV, endpoint: string) {
  return !!(await kv.get(subKey(endpoint)));
}

export async function countSubscriptions(kv: KV) {
  return (await kv.list('push/subs/')).length;
}

const defaultSender: PushSender = (sub, payload, vapid) =>
  webpush.sendNotification(sub, payload, {
    vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    TTL: 60 * 60, // keep trying for an hour if the phone is offline
    urgency: 'high',
  });

/** Send to every owner device. Subscriptions the push service reports as gone (404/410) are removed. */
export async function notifyOwner(kv: KV, env: PushEnv, payload: PushPayload): Promise<{ sent: number; failed: number; removed: number }> {
  const keys = await kv.list('push/subs/');
  if (!keys.length) return { sent: 0, failed: 0, removed: 0 };
  const vapid = await getVapid(kv, env);
  const send = env.sendPush ?? defaultSender;
  const body = JSON.stringify(payload);
  const timeout = env.pushTimeoutMs ?? 5000;
  let sent = 0, failed = 0, removed = 0;
  await Promise.all(
    keys.map(async (k) => {
      const s = await kv.get<StoredSub>(k);
      if (!s) return;
      try {
        const r = await Promise.race([
          send(s.sub, body, vapid),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeout)),
        ]);
        if (r.statusCode >= 200 && r.statusCode < 300) sent++;
        else failed++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) {
          await kv.delete(k);
          removed++;
        } else {
          failed++;
          console.error('push failed', code ?? (e as Error).message);
        }
      }
    }),
  );
  return { sent, failed, removed };
}
