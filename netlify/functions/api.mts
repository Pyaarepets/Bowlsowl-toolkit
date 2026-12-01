import { getStore } from '@netlify/blobs';
import { handle } from '../../server/api';
import type { KV } from '../../server/store';

/** Netlify Blobs-backed store (strong consistency so the owner sees new orders immediately). */
function blobsKV(): KV {
  const store = getStore({ name: 'bowlsowl', consistency: 'strong' });
  return {
    async get<T>(key: string) {
      return ((await store.get(key, { type: 'json' })) as T | null) ?? null;
    },
    async set<T>(key: string, value: T) {
      await store.setJSON(key, value);
    },
    async delete(key: string) {
      await store.delete(key);
    },
    async list(prefix: string) {
      const { blobs } = await store.list({ prefix });
      return blobs.map((b) => b.key);
    },
  };
}

export default async (req: Request) =>
  handle(req, blobsKV(), {
    ADMIN_PIN: process.env.ADMIN_PIN,
    ADMIN_SECRET: process.env.ADMIN_SECRET,
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: process.env.VAPID_SUBJECT,
  });

export const config = { path: '/api/*' };
