import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api, ownerToken, type OrderWithUpi } from './api';
import type { Order } from '../shared/ordering';

/**
 * Shared order-queue state (open orders + handed over today), refreshed from the server.
 * The Queue page refreshes often; elsewhere the app refreshes now and then for the menu badge.
 */
interface QueueState {
  open: OrderWithUpi[];
  done: Order[];
  loadedAt: number;
  /** server clock − phone clock, so "waiting 5 min" is right even if the phone clock is off */
  skew: number;
  error: string;
}

let state: QueueState = { open: [], done: [], loadedAt: 0, skew: 0, error: '' };
const subs = new Set<() => void>();
const set = (s: Partial<QueueState>) => { state = { ...state, ...s }; subs.forEach((f) => f()); };
let inflight: Promise<void> | null = null;

export function refreshQueue(): Promise<void> {
  if (!ownerToken.get()) return Promise.resolve();
  if (inflight) return inflight;
  inflight = api.queue()
    .then((r) => set({ open: r.open, done: r.done, loadedAt: Date.now(), skew: r.serverTime - Date.now(), error: '' }))
    .catch((e: Error) => set({ error: e.message }))
    .finally(() => { inflight = null; });
  return inflight;
}

/** Put a changed order into the local copy straight away (before the next refresh). */
export function applyOrder(o: OrderWithUpi) {
  const open = state.open.filter((x) => x.id !== o.id);
  const done = state.done.filter((x) => x.id !== o.id);
  if (o.status !== 'cancelled') {
    if (o.prep === 'done') done.unshift(o);
    else if (o.prep) open.push(o);
  }
  open.sort((a, b) => a.createdAt - b.createdAt);
  set({ open, done });
}

export function useQueue(everyMs: number, enabled = true) {
  const s = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
  const tick = useCallback(() => { if (document.visibilityState === 'visible') refreshQueue(); }, []);
  useEffect(() => {
    if (!enabled) return;
    tick();
    const t = setInterval(tick, everyMs);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [enabled, everyMs, tick]);
  return s;
}

/** Minutes since the order was placed, using the server's clock. */
export const minutesWaiting = (o: Order, skew: number, now = Date.now()) => Math.max(0, Math.floor((now + skew - o.createdAt) / 60000));
