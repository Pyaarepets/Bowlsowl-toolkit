import { useEffect, useState, useSyncExternalStore } from 'react';
import { ApiError, api, ownerToken } from './api';
import { buildPublicMenu } from './menu';
import type { AppData } from './useData';
import type { Order } from '../shared/ordering';

/* ---------------- tiny external store helper ---------------- */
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

/* ---------------- owner access (PIN lock) ---------------- */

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
  // Locked only when the server is set up and this device has not logged in.
  const locked = !token && (server === 'ready' || server === 'checking');
  return { token, server, locked, loggedIn: !!token };
}

/* ---------------- automatic menu publishing ---------------- */

const PUBLISHED_KEY = 'bs-menu-published';
export const menuSync = createStore<{ state: 'idle' | 'pending' | 'saving' | 'synced' | 'error'; error?: string; at?: number; items?: number }>({ state: 'idle' });

export function useMenuSyncState() {
  return useSyncExternalStore(menuSync.subscribe, menuSync.get);
}

/** Publishes the menu whenever recipes/prices/settings change (owner logged in only). */
export function useAutoPublishMenu(data: AppData, enabled: boolean) {
  const { menu, problems } = buildPublicMenu(data);
  const body = JSON.stringify(menu);
  useEffect(() => {
    if (!enabled || data.loading) return;
    let published: string | null = null;
    try { published = localStorage.getItem(PUBLISHED_KEY); } catch { /* ignore */ }
    if (published === body) {
      if (menuSync.get().state === 'idle') menuSync.set({ state: 'synced', items: menu.items.length });
      return;
    }
    menuSync.set({ state: 'pending' });
    const t = setTimeout(() => publishNow(menu), 1500);
    return () => clearTimeout(t);
  }, [body, enabled, data.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  return { menu, problems };
}

export async function publishNow(menu: ReturnType<typeof buildPublicMenu>['menu']) {
  menuSync.set({ state: 'saving', error: undefined });
  try {
    const r = await api.publishMenu(menu);
    try { localStorage.setItem(PUBLISHED_KEY, JSON.stringify(menu)); } catch { /* ignore */ }
    menuSync.set({ state: 'synced', at: r.updatedAt, items: r.items });
  } catch (e) {
    menuSync.set({ state: 'error', error: (e as Error).message });
  }
}

/* ---------------- orders polling ---------------- */

export const ordersStore = createStore<{ orders: Order[]; loading: boolean; error?: string; lastFetch?: number }>({ orders: [], loading: false });

export function useOrdersState() {
  return useSyncExternalStore(ordersStore.subscribe, ordersStore.get);
}

export async function refreshOrders() {
  if (!ownerToken.get()) return;
  ordersStore.set({ loading: true });
  try {
    const r = await api.orders(0);
    ordersStore.set({ orders: r.orders, loading: false, error: undefined, lastFetch: Date.now() });
  } catch (e) {
    ordersStore.set({ loading: false, error: (e as Error).message });
  }
}

/** Poll for orders while the app is visible. Faster on the Orders page. */
export function useOrderPolling(enabled: boolean, intervalMs: number) {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (document.visibilityState === 'visible') await refreshOrders();
      timer = setTimeout(tick, intervalMs);
    };
    const onVis = () => document.visibilityState === 'visible' && refreshOrders();
    tick();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [enabled, intervalMs]);
}

/** Orders that need the owner's attention: payment to verify, or paid but not started. */
export function attentionCount(orders: Order[]) {
  return orders.filter((o) => o.status === 'payment_to_verify' || o.status === 'paid').length;
}
