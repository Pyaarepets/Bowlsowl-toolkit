import type { CreateOrderRequest, Customer, Menu, Order, PaidMethod, PrepStatus, QueueResponse, ShopConfig } from '../shared/ordering';

/** Talks to the Netlify Function at /api. The PIN login token is stored per phone. */
const BASE = '/api';
const OWNER_KEY = 'bs-owner-token';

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

export const ownerToken = {
  get: () => ls.get(OWNER_KEY),
  set: (t: string) => { ls.set(OWNER_KEY, t); window.dispatchEvent(new Event('bs-owner-change')); },
  clear: () => { ls.set(OWNER_KEY, null); window.dispatchEvent(new Event('bs-owner-change')); },
};

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  const auth = ownerToken.get();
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
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) throw new ApiError('Online orders are not set up on this site yet.', res.status, 'NO_API');
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && data.code === 'AUTH') ownerToken.clear();
    throw new ApiError(data.error || 'Something went wrong', res.status, data.code);
  }
  return data as T;
}

const req = request;

export type OrderWithUpi = Order & { upiUri?: string };

export const api = {
  health: () => req<{ ok: boolean; ownerConfigured: boolean }>('GET', '/health'),
  login: (pin: string) => req<{ token: string }>('POST', '/admin/login', { pin }),
  menu: () => req<Menu>('GET', '/admin/menu'),
  /** Scan to order: the switch and the secret code in the shop's QR link. */
  shop: () => req<ShopConfig>('GET', '/admin/shop'),
  setShopAccepting: (accepting: boolean) => req<ShopConfig>('PUT', '/admin/shop', { accepting }),
  newShopCode: () => req<ShopConfig>('POST', '/admin/shop/new-code'),
  publishMenu: (menu: Menu) => req<{ ok: boolean; updatedAt: number; items: number }>('PUT', '/admin/menu', menu),
  createOrder: (r: CreateOrderRequest) => req<{ order: OrderWithUpi }>('POST', '/admin/orders', r),
  /** `method`: how it was actually paid – required for pay-later orders. */
  /** Discount on an unpaid order ("0" removes it). */
  discount: (id: string, discount: string, note?: string) => req<{ order: Order & { upiUri?: string } }>('POST', `/admin/orders/${encodeURIComponent(id)}/discount`, { discount, note }),
  markPaid: (id: string, method?: PaidMethod) => req<{ order: Order }>('POST', `/admin/orders/${encodeURIComponent(id)}/paid`, method ? { method } : {}),
  cancel: (id: string) => req<{ order: Order }>('POST', `/admin/orders/${encodeURIComponent(id)}/cancel`, {}),
  deleteOrder: (id: string) => req<{ ok: boolean; id: string }>('DELETE', `/admin/orders/${encodeURIComponent(id)}`),
  orders: (month?: string) => req<{ month: string; orders: OrderWithUpi[]; serverTime: number }>('GET', `/admin/orders${month ? `?month=${month}` : ''}`),
  prep: (id: string, prep: PrepStatus) => req<{ order: OrderWithUpi }>('POST', `/admin/orders/${encodeURIComponent(id)}/prep`, { prep }),
  queue: () => req<QueueResponse & { open: OrderWithUpi[] }>('GET', '/admin/queue'),
  customers: () => req<{ customers: Customer[] }>('GET', '/admin/customers'),
  customer: (phone: string) => req<{ customer: Customer }>('GET', `/admin/customers/${phone}`),
};
