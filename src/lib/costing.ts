import { Decimal, ZERO, parseDec } from './decimal';
import { BASE_UNIT, UNITS, dimensionOf, isCompatible, toBase, UnitError } from './units';
import type { CostLine, Ingredient, PurchaseBatch, Recipe, Settings, Unit } from '../types';

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export function positive(v: string | undefined, label: string, errors: string[], allowZero = false) {
  const d = parseDec(v);
  if (!d) errors.push(`${label} is required and must be a number`);
  else if (d.isNeg()) errors.push(`${label} cannot be negative`);
  else if (!allowZero && d.isZero()) errors.push(`${label} must be greater than zero`);
  return d;
}

/**
 * Usable quantity is optional. When left empty and the purchase unit can be
 * converted to the ingredient's unit, everything purchased counts as usable.
 */
export function fillUsable<T extends Partial<PurchaseBatch>>(b: T, ing: Pick<Ingredient, 'dimension' | 'density'>): T {
  if (String(b.usableQuantity ?? '').trim() !== '') return b;
  if (b.unit && UNITS[b.unit] && isCompatible(b.unit, ing.dimension, ing.density))
    return { ...b, usableQuantity: b.quantity ?? '', usableUnit: b.unit };
  return b;
}

/** True when the purchase is in pieces/packets but the ingredient is costed by weight/volume, so contents are needed. */
export function needsContents(unit: PurchaseBatch['unit'] | undefined, ing: Pick<Ingredient, 'dimension' | 'density'>): boolean {
  if (!unit || !UNITS[unit]) return false;
  const d = UNITS[unit].dimension;
  return (d === 'piece' || d === 'packet') && !isCompatible(unit, ing.dimension, ing.density);
}

export function validateBatch(input: Partial<PurchaseBatch>, ing: Pick<Ingredient, 'dimension' | 'density'>): string[] {
  const b = fillUsable(input, ing);
  const errors: string[] = [];
  if (!b.purchaseDate) errors.push('Purchase date is required');
  positive(b.price, 'Purchase price', errors, true);
  const q = positive(b.quantity, 'Purchased quantity', errors);
  if (String(b.usableQuantity ?? '').trim() === '' && needsContents(b.unit, ing)) {
    errors.push(
      `You bought in ${UNITS[b.unit!].label}s but this ingredient is costed per ${BASE_UNIT[ing.dimension]}. ` +
        `Enter how many ${BASE_UNIT[ing.dimension]} you get in total, or change "Measured & costed in" to ${b.unit === 'packet' ? 'Packets' : 'Pieces'}.`,
    );
    return errors;
  }
  if (String(b.usableQuantity ?? '').trim() === '' && b.unit && UNITS[b.unit] && !isCompatible(b.unit, ing.dimension, ing.density)) {
    errors.push(
      `Purchase unit "${UNITS[b.unit].label}" doesn't match an ingredient measured in ${BASE_UNIT[ing.dimension]}` +
        (ing.dimension === 'mass' || ing.dimension === 'volume' ? ` (g and ml can't be mixed unless a density is set)` : '') +
        `. Use a ${BASE_UNIT[ing.dimension]}-type unit or enter the usable quantity in ${BASE_UNIT[ing.dimension]}.`,
    );
    return errors;
  }
  const u = positive(b.usableQuantity, 'Usable quantity', errors);
  if (!b.unit || !UNITS[b.unit]) errors.push('Purchase unit is required');
  if (!b.usableUnit || !UNITS[b.usableUnit]) errors.push('Usable unit is required');
  if (errors.length) return errors;

  let usableBase: Decimal;
  try {
    usableBase = toBase(u!, b.usableUnit!, ing.dimension, ing.density);
  } catch (e) {
    errors.push(`Usable quantity: ${(e as Error).message}`);
    return errors;
  }
  // If the purchase unit is itself a measure of the same kind, usable cannot exceed purchased.
  const pDim = dimensionOf(b.unit!);
  const container = (pDim === 'piece' || pDim === 'packet') && pDim !== ing.dimension;
  if (!container) {
    try {
      const purchasedBase = toBase(q!, b.unit!, ing.dimension, ing.density);
      if (usableBase.gt(purchasedBase)) errors.push('Usable quantity cannot be more than the purchased quantity');
    } catch (e) {
      errors.push(
        `Purchase unit "${UNITS[b.unit!].label}" is not compatible with an ingredient measured in ${BASE_UNIT[ing.dimension]}. ` +
          `Use a matching unit, add a density, or buy as packet/piece and enter the usable quantity.`,
      );
    }
  }
  return errors;
}

/* ------------------------------------------------------------------ */
/* Ingredient unit cost                                                */
/* ------------------------------------------------------------------ */

export function usableBaseQty(b: PurchaseBatch, ing: Pick<Ingredient, 'dimension' | 'density'>): Decimal {
  return toBase(new Decimal(b.usableQuantity), b.usableUnit, ing.dimension, ing.density);
}

/** ₹ per base unit (g / ml / piece / packet) for one purchase batch. */
export function batchUnitCost(b: PurchaseBatch, ing: Pick<Ingredient, 'dimension' | 'density'>): Decimal {
  const qty = usableBaseQty(b, ing);
  if (qty.lte(0)) throw new UnitError('Usable quantity must be greater than zero');
  return new Decimal(b.price).div(qty);
}

/** Oldest → newest. */
export function sortBatches<T extends Pick<PurchaseBatch, 'purchaseDate' | 'createdAt'>>(batches: T[]): T[] {
  return [...batches].sort((a, b) =>
    a.purchaseDate === b.purchaseDate ? a.createdAt - b.createdAt : a.purchaseDate < b.purchaseDate ? -1 : 1,
  );
}

export interface UnitCostResult {
  cost: Decimal | null; // ₹ per base unit
  method: 'wac' | 'latest';
  batchesUsed: number;
  latest: PurchaseBatch | null;
  latestCost: Decimal | null;
  previousCost: Decimal | null;
  error?: string;
}

/**
 * Current cost per base unit.
 *  - wac: weighted average purchase cost = Σ price ÷ Σ usable quantity
 *         over all purchases (window 0) or the last N purchases.
 *  - latest: cost of the most recent purchase.
 * Returns cost=null when there are no purchases — missing prices are NEVER assumed.
 */
export function ingredientUnitCost(
  ing: Pick<Ingredient, 'dimension' | 'density'>,
  batches: PurchaseBatch[],
  settings: Pick<Settings, 'costingMethod' | 'wacWindow'>,
): UnitCostResult {
  const sorted = sortBatches(batches);
  const base: UnitCostResult = {
    cost: null,
    method: settings.costingMethod,
    batchesUsed: 0,
    latest: sorted[sorted.length - 1] ?? null,
    latestCost: null,
    previousCost: null,
  };
  if (!sorted.length) return { ...base, error: 'No purchase recorded' };
  try {
    base.latestCost = batchUnitCost(sorted[sorted.length - 1], ing);
    if (sorted.length > 1) base.previousCost = batchUnitCost(sorted[sorted.length - 2], ing);
    if (settings.costingMethod === 'latest') return { ...base, cost: base.latestCost, batchesUsed: 1 };
    const used = settings.wacWindow > 0 ? sorted.slice(-settings.wacWindow) : sorted;
    let totalPrice = ZERO;
    let totalQty = ZERO;
    for (const b of used) {
      totalPrice = totalPrice.add(new Decimal(b.price));
      totalQty = totalQty.add(usableBaseQty(b, ing));
    }
    if (totalQty.lte(0)) return { ...base, error: 'Usable quantity is zero' };
    return { ...base, cost: totalPrice.div(totalQty), batchesUsed: used.length };
  } catch (e) {
    return { ...base, cost: null, error: (e as Error).message };
  }
}

/** Percentage change from previous to new (null if previous missing/zero). */
export function changePct(prev: Decimal | null, next: Decimal | null): Decimal | null {
  if (!prev || !next || prev.isZero()) return null;
  return next.sub(prev).div(prev).mul(100);
}

/* ------------------------------------------------------------------ */
/* Recipe costing                                                      */
/* ------------------------------------------------------------------ */

export interface CostContext {
  ingredients: Map<string, Ingredient>;
  unitCosts: Map<string, UnitCostResult>;
}

export interface LineResult {
  id: string;
  name: string;
  quantity: string;
  unit: string;
  unitCost: Decimal | null; // ₹ per base unit, or per item for manual lines
  baseUnit: string;
  cost: Decimal | null;
  warning?: string;
}

export interface RecipeCosting {
  complete: boolean;
  warnings: string[];
  servings: Decimal;
  lines: LineResult[];
  packaging: LineResult[];
  consumables: LineResult[];
  batchIngredientCost: Decimal; // whole recipe yield
  ingredientCost: Decimal; // per serving
  wastageCost: Decimal; // per serving
  foodCost: Decimal; // per serving = ingredients + wastage
  packagingCost: Decimal; // per serving
  consumablesCost: Decimal; // per serving
  totalCost: Decimal; // total direct serving cost
}

function inventoryLineCost(
  ingredientId: string | undefined,
  quantity: string,
  unit: Unit | undefined,
  ctx: CostContext,
  fallbackName: string,
): LineResult {
  const ing = ingredientId ? ctx.ingredients.get(ingredientId) : undefined;
  const res: LineResult = {
    id: '',
    name: ing?.name ?? fallbackName ?? 'Unknown item',
    quantity,
    unit: unit ?? '',
    unitCost: null,
    baseUnit: ing ? BASE_UNIT[ing.dimension] : '',
    cost: null,
  };
  if (!ing) return { ...res, warning: 'Ingredient not found (deleted?)' };
  const q = parseDec(quantity);
  if (!q || q.isNeg()) return { ...res, warning: 'Invalid quantity' };
  if (!unit) return { ...res, warning: 'Unit missing' };
  const uc = ctx.unitCosts.get(ing.id);
  if (!uc || !uc.cost) return { ...res, warning: `No purchase cost for ${ing.name}${uc?.error ? ` (${uc.error})` : ''}` };
  try {
    const base = toBase(q, unit, ing.dimension, ing.density);
    return { ...res, unitCost: uc.cost, cost: uc.cost.mul(base) };
  } catch (e) {
    return { ...res, unitCost: uc.cost, warning: (e as Error).message };
  }
}

function costLine(l: CostLine, ctx: CostContext): LineResult {
  if (l.ingredientId) {
    const r = inventoryLineCost(l.ingredientId, l.quantity, l.unit, ctx, l.name);
    return { ...r, id: l.id, name: l.name || r.name };
  }
  const res: LineResult = { id: l.id, name: l.name || 'Item', quantity: l.quantity, unit: 'item', unitCost: null, baseUnit: 'item', cost: null };
  const q = parseDec(l.quantity);
  const c = parseDec(l.manualUnitCost);
  if (!q || q.isNeg()) return { ...res, warning: 'Invalid quantity' };
  if (!c || c.isNeg()) return { ...res, warning: `No cost entered for ${res.name}` };
  return { ...res, unitCost: c, cost: c.mul(q) };
}

function sum(lines: LineResult[]): Decimal {
  return lines.reduce((a, l) => (l.cost ? a.add(l.cost) : a), ZERO);
}

export function costRecipe(r: Recipe, ctx: CostContext): RecipeCosting {
  const warnings: string[] = [];
  let servings = parseDec(r.servings);
  if (!servings || servings.lte(0)) {
    warnings.push('Number of servings must be greater than zero');
    servings = new Decimal(1);
  }
  const lines = r.lines.map((l) => ({ ...inventoryLineCost(l.ingredientId, l.quantity, l.unit, ctx, 'Unknown'), id: l.id }));
  const packaging = r.packaging.map((l) => costLine(l, ctx));
  const consumables = r.consumables.map((l) => costLine(l, ctx));
  if (!lines.length) warnings.push('Recipe has no ingredients');
  for (const l of [...lines, ...packaging, ...consumables]) if (l.warning) warnings.push(`${l.name}: ${l.warning}`);

  const batchIngredientCost = sum(lines);
  const ingredientCost = batchIngredientCost.div(servings);
  const packagingCost = sum(packaging);
  const consumablesCost = sum(consumables);

  let wastageCost = ZERO;
  const wv = parseDec(r.wastageValue || '0');
  if (!wv || wv.isNeg()) warnings.push('Wastage must be zero or a positive number');
  else if (r.wastageType === 'percent') {
    if (wv.gte(100)) warnings.push('Wastage percentage must be below 100%');
    else wastageCost = ingredientCost.mul(wv).div(100);
  } else wastageCost = wv;

  const foodCost = ingredientCost.add(wastageCost);
  const totalCost = foodCost.add(packagingCost).add(consumablesCost);
  return {
    complete: warnings.length === 0,
    warnings,
    servings,
    lines,
    packaging,
    consumables,
    batchIngredientCost,
    ingredientCost,
    wastageCost,
    foodCost,
    packagingCost,
    consumablesCost,
    totalCost,
  };
}

/* ------------------------------------------------------------------ */
/* Pricing                                                             */
/* ------------------------------------------------------------------ */

export interface ProfitResult {
  sellingPrice: Decimal;
  grossProfit: Decimal;
  grossMargin: Decimal | null; // % of selling price
  foodCostPct: Decimal | null; // food cost / selling price
  markup: Decimal | null; // gross profit / cost — NOT the same as margin
}

export function profit(sellingPrice: Decimal, totalCost: Decimal, foodCost: Decimal): ProfitResult {
  const gp = sellingPrice.sub(totalCost);
  const sp = sellingPrice.gt(0);
  return {
    sellingPrice,
    grossProfit: gp,
    grossMargin: sp ? gp.div(sellingPrice).mul(100) : null,
    foodCostPct: sp ? foodCost.div(sellingPrice).mul(100) : null,
    markup: totalCost.gt(0) ? gp.div(totalCost).mul(100) : null,
  };
}

/** Suggested price = cost / (1 − margin). Margin given in percent, 0 ≤ m < 100. */
export function suggestedPrice(totalCost: Decimal, marginPct: Decimal): Decimal {
  if (marginPct.isNeg() || marginPct.gte(100)) throw new RangeError('Target margin must be between 0% and 99.99%');
  return totalCost.div(new Decimal(1).sub(marginPct.div(100)));
}

/** Round UP to a practical price point so the margin never falls below target. */
export function roundPrice(price: Decimal, mode: 'none' | 'end9' | 'up5' | 'up10'): Decimal {
  switch (mode) {
    case 'end9': // 72.3 → 79, 79 → 79, 80 → 89, 101 → 109
      return price.add(1).div(10).ceil().mul(10).sub(1);
    case 'up5':
      return price.div(5).ceil().mul(5);
    case 'up10':
      return price.div(10).ceil().mul(10);
    default:
      return price.toDecimalPlaces(2, Decimal.ROUND_UP);
  }
}

export const MARGIN_OPTIONS = [40, 45, 50, 55, 60, 65];

export interface MarginRow {
  target: number;
  exactPrice: Decimal;
  roundedPrice: Decimal;
  grossProfit: Decimal; // at rounded price
  actualMargin: Decimal; // at rounded price
}

export function marginTable(totalCost: Decimal, mode: 'none' | 'end9' | 'up5' | 'up10', targets = MARGIN_OPTIONS): MarginRow[] {
  return targets.map((t) => {
    const exact = suggestedPrice(totalCost, new Decimal(t));
    const rounded = roundPrice(exact, mode);
    const gp = rounded.sub(totalCost);
    return {
      target: t,
      exactPrice: exact,
      roundedPrice: rounded,
      grossProfit: gp,
      actualMargin: rounded.gt(0) ? gp.div(rounded).mul(100) : ZERO,
    };
  });
}

export const ROUNDING_LABEL: Record<string, string> = {
  none: 'No rounding (to paise)',
  end9: 'Price ending in 9 (₹79, ₹89, ₹99…)',
  up5: 'Up to nearest ₹5',
  up10: 'Up to nearest ₹10',
};

/* ------------------------------------------------------------------ */
/* Per-bowl normalisation                                              */
/* ------------------------------------------------------------------ */

/**
 * Recipes are always entered per bowl (1 serving). Older recipes saved with
 * N servings are converted by dividing ingredient quantities by N, which keeps
 * the cost per bowl identical. Packaging/consumables were already per serving.
 */
export function toPerBowl<T extends Pick<Recipe, 'servings' | 'lines'>>(r: T): T {
  const n = parseDec(r.servings);
  if (!n || n.lte(0) || n.eq(1)) return { ...r, servings: '1' };
  return {
    ...r,
    servings: '1',
    lines: r.lines.map((l) => {
      const q = parseDec(l.quantity);
      return q ? { ...l, quantity: q.div(n).toDecimalPlaces(6).toString() } : l;
    }),
  };
}
