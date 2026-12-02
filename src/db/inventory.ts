import { db, uid } from './db';
import { ValidationError, getSettings, saveSettings } from './repo';
import { Decimal, parseDec } from '../lib/decimal';
import { consumptionMoves, monthsSince, planSales, recipeNeeds, shortages, stockOnHand } from '../lib/inventory';
import { stockLabel, toBaseIng } from '../lib/units';
import { today } from '../lib/csv';
import { api } from '../lib/api';
import type { Ingredient, StockMove, Unit } from '../types';
import type { Order } from '../shared/ordering';

async function start(): Promise<string> {
  const s = await getSettings();
  if (!s.inventoryStart) throw new ValidationError(['Start stock tracking first (Inventory page)']);
  return s.inventoryStart;
}

async function onHandFn() {
  const [s, ings, purchases, moves] = await Promise.all([start(), db.ingredients.toArray(), db.purchases.toArray(), db.stock.toArray()]);
  const byId = new Map(ings.map((i) => [i.id, i]));
  return { byId, onHand: (id: string) => (byId.has(id) ? stockOnHand(byId.get(id)!, purchases, moves, s) : new Decimal(0)) };
}

function negativeError(list: { ingredientId: string; need: Decimal; have: Decimal }[], byId: Map<string, Ingredient>) {
  return new ValidationError(list.map((x) => {
    const i = byId.get(x.ingredientId)!;
    return `${i.name}: needs ${stockLabel(x.need, i.dimension)}, only ${stockLabel(x.have, i.dimension)} in stock`;
  }));
}
export class NegativeStockError extends ValidationError {}

/** Start tracking stock on `date` with opening quantities (base units). Purchases from that date add stock. */
export async function startInventory(date: string, openings: { ingredientId: string; qty: string }[]) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError(['Choose a start date']);
  const now = Date.now();
  const moves: StockMove[] = [];
  for (const o of openings) {
    const q = parseDec(o.qty);
    if (o.qty.trim() === '') continue;
    if (!q || q.isNeg()) throw new ValidationError(['Opening stock must be zero or more']);
    if (q.gt(0)) moves.push({ id: uid(), ingredientId: o.ingredientId, date, kind: 'opening', qty: q.toString(), reason: 'Opening stock', createdAt: now });
  }
  await db.transaction('rw', db.settings, db.stock, async () => {
    await saveSettings({ inventoryStart: date, deductSales: true });
    await db.stock.bulkAdd(moves);
  });
}

/** Convert an amount typed in any unit of the ingredient to base units. */
export function toBaseQty(ing: Ingredient, amount: string, unit: Unit): Decimal {
  const q = parseDec(amount);
  if (!q || q.lte(0)) throw new ValidationError(['Enter a quantity greater than zero']);
  try { return toBaseIng(q, unit, ing); } catch (e) { throw new ValidationError([(e as Error).message]); }
}

/**
 * Wastage (stock out) or manual adjustment (+ add / − remove). A reason is always required.
 * Refuses to take stock below zero unless `allowNegative` (the user confirmed).
 */
export async function recordMove(p: { ingredientId: string; kind: 'wastage' | 'adjustment' | 'opening'; qty: Decimal; date: string; reason: string; allowNegative?: boolean }) {
  if (!p.reason.trim() && p.kind !== 'opening') throw new ValidationError(['Please enter a reason']);
  if (p.qty.isZero()) throw new ValidationError(['Quantity cannot be zero']);
  const { byId, onHand } = await onHandFn();
  if (!byId.has(p.ingredientId)) throw new ValidationError(['Ingredient not found']);
  const signed = p.kind === 'wastage' ? p.qty.abs().neg() : p.qty;
  if (signed.isNeg() && !p.allowNegative) {
    const sh = shortages([{ ingredientId: p.ingredientId, qty: signed.abs() }], onHand);
    if (sh.length) throw Object.setPrototypeOf(negativeError(sh, byId), NegativeStockError.prototype);
  }
  await db.stock.add({ id: uid(), ingredientId: p.ingredientId, date: p.date, kind: p.kind, qty: signed.toString(), reason: p.reason.trim() || undefined, createdAt: Date.now() });
}

/** Physical count: records the difference as an adjustment. */
export async function recordCount(ingredientId: string, counted: Decimal, date: string, reason: string) {
  const { onHand } = await onHandFn();
  const diff = counted.sub(onHand(ingredientId));
  if (diff.isZero()) return diff;
  await db.stock.add({ id: uid(), ingredientId, date, kind: 'adjustment', qty: diff.toString(), reason: `Stock count: ${reason.trim() || 'counted'}`, createdAt: Date.now() });
  return diff;
}

/** Bowls made outside the counter (staff meals, samples, catering). Deducts the recipe's ingredients. */
export async function recordProduction(p: { recipeId: string; count: number; date: string; note?: string; allowNegative?: boolean }) {
  if (!(p.count > 0)) throw new ValidationError(['Enter how many were prepared']);
  const r = await db.recipes.get(p.recipeId);
  if (!r) throw new ValidationError(['Recipe not found']);
  const { byId, onHand } = await onHandFn();
  const { needs, problems } = recipeNeeds(r, p.count, byId);
  if (problems.length) throw new ValidationError(problems);
  if (!p.allowNegative) {
    const sh = shortages(needs, onHand);
    if (sh.length) throw Object.setPrototypeOf(negativeError(sh, byId), NegativeStockError.prototype);
  }
  const ref = 'prod:' + uid();
  const moves = consumptionMoves(needs, { date: p.date, kind: 'production', ref, recipeId: r.id, servings: p.count, reason: `${p.count} × ${r.productName}${p.note ? ` – ${p.note}` : ''}`, createdAt: Date.now() }, () => uid());
  await db.stock.bulkAdd(moves);
  return moves.length;
}

/** Mistakes are voided (kept in history with the reason), never deleted. Voids every line of the same event. */
export async function voidMove(id: string, reason: string) {
  if (!reason.trim()) throw new ValidationError(['Please enter a reason']);
  const m = await db.stock.get(id);
  if (!m) return;
  const now = Date.now();
  const group = m.ref ? await db.stock.where('ref').equals(m.ref).toArray() : [m];
  await db.stock.bulkPut(group.filter((x) => !x.voidedAt).map((x) => ({ ...x, voidedAt: now, voidReason: reason.trim() })));
}

/* ---------------- counter sales ---------------- */

export interface SyncResult { orders: number; lines: number; voided: number; problems: string[] }

/** Deduct stock for paid counter orders since the start date (each order once). Owner phone only. */
export async function syncSales(fetchMonth: (m: string) => Promise<Order[]> = async (m) => (await api.orders(m)).orders): Promise<SyncResult | null> {
  const s = await getSettings();
  if (!s.inventoryStart || s.deductSales === false) return null;
  const [ings, recipes, existing] = await Promise.all([db.ingredients.toArray(), db.recipes.toArray(), db.stock.where('kind').equals('sale').toArray()]);
  if (!recipes.length) return null;
  const months = monthsSince(s.inventoryStart, today());
  const orders: Order[] = [];
  for (const m of months) orders.push(...(await fetchMonth(m)));
  const plan = planSales(orders, months, existing, new Map(recipes.map((r) => [r.id, r])), new Map(ings.map((i) => [i.id, i])), s.inventoryStart, Date.now());
  const now = Date.now();
  await db.transaction('rw', db.stock, db.settings, async () => {
    if (plan.add.length) await db.stock.bulkPut(plan.add);
    if (plan.voidIds.length) {
      const vs = (await db.stock.bulkGet(plan.voidIds)).filter((x): x is StockMove => !!x);
      await db.stock.bulkPut(vs.map((x) => ({ ...x, voidedAt: now, voidReason: 'Order deleted' })));
    }
    await saveSettings({ salesSyncedAt: now });
  });
  return { orders: plan.orders, lines: plan.add.length, voided: plan.voidIds.length, problems: [...new Set(plan.problems)] };
}
