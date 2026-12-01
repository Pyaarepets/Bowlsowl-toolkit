import 'fake-indexeddb/auto';
import { BowlSoulDB, db, setDb } from './db';
import { clearAll, saveIngredient, saveRecipe } from './repo';
import { findSampleData, loadSampleData, removeSampleData } from './sample';

beforeEach(async () => {
  setDb(new BowlSoulDB('sample-test'));
  await clearAll();
});

describe('remove sample data', () => {
  it('removes everything when only sample data exists', async () => {
    await loadSampleData();
    expect(findSampleData(await db.ingredients.toArray(), await db.recipes.toArray()).recipes.length).toBe(2);
    const r = await removeSampleData();
    expect(r).toEqual({ recipes: 2, ingredients: 12, kept: [] });
    expect([await db.ingredients.count(), await db.purchases.count(), await db.recipes.count(), await db.snapshots.count()]).toEqual([0, 0, 0, 0]);
    await loadSampleData(); // can be loaded again afterwards
    expect(await db.recipes.count()).toBe(2);
  });

  it('never touches the owner\'s own data; keeps sample ingredients their recipes use', async () => {
    await loadSampleData();
    const own = await saveIngredient(
      { name: 'Jaggery', category: 'Sweeteners', dimension: 'mass' },
      { purchaseDate: '2026-12-01', price: '60', quantity: '1', unit: 'kg', usableQuantity: '', usableUnit: 'kg' },
    );
    const milk = (await db.ingredients.toArray()).find((i) => i.name === 'Milk')!;
    await saveRecipe({ productName: 'My Jaggery Milk', category: 'Drinks', servings: '1', wastageType: 'percent', wastageValue: '0',
      lines: [{ id: 'a', ingredientId: own, quantity: '20', unit: 'g' }, { id: 'b', ingredientId: milk.id, quantity: '200', unit: 'ml' }], packaging: [], consumables: [] });
    const r = await removeSampleData();
    expect(r.recipes).toBe(2);
    expect(r.kept).toEqual(['Milk']);
    expect((await db.ingredients.toArray()).map((i) => i.name).sort()).toEqual(['Jaggery', 'Milk']);
    expect((await db.recipes.toArray()).map((x) => x.productName)).toEqual(['My Jaggery Milk']);
  });

  it('recognises sample data loaded before the "sample" flag existed, but not look-alike own data', async () => {
    await loadSampleData();
    await db.ingredients.toCollection().modify((i) => { delete i.sample; });
    await db.recipes.toCollection().modify((r) => { delete r.sample; });
    // an own ingredient with a sample name but a different supplier is not sample data
    await db.ingredients.add({ id: 'own-banana', name: 'Banana ', category: 'Fruits', dimension: 'piece', supplier: 'Market', createdAt: 1, updatedAt: 1 });
    const found = findSampleData(await db.ingredients.toArray(), await db.recipes.toArray());
    expect(found.ingredients.length).toBe(12);
    expect(found.recipes.length).toBe(2);
    await removeSampleData();
    expect((await db.ingredients.toArray()).map((i) => i.id)).toEqual(['own-banana']);
  });
});
