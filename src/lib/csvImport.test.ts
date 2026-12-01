import 'fake-indexeddb/auto';
import { BowlSoulDB, db, setDb } from '../db/db';
import { applyImportPlan, clearAll, getSettings, loadCostContext, saveRecipe } from '../db/repo';
import { loadSampleData } from '../db/sample';
import { buildImportPlan, parseCsv, parseDate, parseUnit, ImportError } from './csvImport';
import { inventoryCsv, purchasesCsv, templateCsv } from './reports';
import { buildCostContext } from '../db/repo';

beforeEach(async () => {
  setDb(new BowlSoulDB('bowlsoul-import-test'));
  await clearAll();
});

async function snapshot() {
  const [ingredients, purchases] = await Promise.all([db.ingredients.toArray(), db.purchases.toArray()]);
  return { ingredients, purchases, ctx: buildCostContext(ingredients, purchases, await getSettings()) };
}
async function costs() {
  const ctx = await loadCostContext();
  const out: Record<string, string> = {};
  for (const i of await db.ingredients.toArray()) out[i.name] = ctx.unitCosts.get(i.id)!.cost?.toString() ?? 'none';
  return out;
}
async function importText(text: string) {
  const s = await snapshot();
  const plan = buildImportPlan(text, s.ingredients, s.purchases);
  await applyImportPlan(plan);
  return plan;
}

describe('CSV parsing helpers', () => {
  it('handles quotes, commas, newlines, BOM and the formula guard', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n\'=SUM,2\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"'], ['=SUM', '2']]);
    expect(parseCsv('a;b\n1,5;2\n')).toEqual([['a', 'b'], ['1,5', '2']]);
  });
  it('reads Indian / Excel date formats', () => {
    expect(parseDate('2026-12-01')).toBe('2026-12-01');
    expect(parseDate('01-12-2026')).toBe('2026-12-01');
    expect(parseDate('1/12/2026')).toBe('2026-12-01');
    expect(parseDate('01 Dec 2026')).toBe('2026-12-01');
    expect(parseDate('1-Dec-26')).toBe('2026-12-01');
    expect(parseDate('31-02-2026')).toBeNull();
    expect(parseDate('tomorrow')).toBeNull();
  });
  it('understands unit spellings', () => {
    expect(parseUnit('litre')).toBe('l');
    expect(parseUnit('Kgs')).toBe('kg');
    expect(parseUnit('pcs')).toBe('piece');
    expect(parseUnit('pkt')).toBe('packet');
    expect(parseUnit('cups')).toBeNull();
  });
});

describe('CSV import', () => {
  it('purchase-history CSV restores every ingredient, purchase, nutrition and cost exactly', async () => {
    await loadSampleData();
    await db.ingredients.add({ id: 'honey', name: 'Honey', category: 'Sweeteners', dimension: 'mass', density: '1.42', createdAt: 1, updatedAt: 1 });
    const before = await costs();
    const s = await snapshot();
    const csv = purchasesCsv(s);
    const ingBefore = s.ingredients.map(({ id: _i, createdAt: _c, updatedAt: _u, ...rest }) => rest).sort((a, b) => a.name.localeCompare(b.name));

    await clearAll();
    const plan = await importText(csv);
    expect(plan.errors).toEqual([]);
    expect(plan.newIngredients).toBe(s.ingredients.length);
    expect(plan.newPurchases).toBe(s.purchases.length);
    expect(await costs()).toEqual(before);
    const ingAfter = (await db.ingredients.toArray()).map(({ id: _i, createdAt: _c, updatedAt: _u, ...rest }) => rest).sort((a, b) => a.name.localeCompare(b.name));
    // supplier default is not part of purchase rows; everything else (category, dimension, density, nutrition) must match
    // supplier default and the internal 'sample' tag are not part of purchase rows; everything else must match
    expect(ingAfter.map(({ supplier: _s, sample: _x, ...r }) => r)).toEqual(ingBefore.map(({ supplier: _s, sample: _x, ...r }) => r));
  });

  it('importing the same file twice adds nothing (no duplicates)', async () => {
    await loadSampleData();
    const s = await snapshot();
    const plan = await importText(purchasesCsv(s));
    expect(plan.newIngredients).toBe(0);
    expect(plan.newPurchases).toBe(0);
    expect(plan.duplicates).toBe(s.purchases.length);
    expect(await db.purchases.count()).toBe(s.purchases.length);
  });

  it('inventory CSV restores ingredients with their latest purchase', async () => {
    await loadSampleData();
    const s = await snapshot();
    const csv = inventoryCsv(s);
    await clearAll();
    const plan = await importText(csv);
    expect(plan.kind).toBe('inventory');
    expect(plan.errors).toEqual([]);
    expect(await db.ingredients.count()).toBe(s.ingredients.length);
    expect(await db.purchases.count()).toBe(s.ingredients.length); // latest only
    const oats = (await db.ingredients.toArray()).find((i) => i.name === 'Rolled Oats')!;
    expect(oats.nutrition?.protein).toBe('13');
    expect((await costs())['Rolled Oats']).toBe('0.2'); // latest ₹200/kg
  });

  it('adds only the new purchases to existing ingredients and recalculates recipes', async () => {
    await loadSampleData();
    const oatsBefore = (await costs())['Rolled Oats'];
    const csv = 'Ingredient,Purchase date,Price (₹),Quantity,Unit\nRolled Oats,15-12-2026,270,1,kg\n';
    const plan = await importText(csv);
    expect(plan.newPurchases).toBe(1);
    expect((await costs())['Rolled Oats']).not.toBe(oatsBefore);
    const snaps = await db.snapshots.filter((x) => x.reason === 'price-change').count();
    expect(snaps).toBeGreaterThan(0);
  });

  it('accepts the simple template format with Excel-style values', async () => {
    const csv = [
      'Ingredient,Category,Measured in,Purchase date,Supplier,Price (₹),Quantity,Unit,Usable qty,Usable unit,Expiry,Notes,Nutrition per,Energy (kcal),Protein (g),Carbs (g),Sugar (g),Fat (g),Fiber (g)',
      'Chia Seeds,Seeds,g,01/12/2026,,"₹1,200",1,kg,,,,,100 g,486,17,42,0,31,34',
      'Coconut,Fruits,g,1-Dec-26,,25,1,pcs,400,g,,,,,,,,,',
      'Eggs,Dairy,piece,2026-12-01,,84,12,piece,,,,,1 piece,70,6,,,,',
    ].join('\n');
    const plan = await importText(csv);
    expect(plan.errors).toEqual([]);
    const c = await costs();
    expect(c['Chia Seeds']).toBe('1.2');
    expect(c['Coconut']).toBe('0.0625'); // ₹25 / 400 g
    expect(c['Eggs']).toBe('7');
    const eggs = (await db.ingredients.toArray()).find((i) => i.name === 'Eggs')!;
    expect(eggs.nutrition).toEqual({ per: '1', energy: '70', protein: '6' });
  });

  it('reports bad rows and imports the good ones', async () => {
    const csv = [
      'Ingredient,Measured in,Purchase date,Price (₹),Quantity,Unit',
      'Oats,g,01-12-2026,250,1,kg',
      ',g,01-12-2026,10,1,kg',
      'Milk,ml,32-12-2026,45,500,ml',
      'Ghee,g,01-12-2026,-5,1,kg',
      'Paneer,g,01-12-2026,90,200,cups',
      'Curd,ml,01-12-2026,40,1,kg',
      'Jaggery,g,01-12-2026,60,,kg',
    ].join('\n');
    const plan = await importText(csv);
    expect(plan.newPurchases).toBe(1);
    expect(plan.errors.map((e) => e.row)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(plan.newIngredients).toBe(1); // rows with errors don't create half-filled ingredients
    expect((await db.ingredients.toArray()).map((i) => i.name)).toEqual(['Oats']);
    expect(plan.errors.map((e) => e.message).join('|')).toMatch(/name is empty.*date.*negative.*Unknown unit.*doesn't match an ingredient measured in ml.*price and a quantity/);
  });

  it('refuses a measurement clash with an existing ingredient', async () => {
    await loadSampleData();
    const s = await snapshot();
    const plan = buildImportPlan('Ingredient,Measured in,Purchase date,Price,Quantity,Unit\nMilk,g,01-12-2026,45,500,g', s.ingredients, s.purchases);
    expect(plan.errors[0].message).toMatch(/measured in ml in the app/);
  });

  it('template: pre-filled with my ingredients, EXAMPLE rows ignored, filled rows imported', async () => {
    await loadSampleData();
    const before = await db.purchases.count();
    const lines = templateCsv(await db.ingredients.toArray()).split('\r\n');
    expect(lines[0]).toMatch(/^Ingredient,Category,Measured in,Purchase date/);
    expect(lines.filter((l) => l.startsWith('EXAMPLE')).length).toBe(3);
    // user fills the Chia Seeds row only (as Excel would save it)
    const i = lines.findIndex((l) => l.startsWith('Chia Seeds,'));
    const cells = parseCsv(lines[i])[0];
    cells[3] = '05/12/2026'; cells[5] = '300'; cells[6] = '400'; cells[7] = 'g';
    lines[i] = cells.join(',');
    const plan = await importText(lines.join('\n'));
    expect(plan.examplesIgnored).toBe(3);
    expect(plan.errors).toEqual([]);
    expect(plan.newIngredients).toBe(0);
    expect(plan.newPurchases).toBe(1);
    expect(await db.purchases.count()).toBe(before + 1);
    expect((await db.ingredients.toArray()).some((x) => x.name.startsWith('EXAMPLE'))).toBe(false);
  });

  it('blank template on an empty app imports nothing until filled', async () => {
    const plan = buildImportPlan(templateCsv([]), [], []);
    expect(plan.examplesIgnored).toBe(3);
    expect(plan.newIngredients + plan.newPurchases).toBe(0);
  });

  it('explains how to save an Excel file as CSV', () => {
    expect(() => buildImportPlan('PK\u0003\u0004binary…', [], [])).toThrow(/Save As/);
  });

  it('rejects recipe CSVs and empty files with a clear message', async () => {
    expect(() => buildImportPlan('Product,Variant,Category\nOats,,Bowls', [], [])).toThrow(/recipe CSV/);
    expect(() => buildImportPlan('Ingredient\n', [], [])).toThrow(ImportError);
  });

  it('old inventory CSV (exported before density column existed) still imports', async () => {
    const csv = [
      'Ingredient,Category,Supplier,Costed per,Current cost per base unit (₹),Standard unit,Current cost per standard unit (₹),Costing method,Latest purchase date,Latest price (₹),Latest qty,Latest unit,Latest usable qty,Usable unit,Purchases recorded,Notes',
      'Almond,Dry fruits,,g,1.2400,kg,1240.00,Weighted average (1),2026-12-01,620,500,g,500,g,1,',
      'Banana,Fruits,,piece,5.0000,piece,5.00,Weighted average (1),2026-12-01,5,1,piece,1,piece,1,',
      'Saffron,Spices,,g,MISSING,kg,MISSING,Weighted average (0),,,,,,,0,',
    ].join('\n');
    const plan = await importText(csv);
    expect(plan.errors).toEqual([]);
    expect(plan.newIngredients).toBe(3);
    const c = await costs();
    expect(c).toEqual({ Almond: '1.24', Banana: '5', Saffron: 'none' });
  });

  it('keeps recipes working after an import into an app that has recipes', async () => {
    await loadSampleData();
    const r = (await db.recipes.toArray())[0];
    await importText('Ingredient,Purchase date,Price,Quantity,Unit\nMilk,02-12-2026,80,1,litre');
    await saveRecipe(r);
    expect(await db.recipes.count()).toBe(2);
  });
});
