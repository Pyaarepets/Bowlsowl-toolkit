import { db, uid } from './db';
import { costRecipe, fillUsable, ingredientUnitCost, toPerBowl, validateBatch, type CostContext, type UnitCostResult } from '../lib/costing';
import { DEFAULT_SETTINGS } from '../types';
import { cleanNutrition, validateNutrition } from '../lib/nutrition';
import type { CostSnapshot, Ingredient, PurchaseBatch, Recipe, Settings } from '../types';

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
      name,
      category: data.category.trim(),
      density: data.density || undefined,
      nutrition: cleanNutrition(data.nutrition),
      id,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    if (firstPurchase) await db.purchases.add({ ...fillUsable(firstPurchase, data), id: uid(), ingredientId: id, createdAt: now });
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
  await db.transaction('rw', db.ingredients, db.purchases, async () => {
    await db.purchases.where('ingredientId').equals(id).delete();
    await db.ingredients.delete(id);
  });
}

/* ---------------- Purchases ---------------- */

export async function addPurchase(b: Omit<PurchaseBatch, 'id' | 'createdAt'>): Promise<string> {
  const ing = await db.ingredients.get(b.ingredientId);
  if (!ing) throw new ValidationError(['Ingredient not found']);
  const errors = validateBatch(b, ing);
  if (errors.length) throw new ValidationError(errors);
  const id = uid();
  await db.purchases.add({ ...fillUsable(b, ing), id, createdAt: Date.now() });
  await snapshotRecipesUsing(b.ingredientId);
  return id;
}

/** Explicit correction of a purchase record (typo fix). New prices should be added as new purchases. */
export async function updatePurchase(b: PurchaseBatch) {
  const ing = await db.ingredients.get(b.ingredientId);
  if (!ing) throw new ValidationError(['Ingredient not found']);
  const errors = validateBatch(b, ing);
  if (errors.length) throw new ValidationError(errors);
  await db.purchases.put({ ...fillUsable(b, ing), updatedAt: Date.now() });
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
}

export async function exportBackup(): Promise<Backup> {
  const [ingredients, purchases, recipes, snapshots, settings] = await Promise.all([
    db.ingredients.toArray(),
    db.purchases.toArray(),
    db.recipes.toArray(),
    db.snapshots.toArray(),
    db.settings.toArray(),
  ]);
  return { app: 'bowlsoul-costing', version: 1, exportedAt: new Date().toISOString(), ingredients, purchases, recipes, snapshots, settings };
}

export async function importBackup(data: unknown) {
  const b = data as Backup;
  if (!b || b.app !== 'bowlsoul-costing' || !Array.isArray(b.ingredients) || !Array.isArray(b.purchases) || !Array.isArray(b.recipes))
    throw new ValidationError(['This file is not a Bowl Sowl backup']);
  await db.transaction('rw', [db.ingredients, db.purchases, db.recipes, db.snapshots, db.settings], async () => {
    await Promise.all([db.ingredients.clear(), db.purchases.clear(), db.recipes.clear(), db.snapshots.clear(), db.settings.clear()]);
    await db.ingredients.bulkAdd(b.ingredients);
    await db.purchases.bulkAdd(b.purchases);
    await db.recipes.bulkAdd(b.recipes.map((r) => toPerBowl(r)));
    await db.snapshots.bulkAdd(b.snapshots ?? []);
    if (b.settings?.length) await db.settings.bulkAdd(b.settings);
  });
}

export async function clearAll() {
  await db.transaction('rw', [db.ingredients, db.purchases, db.recipes, db.snapshots, db.settings], async () => {
    await Promise.all([db.ingredients.clear(), db.purchases.clear(), db.recipes.clear(), db.snapshots.clear(), db.settings.clear()]);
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
