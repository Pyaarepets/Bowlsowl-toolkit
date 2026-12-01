import { useEffect, useState, useSyncExternalStore } from 'react';
import { ApiError, api, ownerToken } from './api';
import { buildMenu } from './menu';
import type { AppData } from './useData';

function createStore<T>(initial: T) {
  let state = initial;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set: (patch: Partial<T>) => {
      state = { ...state, ...patch };
      subs.forEach((s) => s());
    },
    subscribe: (fn: () => void) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

/* ---------------- PIN lock ---------------- */

export type ServerState = 'checking' | 'ready' | 'not-configured' | 'no-api' | 'offline';

export function useOwnerAccess() {
  const [token, setToken] = useState(ownerToken.get());
  const [server, setServer] = useState<ServerState>('checking');
  useEffect(() => {
    const on = () => setToken(ownerToken.get());
    window.addEventListener('bs-owner-change', on);
    let done = false;
    const timer = setTimeout(() => !done && setServer('offline'), 5000);
    api
      .health()
      .then((h) => setServer(h.ownerConfigured ? 'ready' : 'not-configured'))
      .catch((e) => setServer(e instanceof ApiError && e.code === 'NO_API' ? 'no-api' : 'offline'))
      .finally(() => { done = true; clearTimeout(timer); });
    return () => window.removeEventListener('bs-owner-change', on);
  }, []);
  // The app is locked only once the server is set up and this phone has not entered the PIN.
  const locked = !token && (server === 'ready' || server === 'checking');
  return { token, server, locked, loggedIn: !!token };
}

/* ---------------- menu publishing (owner phone only) ---------------- */

const PUBLISHED_KEY = 'bs-menu-published';
export const menuSync = createStore<{ state: 'idle' | 'pending' | 'saving' | 'synced' | 'error'; error?: string; items?: number }>({ state: 'idle' });

export function useMenuSyncState() {
  return useSyncExternalStore(menuSync.subscribe, menuSync.get);
}

/**
 * Publishes the counter menu when recipes/prices change. Only phones that HAVE recipes publish –
 * the counter phone (no recipes) must never overwrite the menu with an empty one.
 */
export function useAutoPublishMenu(data: AppData, enabled: boolean) {
  const { menu } = buildMenu(data);
  const body = JSON.stringify(menu);
  const isOwnerPhone = data.recipes.length > 0;
  useEffect(() => {
    if (!enabled || data.loading || !isOwnerPhone) return;
    let published: string | null = null;
    try { published = localStorage.getItem(PUBLISHED_KEY); } catch { /* ignore */ }
    if (published === body) {
      if (menuSync.get().state === 'idle') menuSync.set({ state: 'synced', items: menu.items.length });
      return;
    }
    menuSync.set({ state: 'pending' });
    const t = setTimeout(() => publishNow(menu), 1500);
    return () => clearTimeout(t);
  }, [body, enabled, data.loading, isOwnerPhone]); // eslint-disable-line react-hooks/exhaustive-deps
}

export async function publishNow(menu: ReturnType<typeof buildMenu>['menu']) {
  menuSync.set({ state: 'saving', error: undefined });
  try {
    const r = await api.publishMenu(menu);
    try { localStorage.setItem(PUBLISHED_KEY, JSON.stringify(menu)); } catch { /* ignore */ }
    menuSync.set({ state: 'synced', items: r.items });
  } catch (e) {
    menuSync.set({ state: 'error', error: (e as Error).message });
  }
}
