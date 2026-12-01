import Decimal from 'decimal.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };
export const ZERO = new Decimal(0);

/** Parse a user-entered decimal string. Returns null for empty/invalid input. */
export function parseDec(v: string | number | undefined | null): Decimal | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim().replace(/,/g, '');
  if (s === '' || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  try {
    return new Decimal(s);
  } catch {
    return null;
  }
}

export function dec(v: string | number | undefined | null): Decimal {
  return parseDec(v) ?? ZERO;
}

const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹ format with 2 decimals (half-up). */
export function money(v: Decimal | null | undefined, dp = 2): string {
  if (v === null || v === undefined) return '—';
  const fixed = v.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
  if (dp === 2) return '₹' + inr.format(Number(fixed.toFixed(2)));
  return '₹' + fixed.toFixed(dp);
}

/** Show small unit costs (e.g. ₹0.2000/g) with enough precision. */
export function unitMoney(v: Decimal | null | undefined): string {
  if (!v) return '—';
  const dp = v.abs().lt(1) ? 4 : 2;
  return '₹' + v.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed(dp);
}

export function pct(v: Decimal | null | undefined, dp = 1): string {
  if (v === null || v === undefined) return '—';
  return v.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed(dp) + '%';
}

export function qty(v: Decimal | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  const d = typeof v === 'string' ? parseDec(v) : v;
  if (!d) return String(v);
  return d.toDecimalPlaces(3).toString();
}
