/**
 * Shared ordering contract between the app (customer + owner screens) and the
 * Netlify Function API. Never contains cost/margin data – only what customers may see.
 */

export interface MenuItem {
  id: string; // recipe id
  name: string;
  category: string;
  variant?: string;
  description?: string;
  price: string; // ₹ per bowl, decimal string "79.00"
  ingredients: string[]; // ingredient names only
  nutrition?: { energy?: string; protein?: string; fiber?: string; carbs?: string; fat?: string; sugar?: string; complete: boolean };
  available: boolean;
}

export interface BusinessInfo {
  name: string; // shown to customers and as UPI payee name
  upiId: string; // e.g. 9327382503@ybl
  acceptingOrders: boolean;
  message?: string; // optional note shown on the menu (timings etc.)
}

export interface PublicMenu {
  updatedAt: number;
  business: BusinessInfo;
  items: MenuItem[];
}

export type OrderStatus =
  | 'awaiting_payment' // order placed, customer has not submitted payment reference yet
  | 'payment_to_verify' // customer submitted UTR – owner must check PhonePe/bank
  | 'paid' // owner confirmed payment
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'rejected' // owner could not find the payment
  | 'cancelled';

export const STATUS_LABEL: Record<OrderStatus, string> = {
  awaiting_payment: 'Awaiting payment',
  payment_to_verify: 'Payment to verify',
  paid: 'Paid',
  preparing: 'Preparing',
  ready: 'Ready',
  completed: 'Completed',
  rejected: 'Payment not found',
  cancelled: 'Cancelled',
};

/** Allowed owner transitions. */
export const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  awaiting_payment: ['paid', 'cancelled'],
  payment_to_verify: ['paid', 'rejected'],
  paid: ['preparing', 'ready', 'completed'],
  preparing: ['ready', 'completed'],
  ready: ['completed'],
  completed: [],
  rejected: ['paid', 'cancelled'],
  cancelled: [],
};

export interface OrderLine {
  id: string;
  name: string;
  price: string;
  qty: number;
  lineTotal: string;
}

export interface OrderEvent {
  at: number;
  status: OrderStatus;
  by: 'customer' | 'owner';
  note?: string;
}

export interface Order {
  id: string; // e.g. BS-261201-K7Q
  createdAt: number;
  updatedAt: number;
  status: OrderStatus;
  customer: { name: string; phone: string; note?: string };
  items: OrderLine[];
  total: string;
  upiNote: string;
  upiId: string;
  payeeName: string;
  utr?: string;
  duplicateUtrOf?: string; // another order already used this reference
  rejectReason?: string;
  history: OrderEvent[];
}

/** What the customer sees about their own order. */
export type CustomerOrderView = Omit<Order, 'duplicateUtrOf'> & { upiUri: string };

export interface CreateOrderRequest {
  items: { id: string; qty: number }[];
  name: string;
  phone: string;
  note?: string;
}

export interface CreateOrderResponse {
  order: CustomerOrderView;
  token: string; // secret that lets this customer view/update their order
}

/* ---------------- validation helpers (shared client/server) ---------------- */

/** Indian mobile number → 10 digits, or null. Accepts +91, 0 prefix, spaces, dashes. */
export function normalizePhone(input: string): string | null {
  let d = String(input ?? '').replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.startsWith('0091')) d = d.slice(4);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/** UPI reference: 12-digit UTR, or an app transaction ID (letters/digits, 10–35). */
export function normalizeUtr(input: string): string | null {
  const v = String(input ?? '').replace(/\s/g, '').toUpperCase();
  return /^[A-Z0-9]{10,35}$/.test(v) ? v : null;
}

export function isValidVpa(vpa: string): boolean {
  return /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9.\-_]{1,63}$/.test(String(vpa ?? '').trim());
}

/** Standard UPI deep link (works as QR content and as a tap-to-pay link). */
export function buildUpiUri(o: { upiId: string; payeeName: string; amount: string; note: string }): string {
  const p = new URLSearchParams();
  p.set('pa', o.upiId.trim());
  p.set('pn', o.payeeName.trim());
  p.set('am', o.amount);
  p.set('cu', 'INR');
  p.set('tn', o.note);
  // Keep '@' readable in the payee address – some UPI apps don't decode %40.
  return `upi://pay?${p.toString().replace(/\+/g, '%20').replace(/%40/g, '@')}`;
}

export const MAX_QTY = 20;
export const MAX_LINES = 30;
