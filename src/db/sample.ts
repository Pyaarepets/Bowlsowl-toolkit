import { db } from './db';
import { addPurchase, saveIngredient, saveRecipe } from './repo';
import type { Dimension, Ingredient, Nutrition, Recipe, Unit } from '../types';

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

interface S {
  name: string;
  category: string;
  dimension: Dimension;
  price: string;
  qty: string;
  unit: Unit;
  usable?: string;
  usableUnit?: Unit;
  history?: { price: string; days: number }[];
  nutrition?: Nutrition;
}

const SAMPLE_SUPPLIER = 'Local supplier';
const SAMPLE: S[] = [
  { name: 'Rolled Oats', category: 'Grains', dimension: 'mass', price: '200', qty: '1', unit: 'kg', history: [{ price: '185', days: 40 }], nutrition: { per: '100', energy: '389', protein: '13', carbs: '67', sugar: '1', fat: '7', fiber: '10' } },
  { name: 'Milk', category: 'Dairy', dimension: 'volume', price: '70', qty: '1', unit: 'l', history: [{ price: '66', days: 30 }], nutrition: { per: '100', energy: '58', protein: '3.1', carbs: '4.7', sugar: '4.7', fat: '3', fiber: '0' } },
  { name: 'Peanut Butter', category: 'Spreads', dimension: 'mass', price: '250', qty: '340', unit: 'g', nutrition: { per: '100', energy: '600', protein: '25', carbs: '20', sugar: '6', fat: '50', fiber: '6' } },
  { name: 'Chia Seeds', category: 'Seeds', dimension: 'mass', price: '180', qty: '250', unit: 'g', nutrition: { per: '100', energy: '486', protein: '17', carbs: '42', sugar: '0', fat: '31', fiber: '34' } },
  { name: 'Almonds', category: 'Nuts', dimension: 'mass', price: '300', qty: '500', unit: 'g', history: [{ price: '320', days: 25 }], nutrition: { per: '100', energy: '579', protein: '21', carbs: '22', sugar: '4.4', fat: '50', fiber: '12.5' } },
  { name: 'Banana', category: 'Fruits', dimension: 'mass', price: '60', qty: '1', unit: 'kg', usable: '650', usableUnit: 'g', nutrition: { per: '100', energy: '89', protein: '1.1', carbs: '23', sugar: '12', fat: '0.3', fiber: '2.6' } },
  { name: 'Bowl 500 ml', category: 'Packaging', dimension: 'piece', price: '600', qty: '100', unit: 'piece' },
  { name: 'Bowl Lid', category: 'Packaging', dimension: 'piece', price: '200', qty: '100', unit: 'piece' },
  { name: 'Wooden Spoon', category: 'Packaging', dimension: 'piece', price: '150', qty: '100', unit: 'piece' },
  { name: 'Tissue', category: 'Packaging', dimension: 'piece', price: '60', qty: '100', unit: 'piece' },
  { name: 'Brand Sticker', category: 'Packaging', dimension: 'piece', price: '250', qty: '500', unit: 'piece' },
  { name: 'Carry Bag', category: 'Packaging', dimension: 'piece', price: '100', qty: '50', unit: 'piece' },
];

export async function loadSampleData() {
  if ((await db.ingredients.count()) > 0) throw new Error('Sample data can only be loaded into an empty database');
  const ids: Record<string, string> = {};
  for (const s of SAMPLE) {
    const usableUnit = s.usableUnit ?? s.unit;
    const hist = s.history ?? [];
    const first = hist[0];
    ids[s.name] = await saveIngredient(
      { name: s.name, category: s.category, dimension: s.dimension, supplier: SAMPLE_SUPPLIER, nutrition: s.nutrition, sample: true },
      first
        ? { purchaseDate: daysAgo(first.days), price: first.price, quantity: s.qty, unit: s.unit, usableQuantity: s.usable ?? s.qty, usableUnit }
        : { purchaseDate: daysAgo(3), price: s.price, quantity: s.qty, unit: s.unit, usableQuantity: s.usable ?? s.qty, usableUnit },
    );
    if (first)
      await addPurchase({
        ingredientId: ids[s.name],
        purchaseDate: daysAgo(3),
        price: s.price,
        quantity: s.qty,
        unit: s.unit,
        usableQuantity: s.usable ?? s.qty,
        usableUnit,
      });
  }
  const pack = (name: string) => ({ id: crypto.randomUUID(), name, ingredientId: ids[name], quantity: '1', unit: 'piece' as Unit });
  await saveRecipe({
    sample: true,
    productName: 'Classic PB Overnight Oats',
    category: 'Overnight Oats',
    variant: 'Regular',
    servingSize: '320 g bowl',
    servings: '1',
    sellingPrice: '99',
    targetMargin: '55',
    rounding: 'end9',
    wastageType: 'percent',
    wastageValue: '5',
    lines: [
      { id: crypto.randomUUID(), ingredientId: ids['Rolled Oats'], quantity: '40', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Milk'], quantity: '180', unit: 'ml' },
      { id: crypto.randomUUID(), ingredientId: ids['Peanut Butter'], quantity: '15', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Chia Seeds'], quantity: '10', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Almonds'], quantity: '10', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Banana'], quantity: '50', unit: 'g' },
    ],
    packaging: ['Bowl 500 ml', 'Bowl Lid', 'Wooden Spoon', 'Tissue', 'Brand Sticker'].map(pack),
    consumables: [{ id: crypto.randomUUID(), name: 'Gloves & cling film', quantity: '1', manualUnitCost: '0.50' }],
  });
  await saveRecipe({
    sample: true,
    productName: 'Chocolate Banana Oats',
    category: 'Overnight Oats',
    variant: 'Regular',
    servingSize: '300 g bowl',
    servings: '1',
    sellingPrice: '119',
    targetMargin: '55',
    rounding: 'end9',
    wastageType: 'amount',
    wastageValue: '1',
    lines: [
      { id: crypto.randomUUID(), ingredientId: ids['Rolled Oats'], quantity: '40', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Milk'], quantity: '175', unit: 'ml' },
      { id: crypto.randomUUID(), ingredientId: ids['Banana'], quantity: '60', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Chia Seeds'], quantity: '7.5', unit: 'g' },
    ],
    packaging: ['Bowl 500 ml', 'Bowl Lid', 'Wooden Spoon', 'Carry Bag'].map(pack),
    consumables: [],
  });
}

const SAMPLE_RECIPES = ['Classic PB Overnight Oats', 'Chocolate Banana Oats'];

/**
 * Find sample records. Newer sample data carries `sample: true`; older sample data (loaded before
 * that flag existed) is recognised by its exact sample name + "Local supplier", and sample recipes
 * only if every ingredient they use is itself sample data – so the owner's own data is never matched.
 */
export function findSampleData(ingredients: Ingredient[], recipes: Recipe[]) {
  const names = new Set(SAMPLE.map((s) => s.name));
  const ings = ingredients.filter((i) => i.sample || (names.has(i.name) && i.supplier === SAMPLE_SUPPLIER));
  const ingIds = new Set(ings.map((i) => i.id));
  const recs = recipes.filter(
    (r) =>
      r.sample ||
      (SAMPLE_RECIPES.includes(r.productName) &&
        [...r.lines, ...r.packaging, ...r.consumables].every((l) => !l.ingredientId || ingIds.has(l.ingredientId))),
  );
  return { ingredients: ings, recipes: recs };
}

/** Remove sample data. Sample ingredients still used by the owner's own recipes are kept. */
export async function removeSampleData(): Promise<{ recipes: number; ingredients: number; kept: string[] }> {
  return db.transaction('rw', [db.ingredients, db.purchases, db.recipes, db.snapshots, db.stock], async () => {
    const found = findSampleData(await db.ingredients.toArray(), await db.recipes.toArray());
    const removeRecipeIds = new Set(found.recipes.map((r) => r.id));
    for (const id of removeRecipeIds) {
      await db.snapshots.where('recipeId').equals(id).delete();
      await db.recipes.delete(id);
    }
    const remaining = (await db.recipes.toArray()).filter((r) => !removeRecipeIds.has(r.id));
    const used = new Set(remaining.flatMap((r) => [...r.lines, ...r.packaging, ...r.consumables].map((l) => l.ingredientId).filter(Boolean)));
    const kept: string[] = [];
    let ingredients = 0;
    for (const i of found.ingredients) {
      if (used.has(i.id)) {
        kept.push(i.name);
        continue;
      }
      await db.purchases.where('ingredientId').equals(i.id).delete();
      await db.stock.where('ingredientId').equals(i.id).delete();
      await db.ingredients.delete(i.id);
      ingredients++;
    }
    return { recipes: removeRecipeIds.size, ingredients, kept };
  });
}
