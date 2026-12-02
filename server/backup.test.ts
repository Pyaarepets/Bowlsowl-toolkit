import { handle, type Env } from './api';
import { MemoryKV } from './store';

let kv: MemoryKV;
let clock = Date.UTC(2026, 11, 3, 6, 0);
const env: Env = { ADMIN_PIN: '482913', now: () => clock };
let T = '';
const call = async (method: string, path: string, body?: unknown, token: string | null = T) => {
  const res = await handle(new Request('https://x/api' + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), kv, env);
  return { status: res.status, data: (await res.json()) as any };
};
const backup = (n: number) => ({ app: 'bowlsoul-costing', version: 1, ingredients: Array.from({ length: n }, (_, i) => ({ id: 'i' + i, name: 'Item ' + i })), purchases: [], recipes: [], snapshots: [], settings: [] });

beforeEach(async () => {
  kv = new MemoryKV();
  clock = Date.UTC(2026, 11, 3, 6, 0);
  T = (await call('POST', '/admin/login', { pin: '482913' }, null)).data.token;
});

describe('automatic cloud backup', () => {
  it('needs the PIN', async () => {
    expect((await call('PUT', '/admin/backup/costing', { deviceId: 'phoneaaaa1', backup: backup(2) }, null)).status).toBe(401);
    expect((await call('GET', '/admin/backup/costing/list', undefined, null)).status).toBe(401);
  });
  it('saves latest + daily copies per phone and restores them', async () => {
    await call('PUT', '/admin/backup/costing', { deviceId: 'phoneaaaa1', device: 'iPhone', backup: backup(22) });
    clock += 86400000;
    await call('PUT', '/admin/backup/costing', { deviceId: 'phoneaaaa1', device: 'iPhone', backup: backup(23) });
    const list = (await call('GET', '/admin/backup/costing/list')).data.devices;
    expect(list[0]).toMatchObject({ deviceId: 'phoneaaaa1', latest: { ingredients: 23, device: 'iPhone' }, days: ['2026-12-04', '2026-12-03'] });
    expect((await call('GET', '/admin/backup/costing/phoneaaaa1/latest')).data.backup.ingredients.length).toBe(23);
    expect((await call('GET', '/admin/backup/costing/phoneaaaa1/2026-12-03')).data.backup.ingredients.length).toBe(22);
  });
  it('one phone never overwrites another phone\'s backup; empty apps are never saved', async () => {
    await call('PUT', '/admin/backup/costing', { deviceId: 'phoneaaaa1', backup: backup(22) });
    expect((await call('PUT', '/admin/backup/costing', { deviceId: 'phonebbbb2', backup: backup(0) })).status).toBe(400);
    await call('PUT', '/admin/backup/costing', { deviceId: 'phonebbbb2', backup: backup(1) });
    expect((await call('GET', '/admin/backup/costing/phoneaaaa1/latest')).data.backup.ingredients.length).toBe(22);
    expect((await call('GET', '/admin/backup/costing/list')).data.devices.length).toBe(2);
  });
  it('rejects invalid data', async () => {
    expect((await call('PUT', '/admin/backup/costing', { deviceId: 'x', backup: backup(2) })).status).toBe(400);
    expect((await call('PUT', '/admin/backup/costing', { deviceId: 'phoneaaaa1', backup: { app: 'other' } })).status).toBe(400);
  });
});
