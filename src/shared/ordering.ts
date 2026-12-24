/**
 * Shared contract between the app (counter phone + owner phone) and the Netlify Function.
 * Staff take orders at the counter; customers are identified by mobile number.
 */

import Decimal from 'decimal.js';

export interface MenuItem {
  id: string; // recipe id
  name: string;
  category: string;
  variant?: string;
  price: string; // ₹ per bowl, "79.00"
  available: boolean;
}

export interface BusinessInfo {
  name: string; // UPI payee name
  upiId: string; // e.g. 9327382503@ybl
}

export interface Menu {
  updatedAt: number;
  business: BusinessInfo;
  items: MenuItem[];
  /** One-tap order notes, e.g. "Less sweet" (set in Settings). */
  quickNotes?: string[];
  /** Instagram page shown after ordering, e.g. https://instagram.com/bowlsowl */
  instagram?: string;
}

/**
 * Instagram page link from what the owner pasted: "@bowlsowl", "bowlsowl" or a profile link
 * (share links with ?igsh=… are fine). Returns https://instagram.com/<name>, or null if it isn't one.
 */
export function instagramUrl(input: string | undefined | null): string | null {
  let s = String(input ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([^/?#\s]+)/i);
  if (m) s = m[1];
  else if (/[/:\s]/.test(s)) return null;
  s = s.replace(/^@/, '');
  if (!/^[A-Za-z0-9._]{1,30}$/.test(s) || /^(p|reel|reels|stories|explore|accounts)$/i.test(s)) return null;
  return `https://instagram.com/${s}`;
}

export const DEFAULT_QUICK_NOTES = ['Less sweet', 'No sugar', 'Extra PB', 'No nuts', 'Parcel'];

/** "Less sweet, Parcel" + tapping "No sugar" → "Less sweet, Parcel, No sugar" (tap again removes it). */
export function toggleNote(note: string, chip: string): string {
  const parts = note.split(',').map((p) => p.trim()).filter(Boolean);
  const i = parts.findIndex((p) => p.toLowerCase() === chip.toLowerCase());
  if (i >= 0) parts.splice(i, 1);
  else parts.push(chip);
  return parts.join(', ');
}
export const noteHas = (note: string, chip: string) => note.split(',').some((p) => p.trim().toLowerCase() === chip.toLowerCase());

/** 'later' = pay when collecting the order (cash or UPI, decided at hand-over). */
export type PaymentMethod = 'upi' | 'cash' | 'later';
/** How an order was actually paid – a pay-later order becomes one of these when paid. */
export type PaidMethod = 'upi' | 'cash';
export type OrderStatus = 'awaiting_payment' | 'paid' | 'cancelled';

export const STATUS_LABEL: Record<OrderStatus, string> = {
  awaiting_payment: 'Waiting for UPI payment',
  paid: 'Paid',
  cancelled: 'Cancelled',
};

/** Payment status in words – an unpaid cash order is a self-order waiting for cash at the counter. */
export function paymentLabel(o: Pick<Order, 'status' | 'method'> & { saysPaidAt?: number }): string {
  if (o.status === 'awaiting_payment' && o.method === 'upi' && o.saysPaidAt) return 'Customer says paid – check UPI';
  if (o.status === 'awaiting_payment') return o.method === 'cash' ? 'Collect cash' : o.method === 'later' ? 'Payment pending' : 'Check UPI payment';
  if (o.status === 'paid') return o.method === 'cash' ? 'Cash' : 'UPI';
  return STATUS_LABEL[o.status];
}

/** Kitchen progress, separate from payment: new → making → ready → done (handed over). */
export type PrepStatus = 'new' | 'making' | 'ready' | 'done';
export const PREP_STEPS: PrepStatus[] = ['new', 'making', 'ready', 'done'];
export const PREP_LABEL: Record<PrepStatus, string> = { new: 'New', making: 'Making', ready: 'Ready', done: 'Done' };
/** Where the order was placed: by staff at the counter, on the self-order screen (kiosk), or on the customer's own phone (qr). */
export type OrderSource = 'counter' | 'kiosk' | 'qr';
export const SOURCE_LABEL: Record<OrderSource, string> = { counter: '', kiosk: 'self-order', qr: 'online order' };
/** Orders placed online from the customer's own phone (Scan to order). */
export const isOnline = (o: { source?: OrderSource }) => o.source === 'qr';
/** Orders older than this (minutes) are highlighted in the queue. */
export const QUEUE_LATE_MINUTES = 10;

export interface OrderLine {
  id: string;
  /** Item name only (what the customer sees). */
  name: string;
  /** Recipe variant / description – internal, never on the customer's receipt. */
  variant?: string;
  price: string;
  qty: number;
  lineTotal: string;
}

export interface Order {
  id: string; // BS-261201-K7Q2
  createdAt: number;
  updatedAt: number;
  paidAt?: number;
  status: OrderStatus;
  method: PaymentMethod;
  customer: { phone?: string; name?: string }; // phone missing = walk-in without number
  items: OrderLine[];
  total: string;
  note?: string;
  upiNote: string;
  upiId: string;
  payeeName: string;
  /** Visit number for this customer (1 = first visit), set when paid. */
  visitNo?: number;
  /** Short number for the day (#1, #2 …) to call the customer. */
  token?: number;
  /** Kitchen progress; missing on orders from before the queue existed. */
  prep?: PrepStatus;
  prepAt?: number;
  source?: OrderSource;
  /** Cash orders: amount the customer gave and the change returned (₹). */
  cashGiven?: string;
  change?: string;
  /** When it was handed over (prep → done). Time taken = doneAt − createdAt. */
  doneAt?: number;
  /** Discount given by staff (₹, e.g. "12.00") – `total` is already after it; `subtotal` is before. */
  discount?: string;
  discountNote?: string;
  subtotal?: string;
  /** QR orders: secret for the customer's status page (never shown to anyone else). */
  viewKey?: string;
  /** QR orders: when the customer tapped "I have paid" – staff still check the UPI app. */
  saysPaidAt?: number;
}

export interface Customer {
  phone: string;
  name?: string;
  firstVisit: number;
  lastVisit: number;
  visits: number; // paid orders
  spent: string; // ₹ total of paid orders
  lastOrderId?: string;
  /** Note on their latest paid order, e.g. "No sugar" – shown to staff next time. */
  lastNote?: string;
}

export interface CreateOrderRequest {
  items: { id: string; qty: number }[];
  phone?: string; // optional only for walk-ins without a number
  name?: string;
  method: PaymentMethod;
  note?: string;
  /** Cash handed over by the customer (₹), to work out the change. Optional. */
  cashGiven?: string;
  /** Discount in ₹ (staff only – ignored on self-orders), with an optional reason ("Late 12 min"). */
  discount?: string;
  discountNote?: string;
  /** 'kiosk' = placed by the customer on the self-order screen (payment is then checked by staff). */
  source?: OrderSource;
}

/** Time as m:ss, or h:mm:ss from one hour ("4:07", "1:02:05"). */
export function fmtDuration(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
/** How long an order took from arrival to hand-over (ms), or null if not handed over. */
export function timeTaken(o: Pick<Order, 'createdAt' | 'prep' | 'doneAt' | 'prepAt'>): number | null {
  if (o.prep !== 'done') return null;
  const end = o.doneAt ?? o.prepAt;
  return end ? Math.max(0, end - o.createdAt) : null;
}

/* ---------------- Discounts ---------------- */

/** Late-delivery discount: ₹ per minute late (the owner's promise to customers). */
export const LATE_RUPEES_PER_MINUTE = 1;

/**
 * Final amount after a discount, in exact decimals. Empty / 0 = no discount.
 * The discount must be less than the bill (a free order is not a payment).
 */
export function discountTotal(subtotal: string, discount: string | undefined | null): { discount: string; total: string } | { error: string } {
  const d = String(discount ?? '').trim();
  const sub = new Decimal(subtotal);
  if (!d || /^0+(\.0{1,2})?$/.test(d)) return { discount: '0.00', total: sub.toFixed(2) };
  if (!/^\d+(\.\d{1,2})?$/.test(d)) return { error: 'Enter the discount in rupees, e.g. 12' };
  const dec = new Decimal(d);
  if (dec.gte(sub)) return { error: `The discount must be less than the bill (${'₹' + sub.toFixed(2)})` };
  return { discount: dec.toFixed(2), total: sub.minus(dec).toFixed(2) };
}

/* ---------------- Scan to order (customer's own phone) ---------------- */

/** Owner's switch and the secret code in the shop's QR link (/o/<code>). */
export interface ShopConfig {
  code: string;
  accepting: boolean;
  updatedAt: number;
}
/** What the customer's phone gets: the menu without anything internal (no variants / recipe names). */
export interface PublicMenu {
  open: boolean;
  name: string;
  items: { id: string; name: string; category: string; price: string }[];
  quickNotes?: string[];
  instagram?: string;
}
/** The customer's view of their order (status page). */
export interface PublicOrder {
  id: string;
  token?: number;
  createdAt: number;
  status: OrderStatus;
  prep: PrepStatus;
  method: PaymentMethod;
  total: string;
  name?: string;
  items: { name: string; qty: number; lineTotal: string }[];
  note?: string;
  saysPaidAt?: number;
  subtotal?: string;
  discount?: string;
  discountNote?: string;
  upiUri?: string;
  upiId: string;
  payeeName: string;
  instagram?: string;
}
export interface PublicOrderResponse { order: PublicOrder; key: string }
/** Unfinished QR orders allowed per mobile number, and new QR orders per phone connection in 30 minutes. */
export const QR_MAX_OPEN_PER_PHONE = 2;
export const QR_MAX_PER_IP = 6;
export const QR_IP_WINDOW_MS = 30 * 60000;
/** Shop codes: 8 letters/digits that are easy to read. */
export const SHOP_CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;

export interface QueueResponse {
  open: Order[]; // oldest first
  done: Order[]; // handed over today, newest first
  serverTime: number;
}

/** IST calendar date "2026-12-14" of a timestamp (order numbers restart every day). */
export function istDay(ms: number): string {
  return new Date(ms + 330 * 60000).toISOString().slice(0, 10);
}

/** Display name for an order in the queue: "#12 Riya". */
export function orderLabel(o: Pick<Order, 'token' | 'customer' | 'id'>): string {
  const who = o.customer.name || (o.customer.phone ? `…${o.customer.phone.slice(-4)}` : '');
  return `${o.token ? `#${o.token}` : o.id}${who ? ` ${who}` : ''}`;
}

/* ---------------- helpers (shared client/server) ---------------- */

/** Indian mobile number → 10 digits, or null. Accepts +91, 0 prefix, spaces, dashes. */
/**
 * Saved customers matching what staff typed in the number or name box (for the counter's pick list).
 * Digits match anywhere in the number (+91 / spaces ignored); letters match the start of any word in the name.
 * Best matches first, then regulars (most visits), then most recent.
 */
export function matchCustomers<C extends { phone: string; name?: string; visits: number; lastVisit: number }>(list: C[], query: string, limit = 6): C[] {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  let digits = q.replace(/[\s\-().+]/g, '');
  const byNumber = /^\d+$/.test(digits);
  if (byNumber) {
    if (digits.length > 10 && digits.startsWith('91')) digits = digits.slice(2);
    if (digits.length < 3) return [];
  } else if (q.length < 2) return [];
  const words = q.split(/\s+/);
  const scored: { c: C; s: number }[] = [];
  for (const c of list) {
    let s = -1;
    if (byNumber) {
      if (c.phone.startsWith(digits)) s = 2;
      else if (c.phone.includes(digits)) s = 1;
    } else {
      const name = (c.name ?? '').toLowerCase();
      const parts = name.split(/\s+/).filter(Boolean);
      if (name && words.every((w) => parts.some((p) => p.startsWith(w)))) s = name.startsWith(q) ? 2 : 1;
    }
    if (s >= 0) scored.push({ c, s });
  }
  return scored
    .sort((a, b) => b.s - a.s || b.c.visits - a.c.visits || b.c.lastVisit - a.c.lastVisit)
    .slice(0, limit)
    .map((x) => x.c);
}

export function normalizePhone(input: string): string | null {
  let d = String(input ?? '').replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.startsWith('0091')) d = d.slice(4);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

export function isValidVpa(vpa: string): boolean {
  return /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9.\-_]{1,63}$/.test(String(vpa ?? '').trim());
}

/** Standard UPI deep link – used as QR content. '@' kept readable for app compatibility. */
export function buildUpiUri(o: { upiId: string; payeeName: string; amount: string; note: string }): string {
  const p = new URLSearchParams();
  p.set('pa', o.upiId.trim());
  p.set('pn', o.payeeName.trim());
  p.set('am', o.amount);
  p.set('cu', 'INR');
  p.set('tn', o.note);
  return `upi://pay?${p.toString().replace(/\+/g, '%20').replace(/%40/g, '@')}`;
}

/** Calendar month (IST) of a timestamp: "2026-12". Orders are stored per month. */
export function monthKey(ms: number): string {
  return new Date(ms + 330 * 60000).toISOString().slice(0, 7);
}

/** Month of an order from its id "BS-261201-XXXX" → "2026-12". */
export function monthOfOrderId(id: string): string | null {
  const m = /^BS-(\d{2})(\d{2})\d{2}-[A-Z0-9]{4}$/.exec(id);
  return m ? `20${m[1]}-${m[2]}` : null;
}

export const MAX_QTY = 50;
export const MAX_LINES = 40;

/**
 * Change to return for a cash payment, in paise-exact strings.
 * Returns null for an invalid amount; `short` when the customer gave less than the total.
 */
export function cashChange(total: string, given: string): { change: string; short: string } | null {
  const t = Number(total);
  const v = String(given ?? '').trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v) || !Number.isFinite(t)) return null;
  const paise = (x: number) => Math.round(x * 100);
  const diff = paise(Number(v)) - paise(t);
  const fmt = (p: number) => (p / 100).toFixed(2);
  return diff >= 0 ? { change: fmt(diff), short: '0.00' } : { change: '0.00', short: fmt(-diff) };
}

/** Quick buttons for the cash screen: exact amount, then the usual notes that cover the total. */
export function cashSuggestions(total: string): string[] {
  const t = Number(total);
  const out = new Set<number>([t]);
  for (const step of [10, 50, 100, 500]) out.add(Math.ceil(t / step) * step);
  for (const note of [100, 200, 500, 1000, 2000]) if (note >= t) out.add(note);
  return [...out].filter((x) => x >= t).sort((a, b) => a - b).slice(0, 6).map((x) => (Number.isInteger(x) ? String(x) : x.toFixed(2)));
}

/**
 * Item name for the customer's receipt – never the variant / ingredient description.
 * `names` (menu id → current item name) also cleans up orders saved before names and variants were kept apart.
 */
export function receiptItemName(l: OrderLine, names?: Map<string, string>): string {
  return names?.get(l.id) ?? l.name;
}

/** WhatsApp receipt: items with quantity and amount, total – no ingredients. */
export function receiptText(o: Order, names?: Map<string, string>): string {
  const count = o.items.reduce((a, l) => a + l.qty, 0);
  const lines = o.items.map((l) => `${l.qty} × ${receiptItemName(l, names)} – ₹${l.lineTotal}`).join('\n');
  return [
    `Thank you for visiting Bowl Sowl${o.customer.name ? `, ${o.customer.name}` : ''}! 🥣`,
    o.token ? `Order #${o.token} (${o.id})` : `Order ${o.id}`,
    '',
    lines,
    '',
    ...(o.discount && o.subtotal ? [`Subtotal: ₹${o.subtotal}`, `Discount${o.discountNote ? ` (${o.discountNote})` : ''}: −₹${o.discount}`] : []),
    `Total (${count} item${count === 1 ? '' : 's'}): ₹${o.total} (${o.status !== 'paid' && o.method === 'later' ? 'Payment pending' : o.method === 'cash' ? 'Cash' : 'UPI'})`,
    ...(o.cashGiven ? [`Cash given ₹${o.cashGiven} · Change ₹${o.change}`] : []),
    'Healthy Khao ❤️ Mood Banao 😋',
  ].join('\n');
}
