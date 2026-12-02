import { Decimal, ZERO, parseDec } from './decimal';
import { usableBaseQty } from './costing';
import { toBaseIng } from './units';
import type { Ingredient, PurchaseBatch, Recipe, StockKind, StockMove } from '../types';
import type { Order } from '../shared/ordering';

/**
 * Inventory = opening stock + purchases (from the purchases table, dated on/after the start date)
 *           − sales − production − wastage ± adjustments (stock movements).
 * Everything in the ingredient's base unit (g / ml / piece / packet), exact decimals.
 * Voided movements are kept for the audit trail but never counted.
 */
export interface StockFlow {
  opening: Decimal;
  purchased: Decimal;
  consumed: Decimal; // sales + production (positive number)
  wastage: Decimal; // positive number
  adjusted: Decimal; // signed
  closing: Decimal;
}

const active = (m: StockMove) => !m.voidedAt;

/** Stock added by one purchase, in base units (null when the record can't be converted). */
export function purchaseQty(b: PurchaseBatch, ing: Ingredient): Decimal | null {
  try { return usableBaseQty(b, ing); } catch { return null; }
}

/** Opening / purchased / consumed / wastage / adjustment / closing for [from, to] (inclusive, YYYY-MM-DD). */
export function stockFlow(ing: Ingredient, purchases: PurchaseBatch[], moves: StockMove[], start: string, from?: string, to?: string): StockFlow {
  const f: StockFlow = { opening: ZERO, purchased: ZERO, consumed: ZERO, wastage: ZERO, adjusted: ZERO, closing: ZERO };
  const lo = from && from > start ? from : start;
  const before = (d: string) => d < lo;
  const inRange = (d: string) => d >= lo && (!to || d <= to);
  for (const b of purchases) {
    if (b.ingredientId !== ing.id || b.purchaseDate < start) continue;
    const q = purchaseQty(b, ing);
    if (!q) continue;
    if (before(b.purchaseDate)) f.opening = f.opening.add(q);
    else if (inRange(b.purchaseDate)) f.purchased = f.purchased.add(q);
  }
  for (const m of moves) {
    if (m.ingredientId !== ing.id || !active(m) || m.date < start) continue;
    const q = parseDec(m.qty);
    if (!q) continue;
    if (before(m.date) || m.kind === 'opening') {
      if (!to || m.date <= to) f.opening = f.opening.add(q);
      continue;
    }
    if (!inRange(m.date)) continue;
    if (m.kind === 'sale' || m.kind === 'production') f.consumed = f.consumed.sub(q);
    else if (m.kind === 'wastage') f.wastage = f.wastage.sub(q);
    else f.adjusted = f.adjusted.add(q);
  }
  f.closing = f.opening.add(f.purchased).sub(f.consumed).sub(f.wastage).add(f.adjusted);
  return f;
}

/** Current stock (everything up to today). */
export function stockOnHand(ing: Ingredient, purchases: PurchaseBatch[], moves: StockMove[], start: string): Decimal {
  return stockFlow(ing, purchases, moves, start).closing;
}

export type StockStatus = 'ok' | 'low' | 'out';
export function stockStatus(onHand: Decimal, minStock?: string): StockStatus {
  if (onHand.lte(0)) return 'out';
  const m = parseDec(minStock);
  return m && m.gt(0) && onHand.lte(m) ? 'low' : 'ok';
}

/* ------------------------------------------------------------------ */
/* Consumption from recipes                                            */
/* ------------------------------------------------------------------ */

export interface Need { ingredientId: string; qty: Decimal }
export interface NeedResult { needs: Need[]; problems: string[] }

/**
 * Ingredient quantities (base units) used by `count` bowls of a recipe:
 * recipe ingredients + packaging/consumables linked to an ingredient. Manual-cost lines are not stock.
 */
export function recipeNeeds(r: Recipe, count: number | Decimal, ingredients: Map<string, Ingredient>): NeedResult {
  const n = new Decimal(count);
  const sums = new Map<string, Decimal>();
  const problems: string[] = [];
  const lines = [...r.lines, ...r.packaging, ...r.consumables].filter((l) => l.ingredientId);
  for (const l of lines) {
    const ing = ingredients.get(l.ingredientId!);
    if (!ing) { problems.push(`${r.productName}: an ingredient was deleted`); continue; }
    const q = parseDec(l.quantity);
    if (!q || q.isNeg() || !l.unit) { problems.push(`${r.productName}: ${ing.name} has no valid quantity`); continue; }
    try {
      const base = toBaseIng(q, l.unit, ing).mul(n);
      sums.set(ing.id, (sums.get(ing.id) ?? ZERO).add(base));
    } catch (e) {
      problems.push(`${r.productName}: ${ing.name} – ${(e as Error).message}`);
    }
  }
  return { needs: [...sums].map(([ingredientId, qty]) => ({ ingredientId, qty })), problems };
}

/** Which needs would take stock below zero. */
export function shortages(needs: Need[], onHand: (id: string) => Decimal): { ingredientId: string; need: Decimal; have: Decimal }[] {
  return needs.map((x) => ({ ingredientId: x.ingredientId, need: x.qty, have: onHand(x.ingredientId) })).filter((x) => x.need.gt(x.have));
}

/** Movement records for consuming `needs` (negative quantities). */
export function consumptionMoves(needs: Need[], base: Omit<StockMove, 'id' | 'ingredientId' | 'qty'>, idFor: (ingredientId: string) => string): StockMove[] {
  return needs.filter((x) => x.qty.gt(0)).map((x) => ({ ...base, id: idFor(x.ingredientId), ingredientId: x.ingredientId, qty: x.qty.neg().toString() }));
}

/* ------------------------------------------------------------------ */
/* Counter sales → stock                                               */
/* ------------------------------------------------------------------ */

export const istDate = (ms: number) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
export const saleMoveId = (orderId: string, ingredientId: string) => `sale:${orderId}:${ingredientId}`;

export interface SalePlan {
  add: StockMove[];
  /** Existing sale movements whose order was deleted → void. */
  voidIds: string[];
  problems: string[];
  orders: number;
}

/**
 * Works out the stock movements for paid counter orders. Idempotent: each order deducts once
 * (movement id = order + ingredient). Orders paid before the start date are never deducted.
 * `months` = the months whose orders were fetched completely (only those can detect deletions).
 */
export function planSales(orders: Order[], months: string[], existing: StockMove[], recipes: Map<string, Recipe>, ingredients: Map<string, Ingredient>, start: string, now: number): SalePlan {
  const have = new Set(existing.map((m) => m.id));
  const plan: SalePlan = { add: [], voidIds: [], problems: [], orders: 0 };
  const paidIds = new Set<string>();
  for (const o of orders) {
    if (o.status !== 'paid' || !o.paidAt) continue;
    const date = istDate(o.paidAt);
    if (date < start) continue;
    paidIds.add(o.id);
    if (existing.some((m) => m.ref === o.id && m.kind === 'sale')) continue;
    const sums = new Map<string, Decimal>();
    for (const line of o.items) {
      const r = recipes.get(line.id);
      if (!r) { plan.problems.push(`${line.name} (order ${o.id}): recipe not found – not deducted`); continue; }
      const { needs, problems } = recipeNeeds(r, line.qty, ingredients);
      plan.problems.push(...problems);
      for (const x of needs) sums.set(x.ingredientId, (sums.get(x.ingredientId) ?? ZERO).add(x.qty));
    }
    const servings = o.items.reduce((a, l) => a + l.qty, 0);
    const moves = consumptionMoves([...sums].map(([ingredientId, qty]) => ({ ingredientId, qty })), { date, kind: 'sale', ref: o.id, servings, reason: `Counter order ${o.id}`, createdAt: now }, (id) => saleMoveId(o.id, id)).filter((m) => !have.has(m.id));
    if (moves.length) plan.orders++;
    plan.add.push(...moves);
  }
  for (const m of existing) {
    if (m.kind !== 'sale' || m.voidedAt || !m.ref) continue;
    const month = '20' + m.ref.slice(3, 5) + '-' + m.ref.slice(5, 7);
    if (months.includes(month) && !paidIds.has(m.ref)) plan.voidIds.push(m.id);
  }
  return plan;
}

export const KIND_LABEL: Record<StockKind, string> = {
  opening: 'Opening stock',
  sale: 'Counter sale',
  production: 'Production',
  wastage: 'Wastage',
  adjustment: 'Adjustment',
};

/** Months (YYYY-MM) from the start date up to today. */
export function monthsSince(start: string, today: string): string[] {
  const out: string[] = [];
  let [y, m] = start.slice(0, 7).split('-').map(Number);
  const [ty, tm] = today.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}
