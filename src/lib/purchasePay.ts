import { db } from '../db/db';
import { fin } from './financeApi';
import type { Ingredient, PurchaseBatch } from '../types';

export type PayChoice = { status: 'paid' | 'pending'; accountId: string } | { status: 'skipped' } | null;

const LAST = 'bs-purchase-pay';
export function lastPayChoice(): PayChoice {
  try { return JSON.parse(localStorage.getItem(LAST) ?? 'null'); } catch { return null; }
}

/**
 * Record (or update) the payment of an ingredient purchase in the Finance cashbook.
 * One purchase → exactly one cashbook entry (the server links them by purchase id).
 */
export async function recordPurchasePayment(p: PurchaseBatch, ing: Pick<Ingredient, 'name' | 'category'>, choice: PayChoice) {
  if (!choice) return;
  try { localStorage.setItem(LAST, JSON.stringify(choice)); } catch { /* ignore */ }
  if (choice.status === 'skipped') {
    if (p.payment?.txnId) await fin.unlinkPurchase(p.id);
    await db.purchases.update(p.id, { payment: { status: 'skipped' } });
    return;
  }
  const r = await fin.linkPurchase(p.id, {
    date: p.purchaseDate,
    amount: p.price,
    accountId: choice.accountId,
    status: choice.status,
    category: ing.category === 'Packaging' ? 'Packaging' : ing.category === 'Consumables' ? 'Consumables' : 'Ingredients',
    description: `${ing.name} – ${p.quantity} ${p.unit}`,
    vendor: p.supplier,
  });
  await db.purchases.update(p.id, { payment: { status: choice.status, accountId: choice.accountId, txnId: r.txn.id } });
}

/** Keep the linked cashbook entry in step after a purchase is corrected. */
export async function syncLinkedPurchase(p: PurchaseBatch, ing: Pick<Ingredient, 'name' | 'category'>) {
  if (!p.payment?.txnId || p.payment.status === 'skipped' || !p.payment.accountId) return;
  await recordPurchasePayment(p, ing, { status: p.payment.status, accountId: p.payment.accountId });
}

export async function removeLinkedPurchase(p: PurchaseBatch) {
  if (p.payment?.txnId) await fin.unlinkPurchase(p.id);
}
