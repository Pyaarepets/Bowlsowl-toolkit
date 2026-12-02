import { db, uid } from './db';
import { costRecipe, directUnit, fillUsable, ingredientUnitCost, purchasePack, toPerBowl, validateBatch, type CostContext, type UnitCostResult } from '../lib/costing';
import { isCompatible, isCustom, unitDef, unitLabel } from '../lib/units';
import { parseDec } from '../lib/decimal';
import { DEFAULT_SETTINGS } from '../types';
import { cleanNutrition, validateNutrition } from '../lib/nutrition';
import type { CostSnapshot, Ingredient, PurchaseBatch, Recipe, Settings, StockMove } from '../types';

export class ValidationError extends Error {
  constructor(public errors: string[]) {
    super(errors.join('\n'));
  }
}

export async function getSettings(): Promise<Settings> {
  return (await db.settings.get('app')) ?? DEFAULT_SETTINGS;
}

export async function saveSettings(s: Partial<Settings>) {
  const cur = await getSettings();
  await db.settings.put({ ...DEFAULT_SETTINGS, ...cur, ...s, id: 'app' });
  if ('costingMethod' in s || 'wacWindow' in s) await snapshotAllIfChanged('price-change');
}

/* ---------------- Ingredients ---------------- */

export function validateIngredient(i: Partial<Ingredient>): string[] {
  const e: string[] = [];
  if (!i.name?.trim()) e.push('Ingredient name is required');
  if (!i.category?.trim()) e.push('Category is required');
  if (!i.dimension) e.push('Choose how the ingredient is measured');
  if (i.density !== undefined && i.density !== '') {
    const d = Number(i.density);
    if (!(d > 0)) e.push('Density must be a positive number (grams per ml)');
  }
  if (i.dimension) e.push(...validateNutrition(i.nutrition, i.dimension));
  if (i.minStock !== undefined && i.minStock !== '') {
    const m = parseDec(i.minStock);
    if (!m || m.isNeg()) e.push('Minimum stock must be zero or a positive number');
  }
  const seen = new Set<string>();
  for (const p of i.packs ?? []) {
    const name = unitLabel(p.unit, i);
    if (isCustom(p.unit) && !p.unit.slice(2).trim()) e.push('Custom unit needs a name');
    else if (!isCustom(p.unit) && !unitDef(p.unit)) e.push(`Unknown unit "${p.unit}"`);
    if (seen.has(p.unit)) e.push(`"${name}" is defined twice`);
    seen.add(p.unit);
    const c = parseDec(p.contains);
    if (!c || c.lte(0)) e.push(`Enter how much one ${name} contains`);
    else if (i.dimension && !isCompatible(p.containsUnit, i.dimension, i.density)) e.push(`1 ${name} must be given in ${i.dimension === 'mass' ? 'g or kg' : i.dimension === 'volume' ? 'ml or litre' : i.dimension === 'piece' ? 'pieces' : 'packets'}`);
    if (i.dimension && unitDef(p.unit) && isCompatible(p.unit, i.dimension, i.density)) e.push(`"${name}" already measures this ingredient – no pack size needed`);
  }
  return e;
}

export async function saveIngredient(
  data: Omit<Ingredient, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  firstPurchase?: Omit<PurchaseBatch, 'id' | 'ingredientId' | 'createdAt'>,
): Promise<string> {
  const errors = validateIngredient(data);
  const name = data.name.trim();
  const dup = await db.ingredients.filter((x) => x.name.trim().toLowerCase() === name.toLowerCase() && x.id !== data.id).first();
  if (dup) errors.push(`An ingredient named "${dup.name}" already exists`);
  if (firstPurchase) errors.push(...validateBatch(firstPurchase, data));
  const now = Date.now();
  if (data.id) {
    const existing = await db.ingredients.get(data.id);
    if (!existing) errors.push('Ingredient not found');
    else if (existing.dimension !== data.dimension || (existing.density ?? '') !== (data.density ?? '')) {
      // Re-validate all existing purchases against the new measurement basis.
      const batches = await db.purchases.where('ingredientId').equals(data.id).toArray();
      for (const b of batches) {
        const be = validateBatch(b, data);
        if (be.length) {
          errors.push(`Cannot change measurement: purchase on ${b.purchaseDate} would become invalid (${be[0]})`);
          break;
        }
      }
    }
  }
  if (errors.length) throw new ValidationError(errors);

  const id = data.id ?? uid();
  await db.transaction('rw', db.ingredients, db.purchases, async () => {
    const existing = data.id ? await db.ingredients.get(data.id) : undefined;
    await db.ingredients.put({
      ...data,
      packs: rememberPack(data.packs, firstPurchase, data),
      minStock: data.minStock || undefined,
      name,
      category: data.category.trim(),
      density: data.density || undefined,
      nutrition: cleanNutrition(data.nutrition),
      id,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    if (firstPurchase) await db.purchases.add({ ...withPack(fillUsable(firstPurchase, data), data), id: uid(), ingredientId: id, createdAt: now });
  });
  await snapshotRecipesUsing(id);
  return id;
}

export async function recipesUsing(ingredientId: string): Promise<Recipe[]> {
  return db.recipes
    .filter(
      (r) =>
        r.lines.some((l) => l.ingredientId === ingredientId) ||
        r.packaging.some((l) => l.ingredientId === ingredientId) ||
        r.consumables.some((l) => l.ingredientId === ingredientId),
    )
    .toArray();
}

export async function deleteIngredient(id: string) {
  const used = await recipesUsing(id);
  if (used.length)
    throw new ValidationError([`Used in recipe(s): ${used.map((r) => r.productName).join(', ')}. Remove it from those recipes first.`]);
  await db.transaction('rw', db.ingredients, db.purchases, db.stock, async () => {
    await db.purchases.where('ingredientId').equals(id).delete();
    await db.stock.where('ingredientId').equals(id).delete();
    await db.ingredients.delete(id);
  });
}

/* ---------------- Purchases ---------------- */

type PackInput = Pick<PurchaseBatch, 'unit' | 'contains' | 'containsUnit'> & Partial<PurchaseBatch>;

/** Keep the pack size used on a purchase on the record itself (history), e.g. 1 packet = 25 piece. */
function withPack<T extends Partial<PurchaseBatch>>(b: T, ing: Pick<Ingredient, 'dimension' | 'density' | 'packs'>): T {
  if (!b.unit || directUnit(b.unit, ing)) return { ...b, contains: undefined, containsUnit: undefined };
  const p = purchasePack(b, ing);
  return p ? { ...b, contains: p.contains.toString(), containsUnit: p.unit } : b;
}

/** Remember "1 packet contains 25 piece" on the ingredient so the next purchase / recipe fills it in. */
function rememberPack(packs: Ingredient['packs'], b: Partial<PackInput> | undefined, ing: Pick<Ingredient, 'dimension' | 'density'>): Ingredient['packs'] {
  const list = [...(packs ?? [])];
  if (!b?.unit || !b.contains || !b.containsUnit || directUnit(b.unit, ing)) return list.length ? list : undefined;
  const c = parseDec(b.contains);
  if (!c || c.lte(0) || !isCompatible(b.containsUnit, ing.dimension, ing.density)) return list.length ? list : undefined;
  const at = list.findIndex((p) => p.unit === b.unit);
  const next = { ...(at >= 0 ? list[at] : {}), unit: b.unit, contains: c.toString(), containsUnit: b.containsUnit };
  if (at >= 0) list[at] = next;
  else list.push(next);
  return list;
}

async function savePack(ing: Ingredient, b: Partial<PackInput>) {
  const packs = rememberPack(ing.packs, b, ing);
  if (JSON.stringify(packs ?? []) !== JSON.stringify(ing.packs ?? [])) await db.ingredients.update(ing.id, { packs, updatedAt: Date.now() });
}

export async function addPurchase(b: Omit<PurchaseBatch, 'id' | 'createdAt'>): Promise<string> {
  const ing = await db.ingredients.get(b.ingredientId);
  if (!ing) throw new ValidationError(['Ingredient not found']);
  const errors = validateBatch(b, ing);
  if (errors.length) throw new ValidationError(errors);
  const id = uid();
  await db.purchases.add({ ...withPack(fillUsable(b, ing), ing), id, createdAt: Date.now() });
  await savePack(ing, b);
  await snapshotRecipesUsing(b.ingredientId);
  return id;
}

/** Explicit correction of a purchase record (typo fix). New prices should be added as new purchases. */
export async function updatePurchase(b: PurchaseBatch) {
  const ing = await db.ingredients.get(b.ingredientId);
  if (!ing) throw new ValidationError(['Ingredient not found']);
  const errors = validateBatch(b, ing);
  if (errors.length) throw new ValidationError(errors);
  await db.purchases.put({ ...withPack(fillUsable(b, ing), ing), updatedAt: Date.now() });
  await savePack(ing, b);
  await snapshotRecipesUsing(b.ingredientId);
}

export async function deletePurchase(id: string) {
  const b = await db.purchases.get(id);
  if (!b) return;
  await db.purchases.delete(id);
  await snapshotRecipesUsing(b.ingredientId);
}

/* ---------------- Costing context ---------------- */

export async function loadCostContext(settings?: Settings): Promise<CostContext> {
  const s = settings ?? (await getSettings());
  const [ings, batches] = await Promise.all([db.ingredients.toArray(), db.purchases.toArray()]);
  return buildCostContext(ings, batches, s);
}

export function buildCostContext(ings: Ingredient[], batches: PurchaseBatch[], s: Settings): CostContext {
  const byIng = new Map<string, PurchaseBatch[]>();
  for (const b of batches) {
    const arr = byIng.get(b.ingredientId) ?? [];
    arr.push(b);
    byIng.set(b.ingredientId, arr);
  }
  const ingredients = new Map(ings.map((i) => [i.id, i]));
  const unitCosts = new Map<string, UnitCostResult>();
  for (const i of ings) unitCosts.set(i.id, ingredientUnitCost(i, byIng.get(i.id) ?? [], s));
  return { ingredients, unitCosts };
}

/* ---------------- Recipes ---------------- */

export function validateRecipe(r: Partial<Recipe>): string[] {
  const e: string[] = [];
  if (!r.productName?.trim()) e.push('Product name is required');
  if (!r.category?.trim()) e.push('Product category is required');
  if (r.sellingPrice && !(Number(r.sellingPrice) >= 0)) e.push('Selling price cannot be negative');
  if (r.targetMargin && !(Number(r.targetMargin) >= 0 && Number(r.targetMargin) < 100)) e.push('Target margin must be between 0 and 99.99%');
  const wv = Number(r.wastageValue || 0);
  if (!(wv >= 0)) e.push('Wastage cannot be negative');
  if (r.wastageType === 'percent' && wv >= 100) e.push('Wastage percentage must be below 100%');
  (r.lines ?? []).forEach((l, i) => {
    if (!l.ingredientId) e.push(`Ingredient row ${i + 1}: choose an ingredient`);
    if (!(Number(l.quantity) > 0)) e.push(`Ingredient row ${i + 1}: quantity must be greater than zero`);
  });
  [...(r.packaging ?? []), ...(r.consumables ?? [])].forEach((l) => {
    if (!l.name?.trim() && !l.ingredientId) e.push('Packaging/consumable rows need a name or linked item');
    if (!(Number(l.quantity) > 0)) e.push(`${l.name || 'Packaging row'}: quantity must be greater than zero`);
    if (!l.ingredientId && !(Number(l.manualUnitCost) >= 0 && l.manualUnitCost !== '' && l.manualUnitCost !== undefined))
      e.push(`${l.name || 'Packaging row'}: enter a cost per item or link it to inventory`);
  });
  return e;
}

export async function saveRecipe(input: Omit<Recipe, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<string> {
  const r = toPerBowl(input);
  const errors = validateRecipe(r);
  if (errors.length) throw new ValidationError(errors);
  const now = Date.now();
  const id = r.id ?? uid();
  const existing = r.id ? await db.recipes.get(r.id) : undefined;
  const rec: Recipe = {
    ...r,
    productName: r.productName.trim(),
    category: r.category.trim(),
    id,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await db.recipes.put(rec);
  await takeSnapshot(rec, 'saved');
  return id;
}

export async function deleteRecipe(id: string) {
  await db.transaction('rw', db.recipes, db.snapshots, async () => {
    await db.snapshots.where('recipeId').equals(id).delete();
    await db.recipes.delete(id);
  });
}

export async function duplicateRecipe(id: string): Promise<string> {
  const r = await db.recipes.get(id);
  if (!r) throw new ValidationError(['Recipe not found']);
  const { id: _old, createdAt: _c, updatedAt: _u, ...rest } = r;
  return saveRecipe({ ...rest, productName: `${r.productName} (copy)` });
}

/* ---------------- Snapshots ---------------- */

export async function takeSnapshot(r: Recipe, reason: CostSnapshot['reason'], ctx?: CostContext): Promise<CostSnapshot> {
  const c = costRecipe(r, ctx ?? (await loadCostContext()));
  const snap: CostSnapshot = {
    id: uid(),
    recipeId: r.id,
    createdAt: Date.now(),
    reason,
    complete: c.complete,
    ingredientCost: c.ingredientCost.toString(),
    packagingCost: c.packagingCost.toString(),
    consumablesCost: c.consumablesCost.toString(),
    wastageCost: c.wastageCost.toString(),
    totalCost: c.totalCost.toString(),
    sellingPrice: r.sellingPrice,
    lines: [...c.lines, ...c.packaging, ...c.consumables].map((l) => ({
      name: l.name,
      quantity: l.quantity,
      unit: l.unit,
      cost: l.cost ? l.cost.toString() : null,
    })),
  };
  await db.snapshots.add(snap);
  return snap;
}

async function snapshotIfChanged(r: Recipe, reason: CostSnapshot['reason'], ctx: CostContext) {
  const last = await db.snapshots.where('recipeId').equals(r.id).sortBy('createdAt');
  const prev = last[last.length - 1];
  const c = costRecipe(r, ctx);
  if (prev && prev.totalCost === c.totalCost.toString() && prev.complete === c.complete) return;
  await takeSnapshot(r, reason, ctx);
}

/** Called after any price change: costs are live, but a history point is kept. */
export async function snapshotRecipesUsing(ingredientId: string) {
  const recipes = await recipesUsing(ingredientId);
  if (!recipes.length) return;
  const ctx = await loadCostContext();
  for (const r of recipes) await snapshotIfChanged(r, 'price-change', ctx);
}

export async function snapshotAllIfChanged(reason: CostSnapshot['reason']) {
  const ctx = await loadCostContext();
  for (const r of await db.recipes.toArray()) await snapshotIfChanged(r, reason, ctx);
}

/* ---------------- Backup ---------------- */

export interface Backup {
  app: 'bowlsoul-costing';
  version: 1;
  exportedAt: string;
  ingredients: Ingredient[];
  purchases: PurchaseBatch[];
  recipes: Recipe[];
  snapshots: CostSnapshot[];
  settings: Settings[];
  /** Inventory movements (added later – older backups have none). */
  stock?: StockMove[];
}

export async function exportBackup(): Promise<Backup> {
  const [ingredients, purchases, recipes, snapshots, settings, stock] = await Promise.all([
    db.ingredients.toArray(),
    db.purchases.toArray(),
    db.recipes.toArray(),
    db.snapshots.toArray(),
    db.settings.toArray(),
    db.stock.toArray(),
  ]);
  return { app: 'bowlsoul-costing', version: 1, exportedAt: new Date().toISOString(), ingredients, purchases, recipes, snapshots, settings, stock };
}

export async function importBackup(data: unknown) {
  const b = data as Backup;
  if (!b || b.app !== 'bowlsoul-costing' || !Array.isArray(b.ingredients) || !Array.isArray(b.purchases) || !Array.isArray(b.recipes))
    throw new ValidationError(['This file is not a Bowl Sowl backup']);
  await db.transaction('rw', [db.ingredients, db.purchases, db.recipes, db.snapshots, db.settings, db.stock], async () => {
    await Promise.all([db.ingredients.clear(), db.purchases.clear(), db.recipes.clear(), db.snapshots.clear(), db.settings.clear(), db.stock.clear()]);
    await db.stock.bulkAdd(b.stock ?? []);
    await db.ingredients.bulkAdd(b.ingredients);
    await db.purchases.bulkAdd(b.purchases);
    await db.recipes.bulkAdd(b.recipes.map((r) => toPerBowl(r)));
    await db.snapshots.bulkAdd(b.snapshots ?? []);
    if (b.settings?.length) await db.settings.bulkAdd(b.settings);
  });
}

export async function clearAll() {
  await db.transaction('rw', [db.ingredients, db.purchases, db.recipes, db.snapshots, db.settings, db.stock], async () => {
    await Promise.all([db.ingredients.clear(), db.purchases.clear(), db.recipes.clear(), db.snapshots.clear(), db.settings.clear(), db.stock.clear()]);
  });
}

/** Update pricing-only fields (no cost change, so no snapshot). */
export async function updateRecipePricing(id: string, patch: Pick<Partial<Recipe>, 'sellingPrice' | 'targetMargin' | 'rounding' | 'onMenu'>) {
  if (patch.sellingPrice !== undefined && !(Number(patch.sellingPrice) >= 0)) throw new ValidationError(['Selling price cannot be negative']);
  await db.recipes.update(id, { ...patch, updatedAt: Date.now() });
}

/* ---------------- CSV import ---------------- */

/** Apply a previewed CSV import. New ingredients are created; existing ones only get new purchases / empty fields filled. */
export async function applyImportPlan(plan: import('../lib/csvImport').ImportPlan): Promise<{ ingredients: number; purchases: number }> {
  const now = Date.now();
  const touched: string[] = [];
  let ingredients = 0;
  let purchases = 0;
  await db.transaction('rw', db.ingredients, db.purchases, async () => {
    for (const item of plan.items) {
      let id = item.existingId;
      if (!id) {
        // re-check for a name created since the preview
        const dup = await db.ingredients.filter((x) => x.name.trim().toLowerCase() === item.key).first();
        id = dup?.id;
      }
      if (!id) {
        id = uid();
        await db.ingredients.add({ ...item.data, id, createdAt: now, updatedAt: now });
        ingredients++;
      } else if (item.fill) {
        await db.ingredients.update(id, { ...item.fill, updatedAt: now });
      }
      if (item.purchases.length) {
        await db.purchases.bulkAdd(item.purchases.map((p, n) => ({ ...p, id: uid(), ingredientId: id!, createdAt: now + n })));
        purchases += item.purchases.length;
        touched.push(id);
      }
    }
  });
  for (const id of touched) await snapshotRecipesUsing(id);
  return { ingredients, purchases };
}
