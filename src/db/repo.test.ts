import 'fake-indexeddb/auto';
import { BowlSoulDB, db, setDb } from './db';
import {
  addPurchase, deleteIngredient, exportBackup, importBackup, loadCostContext, saveIngredient, saveRecipe, saveSettings, clearAll, updatePurchase, ValidationError,
} from './repo';
import { costRecipe } from '../lib/costing';

const NAME = 'bowlsoul-test';

beforeEach(async () => {
  setDb(new BowlSoulDB(NAME));
  await clearAll();
});

async function seed() {
  const oats = await saveIngredient(
    { name: 'Rolled Oats', category: 'Grains', dimension: 'mass' },
    { purchaseDate: '2026-01-01', price: '200', quantity: '1', unit: 'kg', usableQuantity: '1', usableUnit: 'kg' },
  );
  const milk = await saveIngredient(
    { name: 'Milk', category: 'Dairy', dimension: 'volume' },
    { purchaseDate: '2026-01-01', price: '70', quantity: '1', unit: 'l', usableQuantity: '1', usableUnit: 'l' },
  );
  const rid = await saveRecipe({
    productName: 'Oats', category: 'Bowls', servings: '1', wastageType: 'percent', wastageValue: '0', sellingPrice: '99',
    lines: [
      { id: 'a', ingredientId: oats, quantity: '40', unit: 'g' },
      { id: 'b', ingredientId: milk, quantity: '180', unit: 'ml' },
    ],
    packaging: [], consumables: [],
  });
  return { oats, milk, rid };
}

describe('repository', () => {
  it('validates ingredients and purchases', async () => {
    await expect(saveIngredient({ name: '', category: '', dimension: 'mass' })).rejects.toBeInstanceOf(ValidationError);
    await expect(
      saveIngredient({ name: 'X', category: 'Y', dimension: 'mass' }, { purchaseDate: '2026-01-01', price: '-1', quantity: '1', unit: 'kg', usableQuantity: '1', usableUnit: 'kg' }),
    ).rejects.toThrow(/negative/);
    await saveIngredient({ name: 'Dup', category: 'Y', dimension: 'mass' });
    await expect(saveIngredient({ name: 'dup ', category: 'Y', dimension: 'mass' })).rejects.toThrow(/already exists/);
  });

  it('keeps purchase history and recalculates recipes with snapshots', async () => {
    const { oats, rid } = await seed();
    const ctx1 = await loadCostContext();
    const r = (await db.recipes.get(rid))!;
    expect(costRecipe(r, ctx1).totalCost.toString()).toBe('20.6'); // 8 + 12.6

    await addPurchase({ ingredientId: oats, purchaseDate: '2026-02-01', price: '240', quantity: '1', unit: 'kg', usableQuantity: '1', usableUnit: 'kg' });
    const batches = await db.purchases.where('ingredientId').equals(oats).toArray();
    expect(batches.map((b) => b.price).sort()).toEqual(['200', '240']); // old price preserved

    const ctx2 = await loadCostContext();
    expect(ctx2.unitCosts.get(oats)!.cost!.toString()).toBe('0.22'); // weighted avg 440/2000
    expect(costRecipe(r, ctx2).totalCost.toString()).toBe('21.4'); // 8.8 + 12.6

    const snaps = await db.snapshots.where('recipeId').equals(rid).sortBy('createdAt');
    expect(snaps.map((s) => s.totalCost)).toEqual(['20.6', '21.4']);
    expect(snaps[1].reason).toBe('price-change');

    await saveSettings({ costingMethod: 'latest' });
    const ctx3 = await loadCostContext();
    expect(costRecipe(r, ctx3).totalCost.toString()).toBe('22.2'); // 9.6 + 12.6
    const snaps2 = await db.snapshots.where('recipeId').equals(rid).sortBy('createdAt');
    expect(snaps2.map((s) => s.totalCost)).toEqual(['20.6', '21.4', '22.2']); // history retained
  });

  it('rejects invalid purchase corrections', async () => {
    const { oats } = await seed();
    const b = (await db.purchases.where('ingredientId').equals(oats).first())!;
    await expect(updatePurchase({ ...b, usableQuantity: '5', usableUnit: 'kg' })).rejects.toThrow(/more than/);
    await updatePurchase({ ...b, price: '210' });
    expect((await db.purchases.get(b.id))!.price).toBe('210');
  });

  it('saves nutrition and rejects impossible label values', async () => {
    const id = await saveIngredient({ name: 'Chia', category: 'Seeds', dimension: 'mass', nutrition: { per: '100', protein: '17', fiber: '34', fat: '' } });
    expect((await db.ingredients.get(id))!.nutrition).toEqual({ per: '100', protein: '17', fiber: '34' });
    await expect(saveIngredient({ name: 'Bad', category: 'Seeds', dimension: 'mass', nutrition: { per: '100', protein: '170' } })).rejects.toThrow(/cannot be more than/);
  });

  it('prevents deleting an ingredient used in a recipe', async () => {
    const { oats } = await seed();
    await expect(deleteIngredient(oats)).rejects.toThrow(/Used in recipe/);
  });

  it('prevents changing measurement in a way that breaks purchases', async () => {
    const { oats } = await seed();
    await expect(saveIngredient({ id: oats, name: 'Rolled Oats', category: 'Grains', dimension: 'volume' })).rejects.toThrow(/Cannot change measurement/);
  });

  it('persists data after an app restart (new DB connection)', async () => {
    const { rid } = await seed();
    db.close();
    const reopened = new BowlSoulDB(NAME);
    setDb(reopened);
    expect(await reopened.ingredients.count()).toBe(2);
    expect(await reopened.purchases.count()).toBe(2);
    const r = (await reopened.recipes.get(rid))!;
    expect(r.productName).toBe('Oats');
    expect(costRecipe(r, await loadCostContext()).totalCost.toString()).toBe('20.6');
  });

  it('upgrades old multi-serving recipes in the database to per bowl', async () => {
    const OLD = 'bowlsoul-v1-test';
    const Dexie = (await import('dexie')).default;
    const v1 = new Dexie(OLD);
    v1.version(1).stores({ ingredients: 'id, name, category', purchases: 'id, ingredientId, purchaseDate, createdAt', recipes: 'id, productName, category', snapshots: 'id, recipeId, createdAt', settings: 'id' });
    await v1.table('recipes').add({ id: 'r1', productName: 'Family Oats', category: 'Bowls', servings: '4', wastageType: 'percent', wastageValue: '0',
      lines: [{ id: 'a', ingredientId: 'x', quantity: '160', unit: 'g' }, { id: 'b', ingredientId: 'y', quantity: '0.7', unit: 'l' }], packaging: [], consumables: [], createdAt: 0, updatedAt: 0 });
    v1.close();
    const v2 = new BowlSoulDB(OLD);
    const r = (await v2.recipes.get('r1'))!;
    expect(r.servings).toBe('1');
    expect(r.lines.map((l) => l.quantity)).toEqual(['40', '0.175']);
    v2.close();
  });

  it('saving a recipe always stores it per bowl', async () => {
    const { oats } = await seed();
    const id = await saveRecipe({ productName: 'Old style', category: 'Bowls', servings: '2', wastageType: 'percent', wastageValue: '0',
      lines: [{ id: 'a', ingredientId: oats, quantity: '80', unit: 'g' }], packaging: [], consumables: [] });
    const r = (await db.recipes.get(id))!;
    expect(r.servings).toBe('1');
    expect(r.lines[0].quantity).toBe('40');
  });

  it('backup → wipe → restore round trip', async () => {
    await seed();
    const backup = JSON.parse(JSON.stringify(await exportBackup()));
    await clearAll();
    expect(await db.ingredients.count()).toBe(0);
    await importBackup(backup);
    expect(await db.ingredients.count()).toBe(2);
    expect(await db.recipes.count()).toBe(1);
    await expect(importBackup({ foo: 1 })).rejects.toThrow(/not a Bowl Sowl backup/);
  });
});
