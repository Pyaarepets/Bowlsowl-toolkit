import Decimal from 'decimal.js';

const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** ₹317 / ₹99.50 for short notification text. */
export function money(v: string) {
  return '₹' + inr.format(Number(new Decimal(v).toFixed(2)));
}
