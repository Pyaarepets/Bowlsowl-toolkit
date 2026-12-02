import { useEffect, useSyncExternalStore } from 'react';
import { request } from './api';
import { exportBackup, importBackup } from '../db/repo';
import type { AppData } from './useData';

/**
 * Automatic cloud copy of this phone's costing data (ingredients, purchases, recipes, history, settings)
 * in the app's own PIN-protected storage. iPhones keep Safari and the Home Screen app in separate storage,
 * and private tabs forget everything – this copy means a phone that opens empty can get its data back.
 */
export interface BackupMeta { savedAt: number; ingredients: number; purchases: number; recipes: number; bytes: number; device?: string }
export interface DeviceBackups { deviceId: string; latest: BackupMeta; days: string[] }

const DEV_KEY = 'bs-device-id';
const SAVED_KEY = 'bs-cloud-backup';
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export function deviceId(): string {
  let id = ls.get(DEV_KEY);
  if (!id || !/^[a-z0-9]{8,40}$/.test(id)) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');
    ls.set(DEV_KEY, id);
  }
  return id;
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  const standalone = matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone;
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Device';
  return `${kind} · ${standalone ? 'Home Screen app' : 'browser'}`;
}

type State = { state: 'idle' | 'saving' | 'saved' | 'error'; meta?: BackupMeta; error?: string };
let state: State = (() => { try { const m = JSON.parse(ls.get(SAVED_KEY) ?? 'null'); return m ? { state: 'saved', meta: m.meta } : { state: 'idle' }; } catch { return { state: 'idle' }; } })();
const subs = new Set<() => void>();
const setState = (s: State) => { state = s; subs.forEach((f) => f()); };
export const useCloudBackupState = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => state);

/** Uploads now. Never uploads an empty app, so an empty phone can't replace a good copy. */
export async function backupNow(force = false): Promise<BackupMeta | null> {
  const backup = await exportBackup();
  if (!backup.ingredients.length && !backup.recipes.length) return null;
  const { exportedAt: _ignored, ...content } = backup;
  const sig = String(JSON.stringify(content).length) + ':' + hash(JSON.stringify(content));
  let last: { sig?: string } = {};
  try { last = JSON.parse(ls.get(SAVED_KEY) ?? '{}'); } catch { /* ignore */ }
  if (!force && last.sig === sig) return state.meta ?? null;
  setState({ ...state, state: 'saving' });
  try {
    const r = await request<{ meta: BackupMeta }>('PUT', '/admin/backup/costing', { deviceId: deviceId(), device: deviceName(), backup });
    ls.set(SAVED_KEY, JSON.stringify({ sig, meta: r.meta }));
    setState({ state: 'saved', meta: r.meta });
    return r.meta;
  } catch (e) {
    setState({ ...state, state: 'error', error: (e as Error).message });
    throw e;
  }
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** Backs up a few seconds after every change, and when the app is opened. */
export function useAutoCloudBackup(data: AppData, enabled: boolean) {
  const sig = `${data.ingredients.length}|${data.purchases.length}|${data.recipes.length}|${Math.max(0, ...data.ingredients.map((x) => x.updatedAt ?? 0), ...data.recipes.map((x) => x.updatedAt ?? 0), ...data.purchases.map((x) => x.updatedAt ?? x.createdAt ?? 0), ...data.stock.map((x) => x.voidedAt ?? x.createdAt))}|${data.stock.length}|${JSON.stringify(data.settings)}`;
  useEffect(() => {
    if (!enabled || data.loading) return;
    const t = setTimeout(() => backupNow().catch(() => { /* retried on next change / open */ }), 4000);
    return () => clearTimeout(t);
  }, [sig, enabled, data.loading]); // eslint-disable-line react-hooks/exhaustive-deps
}

export const listCloudBackups = () => request<{ devices: DeviceBackups[] }>('GET', '/admin/backup/costing/list').then((r) => r.devices);

/** Restores a cloud copy. Current data (if any) is first saved to the cloud so nothing is lost. */
export async function restoreCloudBackup(dev: string, slot: 'latest' | string) {
  await backupNow(true).catch(() => { throw new Error('Could not save this phone’s current data first, so nothing was replaced. Check the internet and try again.'); });
  const r = await request<{ backup: unknown }>('GET', `/admin/backup/costing/${dev}/${slot}`);
  await importBackup(r.backup);
  await backupNow(true).catch(() => undefined);
}
