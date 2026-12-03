import { useEffect, useSyncExternalStore } from 'react';
import { ApiError, request } from './api';
import { exportBackup, importBackup, type Backup } from '../db/repo';
import { backupNow, deviceId, deviceName, listCloudBackups, type DeviceBackups } from './cloudBackup';
import { runSalesSync } from './useStock';
import type { AppData } from './useData';

/**
 * Keeps every phone / browser on the SAME costing data (ingredients, purchases, recipes, stock, settings).
 * Each phone still stores its data locally (works offline); one shared copy lives in the app's own
 * PIN-protected storage, with a version number:
 *  - this phone changed something and nobody else did → it saves the shared copy;
 *  - another phone saved newer data and this phone has no own changes → it loads it automatically;
 *  - both changed (or this phone has its own, never-shared data) → it ASKS. Nothing is overwritten silently,
 *    and whatever is replaced is first kept in that phone's cloud history (Settings → restore).
 */
export interface MainMeta { version: number; savedAt: number; deviceId: string; device?: string; ingredients: number; purchases: number; recipes: number; bytes: number; sig?: string }

type Saved = { version: number; full: string; user: string };
export type SyncState =
  | { state: 'idle' | 'syncing' | 'synced' | 'offline'; meta?: MainMeta; note?: string; error?: string }
  | { state: 'conflict'; meta: MainMeta; local: { ingredients: number; recipes: number }; neverShared: boolean }
  | { state: 'offer'; device: DeviceBackups; local: { ingredients: number; recipes: number } };

const KEY = 'bs-sync';
const read = (): Saved | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
const write = (s: Saved) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } };

let st: SyncState = { state: 'idle' };
const subs = new Set<() => void>();
const set = (s: SyncState) => { st = s; subs.forEach((f) => f()); };
export const useSyncState = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => st);

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${s.length}:${(h >>> 0).toString(36)}`;
}

/** full = all content; user = without automatic counter-sale deductions (those are re-created on any phone). */
export function signatures(b: Backup): { full: string; user: string } {
  const { exportedAt: _e, settings, stock, ...rest } = b;
  const cleanSettings = settings.map(({ salesSyncedAt: _s, ...x }) => x);
  const full = hash(JSON.stringify({ ...rest, settings: cleanSettings, stock: stock ?? [] }));
  const user = hash(JSON.stringify({ ...rest, settings: cleanSettings, stock: (stock ?? []).filter((m) => m.kind !== 'sale') }));
  return { full, user };
}
const counts = (b: Backup) => ({ ingredients: b.ingredients.length, recipes: b.recipes.length });
const isEmpty = (b: Backup) => !b.ingredients.length && !b.recipes.length;

let running: Promise<void> | null = null;
let again = false;

/** Checks the shared copy and saves / loads / asks as needed. Safe to call often. */
export function syncNow(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do { again = false; await step(0); } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function step(depth: number): Promise<void> {
  if (st.state !== 'conflict' && st.state !== 'offer') set({ ...st, state: 'syncing' } as SyncState);
  let meta: MainMeta | null;
  try {
    meta = (await request<{ meta: MainMeta | null }>('GET', '/admin/backup/costing/main/meta')).meta;
  } catch (e) {
    set({ state: 'offline', error: (e as Error).message });
    return;
  }
  const local = await exportBackup();
  const sigs = signatures(local);
  const saved = read();

  if (!meta) {
    // Nothing shared yet: the phone with the most data starts it. A phone with less data never goes first.
    const others = (await listCloudBackups().catch(() => [] as DeviceBackups[])).filter((d) => d.deviceId !== deviceId());
    const better = others.find((d) => d.latest.recipes > local.recipes.length || (d.latest.recipes === local.recipes.length && d.latest.ingredients > local.ingredients.length));
    if (better) return set({ state: 'offer', device: better, local: counts(local) });
    if (isEmpty(local)) return set({ state: 'idle' });
    return push(local, sigs, 0, false, depth);
  }

  if (saved && saved.version === meta.version) {
    if (saved.full === sigs.full || isEmpty(local)) return set({ state: 'synced', meta });
    return push(local, sigs, meta.version, false, depth);
  }

  // The shared copy is newer than what this phone last had (or this phone never joined).
  if (meta.sig && meta.sig === sigs.full) {
    write({ version: meta.version, ...sigs });
    return set({ state: 'synced', meta });
  }
  if (isEmpty(local) || (saved && saved.user === sigs.user)) return pull(saved !== null && !isEmpty(local));
  set({ state: 'conflict', meta, local: counts(local), neverShared: !saved });
}

async function push(local: Backup, sigs: { full: string; user: string }, baseVersion: number, force: boolean, depth: number) {
  try {
    const r = await request<{ meta: MainMeta }>('PUT', '/admin/backup/costing/main', { backup: local, deviceId: deviceId(), device: deviceName(), baseVersion, force, sig: sigs.full });
    write({ version: r.meta.version, ...sigs });
    set({ state: 'synced', meta: r.meta });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'STALE' && depth < 2) return step(depth + 1);
    set({ state: 'offline', error: (e as Error).message });
  }
}

async function pull(keepHistory: boolean) {
  if (keepHistory) await backupNow(true).catch(() => undefined); // this phone's copy stays in its cloud history
  const r = await request<{ meta: MainMeta; backup: Backup }>('GET', '/admin/backup/costing/main');
  await importBackup(r.backup);
  write({ version: r.meta.version, ...signatures(await exportBackup()) });
  set({ state: 'synced', meta: r.meta, note: `Updated with the latest data${r.meta.device ? ` from ${r.meta.device}` : ''}` });
  runSalesSync();
}

/* ---------- the two answers when phones disagree ---------- */

/** Use the shared data. This phone's own data is kept in its cloud history first. */
export async function chooseSharedData() {
  if (st.state !== 'conflict') return;
  const ok = await backupNow(true).then(() => true).catch(() => false);
  if (!ok) throw new Error('Could not save this phone’s data to the cloud first, so nothing was replaced. Check the internet and try again.');
  await pull(false);
}

/** Make this phone's data the shared data. The previous shared data stays in the other phone's cloud history. */
export async function keepThisPhonesData() {
  const local = await exportBackup();
  if (isEmpty(local)) throw new Error('This phone has no data to share');
  await push(local, signatures(local), 0, true, 0);
}

/** No shared data yet and another phone has more: load that phone's copy, then share it. */
export async function loadFromDevice(dev: string) {
  await backupNow(true).catch(() => undefined);
  const r = await request<{ backup: Backup }>('GET', `/admin/backup/costing/${dev}/latest`);
  await importBackup(r.backup);
  set({ state: 'idle' });
  await syncNow();
}

/** Keeps this phone in step: on open, a few seconds after every change, when the app comes back to the screen, and every minute. */
export function useCostingSync(data: AppData, enabled: boolean) {
  const changed = `${data.ingredients.length}|${data.purchases.length}|${data.recipes.length}|${data.stock.length}|${Math.max(0, ...data.ingredients.map((x) => x.updatedAt ?? 0), ...data.recipes.map((x) => x.updatedAt ?? 0), ...data.purchases.map((x) => x.updatedAt ?? x.createdAt ?? 0), ...data.stock.map((x) => x.voidedAt ?? x.createdAt))}|${JSON.stringify({ ...data.settings, salesSyncedAt: 0 })}`;
  const ready = enabled && !data.loading;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => void syncNow(), 3000);
    return () => clearTimeout(t);
  }, [changed, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready) return;
    const onShow = () => document.visibilityState === 'visible' && void syncNow();
    document.addEventListener('visibilitychange', onShow);
    const t = setInterval(() => document.visibilityState === 'visible' && void syncNow(), 60000);
    return () => { document.removeEventListener('visibilitychange', onShow); clearInterval(t); };
  }, [ready]);
}
