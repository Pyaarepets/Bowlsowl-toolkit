import type { CreateOrderRequest, PublicMenu, PublicOrderResponse } from '../shared/ordering';

export class ShopError extends Error {
  constructor(message: string, public code?: string, public status = 0) { super(message); }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api/shop' + path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  } catch {
    throw new ShopError('No internet connection. Please check and try again.', 'OFFLINE');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ShopError(data.error ?? 'Something went wrong. Please try again.', data.code, res.status);
  return data as T;
}

export const shopApi = {
  menu: (code: string) => req<PublicMenu>('GET', `/${code}/menu`),
  order: (code: string, r: Omit<CreateOrderRequest, 'source' | 'cashGiven'>) => req<PublicOrderResponse>('POST', `/${code}/orders`, r),
  status: (id: string, k: string) => req<PublicOrderResponse>('GET', `/orders/${id}?k=${encodeURIComponent(k)}`),
  saysPaid: (id: string, k: string) => req<PublicOrderResponse>('POST', `/orders/${id}/says-paid?k=${encodeURIComponent(k)}`),
  payAtCounter: (id: string, k: string) => req<PublicOrderResponse>('POST', `/orders/${id}/pay-at-counter?k=${encodeURIComponent(k)}`),
};

/** This phone's recent orders, so the status page can be found again after closing the browser. */
const KEY = 'bs-my-orders';
export interface MyOrder { id: string; k: string; at: number; token?: number }
export const myOrders = {
  list(): MyOrder[] {
    try {
      const l = JSON.parse(localStorage.getItem(KEY) ?? '[]') as MyOrder[];
      return l.filter((o) => Date.now() - o.at < 12 * 3600000);
    } catch { return []; }
  },
  add(o: MyOrder) {
    try { localStorage.setItem(KEY, JSON.stringify([o, ...myOrders.list().filter((x) => x.id !== o.id)].slice(0, 5))); } catch { /* private mode */ }
  },
  remove(id: string) {
    try { localStorage.setItem(KEY, JSON.stringify(myOrders.list().filter((x) => x.id !== id))); } catch { /* ignore */ }
  },
};
