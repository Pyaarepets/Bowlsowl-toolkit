import type { CreateOrderRequest, CreateOrderResponse, CustomerOrderView, Order, OrderStatus, PublicMenu } from '../shared/ordering';

/** Talks to the Netlify Function at /api. Owner token and customer order tokens live in localStorage. */
const BASE = '/api';
const OWNER_KEY = 'bs-owner-token';
const MY_ORDERS_KEY = 'bs-my-orders';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

const ls = {
  get(k: string) {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set(k: string, v: string | null) {
    try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ }
  },
};

async function req<T>(method: string, path: string, body?: unknown, auth?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('No internet connection. Please try again.', 0, 'OFFLINE');
  }
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new ApiError('Online ordering is not set up on this site yet.', res.status, 'NO_API');
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && data.code === 'AUTH') ownerToken.clear();
    throw new ApiError(data.error || 'Something went wrong', res.status, data.code);
  }
  return data as T;
}

export const ownerToken = {
  get: () => ls.get(OWNER_KEY),
  set: (t: string) => { ls.set(OWNER_KEY, t); window.dispatchEvent(new Event('bs-owner-change')); },
  clear: () => { ls.set(OWNER_KEY, null); window.dispatchEvent(new Event('bs-owner-change')); },
};

export interface MyOrderRef { id: string; token: string; createdAt: number; total: string }

export const myOrders = {
  list(): MyOrderRef[] {
    try { return JSON.parse(ls.get(MY_ORDERS_KEY) ?? '[]'); } catch { return []; }
  },
  add(r: MyOrderRef) {
    ls.set(MY_ORDERS_KEY, JSON.stringify([r, ...this.list().filter((x) => x.id !== r.id)].slice(0, 30)));
  },
  token(id: string) {
    return this.list().find((x) => x.id === id)?.token ?? null;
  },
};

export const api = {
  health: () => req<{ ok: boolean; ownerConfigured: boolean }>('GET', '/health'),
  menu: () => req<PublicMenu>('GET', '/menu'),
  createOrder: (r: CreateOrderRequest) => req<CreateOrderResponse>('POST', '/orders', r),
  getOrder: (id: string, t: string) => req<{ order: CustomerOrderView }>('GET', `/orders/${encodeURIComponent(id)}?t=${encodeURIComponent(t)}`),
  submitUtr: (id: string, t: string, utr: string) => req<{ order: CustomerOrderView }>('POST', `/orders/${encodeURIComponent(id)}/utr`, { t, utr }),
  cancel: (id: string, t: string) => req<{ order: CustomerOrderView }>('POST', `/orders/${encodeURIComponent(id)}/cancel`, { t }),
  login: (pin: string) => req<{ token: string }>('POST', '/admin/login', { pin }),
  publishMenu: (menu: PublicMenu) => req<{ ok: boolean; updatedAt: number; items: number }>('PUT', '/admin/menu', menu, ownerToken.get()),
  orders: (since = 0) => req<{ orders: Order[]; serverTime: number }>('GET', `/admin/orders?since=${since}`, undefined, ownerToken.get()),
  setStatus: (id: string, status: OrderStatus, note?: string) => req<{ order: Order }>('POST', `/admin/orders/${encodeURIComponent(id)}/status`, { status, note }, ownerToken.get()),
};

/** Cart stored on the customer's device. */
const CART_KEY = 'bs-cart';
export const cart = {
  get(): Record<string, number> {
    try { return JSON.parse(ls.get(CART_KEY) ?? '{}'); } catch { return {}; }
  },
  set(c: Record<string, number>) {
    ls.set(CART_KEY, JSON.stringify(c));
    window.dispatchEvent(new Event('bs-cart-change'));
  },
};
