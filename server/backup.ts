import type { KV } from './store';

/**
 * Automatic cloud copy of a phone's costing data (ingredients, purchases, recipes, snapshots, settings)
 * in the existing PIN-protected store. Each phone has its own slot (latest + one copy per day), so one
 * phone can never overwrite another phone's backup, and older days can always be restored.
 */
const MAX_BYTES = 4_000_000;
const devKey = (dev: string, slot: string) => `backup/costing/dev/${dev}/${slot}`;

const MAIN = 'backup/costing/main';
export interface MainMeta { version: number; savedAt: number; deviceId: string; device?: string; ingredients: number; purchases: number; recipes: number; bytes: number; sig?: string }

export interface BackupMeta { savedAt: number; ingredients: number; purchases: number; recipes: number; bytes: number; device?: string }

const count = (b: Record<string, unknown>, k: string) => (Array.isArray(b[k]) ? (b[k] as unknown[]).length : 0);

export async function handleBackup(
  path: string, method: string, body: <T>() => Promise<T | null>, kv: KV, now: number,
  json: (s: number, b: unknown) => Response, fail: (s: number, e: string, x?: Record<string, unknown>) => Response,
): Promise<Response | null> {
  if (!path.startsWith('/admin/backup/')) return null;

  if (path === '/admin/backup/costing' && method === 'PUT') {
    const r = await body<{ backup?: Record<string, unknown>; deviceId?: string; device?: string }>();
    const b = r?.backup;
    const dev = String(r?.deviceId ?? '');
    if (!/^[a-z0-9]{8,40}$/.test(dev)) return fail(400, 'Invalid device');
    if (!b || b.app !== 'bowlsoul-costing' || !Array.isArray(b.ingredients) || !Array.isArray(b.recipes)) return fail(400, 'Invalid backup');
    const text = JSON.stringify(b);
    if (text.length > MAX_BYTES) return fail(413, 'Backup is too large');
    const meta: BackupMeta = { savedAt: now, ingredients: count(b, 'ingredients'), purchases: count(b, 'purchases'), recipes: count(b, 'recipes'), bytes: text.length, device: String(r?.device ?? '').slice(0, 40) || undefined };
    if (!meta.ingredients && !meta.recipes) return fail(400, 'An empty app is never saved as a backup');
    const day = new Date(now + 330 * 60000).toISOString().slice(0, 10);
    await kv.set(devKey(dev, 'latest'), { meta, backup: b });
    await kv.set(devKey(dev, `day-${day}`), { meta, backup: b });
    return json(200, { ok: true, meta });
  }

  /* ---- shared copy: every phone keeps in step with this one (version-checked) ---- */
  if (path === '/admin/backup/costing/main/meta' && method === 'GET') {
    const m = await kv.get<{ meta: MainMeta }>(MAIN);
    return json(200, { meta: m?.meta ?? null });
  }
  if (path === '/admin/backup/costing/main' && method === 'GET') {
    const m = await kv.get(MAIN);
    return m ? json(200, m) : fail(404, 'No shared data yet', { code: 'NONE' });
  }
  if (path === '/admin/backup/costing/main' && method === 'PUT') {
    const r = await body<{ backup?: Record<string, unknown>; deviceId?: string; device?: string; baseVersion?: number; force?: boolean; sig?: string }>();
    const b = r?.backup;
    const dev = String(r?.deviceId ?? '');
    if (!/^[a-z0-9]{8,40}$/.test(dev)) return fail(400, 'Invalid device');
    if (!b || b.app !== 'bowlsoul-costing' || !Array.isArray(b.ingredients) || !Array.isArray(b.recipes)) return fail(400, 'Invalid backup');
    const text = JSON.stringify(b);
    if (text.length > MAX_BYTES) return fail(413, 'Data is too large');
    if (!count(b, 'ingredients') && !count(b, 'recipes')) return fail(400, 'An empty app is never saved as the shared data');
    const cur = await kv.get<{ meta: MainMeta }>(MAIN);
    const curVersion = cur?.meta.version ?? 0;
    // Someone else saved since this phone last loaded the shared data → never overwrite silently.
    if (!r?.force && Number(r?.baseVersion ?? 0) !== curVersion) return fail(409, 'Another phone saved newer data', { code: 'STALE', meta: cur?.meta ?? null });
    const device = String(r?.device ?? '').slice(0, 40) || undefined;
    const meta: MainMeta = { version: curVersion + 1, savedAt: now, deviceId: dev, device, ingredients: count(b, 'ingredients'), purchases: count(b, 'purchases'), recipes: count(b, 'recipes'), bytes: text.length, sig: String(r?.sig ?? '').slice(0, 80) };
    await kv.set(MAIN, { meta, backup: b });
    // keep this phone's history copy too (latest + one per day)
    const day = new Date(now + 330 * 60000).toISOString().slice(0, 10);
    const hist = { meta: { savedAt: now, ingredients: meta.ingredients, purchases: meta.purchases, recipes: meta.recipes, bytes: meta.bytes, device }, backup: b };
    await kv.set(devKey(dev, 'latest'), hist);
    await kv.set(devKey(dev, `day-${day}`), hist);
    return json(200, { ok: true, meta });
  }

  if (path === '/admin/backup/costing/list' && method === 'GET') {
    const keys = await kv.list('backup/costing/dev/');
    const byDev = new Map<string, { deviceId: string; latest?: BackupMeta; days: string[] }>();
    for (const k of keys) {
      const [, , , dev, slot] = k.split('/');
      const e = byDev.get(dev) ?? { deviceId: dev, days: [] };
      if (slot === 'latest') e.latest = (await kv.get<{ meta: BackupMeta }>(k))?.meta;
      else if (slot?.startsWith('day-')) e.days.push(slot.slice(4));
      byDev.set(dev, e);
    }
    const devices = [...byDev.values()].filter((d) => d.latest).map((d) => ({ ...d, days: d.days.sort().reverse().slice(0, 30) })).sort((a, b) => b.latest!.savedAt - a.latest!.savedAt);
    return json(200, { devices });
  }

  const g = path.match(/^\/admin\/backup\/costing\/([a-z0-9]{8,40})\/(latest|\d{4}-\d{2}-\d{2})$/);
  if (g && method === 'GET') {
    const x = await kv.get(devKey(g[1], g[2] === 'latest' ? 'latest' : `day-${g[2]}`));
    return x ? json(200, x) : fail(404, 'Backup not found');
  }
  return fail(404, 'Not found');
}
