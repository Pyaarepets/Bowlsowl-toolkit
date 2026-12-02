import 'fake-indexeddb/auto';
import { BowlSoulDB, db, setDb } from './db';
import { addPurchase, clearAll, exportBackup, importBackup, loadCostContext, saveIngredient, saveRecipe, saveSettings, ValidationError } from './repo';
import { NegativeStockError, recordCount, recordMove, recordProduction, startInventory, syncSales, voidMove } from './inventory';
import { costRecipe } from '../lib/costing';
import { stockFlow, stockOnHand } from '../lib/inventory';
import { Decimal } from '../lib/decimal';
import { toBaseIng, unitsForIng } from '../lib/units';
import type { Order } from '../shared/ordering';

beforeEach(async () => {
  setDb(new BowlSoulDB('bowlsoul-inv-test'));
  await clearAll();
});

const D = (n: string | number) => new Decimal(n);
const onHand = async (id: string) => {
  const [ing, p, m, s] = await Promise.all([db.ingredients.get(id), db.purchases.toArray(), db.stock.toArray(), db.settings.get('app')]);
  return stockOnHand(ing!, p, m, s!.inventoryStart!).toString();
};

/** The example from the brief: bread packet ₹50 = 25 pieces, peanut butter, butter → sandwich. */
async function seedSandwich() {
  const bread = await saveIngredient(
    { name: 'Whole Wheat Bread', category: 'Bakery', dimension: 'piece', minStock: '10' },
    { purchaseDate: '2026-12-01', price: '50', quantity: '1', unit: 'packet', contains: '25', containsUnit: 'piece', usableQuantity: '', usableUnit: 'piece' },
  );
  const pb = await saveIngredient(
    { name: 'Peanut Butter', category: 'Spreads', dimension: 'mass', packs: [{ unit: 'bottle', contains: '1', containsUnit: 'kg' }, { unit: 'c:scoop', label: 'scoop', contains: '15', containsUnit: 'g' }] },
    { purchaseDate: '2026-12-01', price: '400', quantity: '1', unit: 'bottle', usableQuantity: '', usableUnit: 'g' },
  );
  const butter = await saveIngredient(
    { name: 'Butter', category: 'Dairy', dimension: 'mass' },
    { purchaseDate: '2026-12-01', price: '60', quantity: '100', unit: 'g', usableQuantity: '', usableUnit: 'g' },
  );
  const rid = await saveRecipe({
    productName: 'Peanut Butter Sandwich', category: 'Sandwich', servings: '1', wastageType: 'percent', wastageValue: '0', sellingPrice: '49',
    lines: [
      { id: 'a', ingredientId: bread, quantity: '2', unit: 'slice' },
      { id: 'b', ingredientId: pb, quantity: '1', unit: 'c:scoop' },
      { id: 'c', ingredientId: butter, quantity: '5', unit: 'g' },
    ],
    packaging: [], consumables: [],
  });
  return { bread, pb, butter, rid };
}

describe('pack sizes & conversions', () => {
  it('bread: ₹50 packet of 25 → ₹2 per piece, 2 pieces = ₹4; pack size is remembered', async () => {
    const { bread, rid } = await seedSandwich();
    const ctx = await loadCostContext();
    expect(ctx.unitCosts.get(bread)!.cost!.toString()).toBe('2');
    const c = costRecipe((await db.recipes.get(rid))!, ctx);
    expect(c.complete).toBe(true);
    expect(c.lines.map((l) => l.cost!.toString())).toEqual(['4', '6', '3']); // 2×₹2 · 15 g × ₹0.40 · 5 g × ₹0.60
    expect(c.totalCost.toString()).toBe('13');
    const ing = (await db.ingredients.get(bread))!;
    expect(ing.packs).toEqual([{ unit: 'packet', contains: '25', containsUnit: 'piece' }]);
    const p = (await db.purchases.where('ingredientId').equals(bread).first())!;
    expect([p.usableQuantity, p.usableUnit, p.contains]).toEqual(['25', 'piece', '25']);
    // next purchase: "2 packets" fills 50 pieces by itself
    await addPurchase({ ingredientId: bread, purchaseDate: '2026-12-02', price: '110', quantity: '2', unit: 'packet', usableQuantity: '', usableUnit: 'piece' });
    const p2 = (await db.purchases.where('ingredientId').equals(bread).toArray()).find((x) => x.purchaseDate === '2026-12-02')!;
    expect(p2.usableQuantity).toBe('50');
  });
  it('oats packet = 1 kg, dozen = 12, never converts incompatible units', async () => {
    const oats = await saveIngredient(
      { name: 'Oats', category: 'Grains', dimension: 'mass' },
      { purchaseDate: '2026-12-01', price: '180', quantity: '1', unit: 'packet', contains: '1', containsUnit: 'kg', usableQuantity: '', usableUnit: 'g' },
    );
    const ing = (await db.ingredients.get(oats))!;
    expect(toBaseIng(D(2), 'packet', ing).toString()).toBe('2000');
    expect(unitsForIng(ing)).toEqual(['kg', 'g', 'packet']);
    expect(() => toBaseIng(D(1), 'ml', ing)).toThrow(/density/);
    expect(() => toBaseIng(D(1), 'box', ing)).toThrow(/box/);
    expect(() => toBaseIng(D(1), 'piece', ing)).toThrow();
    expect(toBaseIng(D(1), 'dozen', { dimension: 'piece' }).toString()).toBe('12');
    expect(() => toBaseIng(D(1), 'box', { dimension: 'packet' })).toThrow(); // a box is not a packet
    await expect(saveIngredient({ name: 'Eggs', category: 'X', dimension: 'piece', packs: [{ unit: 'box', contains: '1', containsUnit: 'kg' }] })).rejects.toThrow(/pieces/);
  });
  it('historical purchases keep their price when the pack size changes later', async () => {
    const { bread } = await seedSandwich();
    await addPurchase({ ingredientId: bread, purchaseDate: '2026-12-05', price: '50', quantity: '1', unit: 'packet', contains: '20', containsUnit: 'piece', usableQuantity: '', usableUnit: 'piece' });
    const ps = await db.purchases.where('ingredientId').equals(bread).sortBy('purchaseDate');
    expect(ps.map((p) => p.usableQuantity)).toEqual(['25', '20']);
    expect((await db.ingredients.get(bread))!.packs![0].contains).toBe('20');
  });
});

describe('inventory', () => {
  it('purchase adds stock; 2 sandwiches use 4 slices → 21 left', async () => {
    const { bread, rid } = await seedSandwich();
    await startInventory('2026-12-01', []);
    expect(await onHand(bread)).toBe('25');
    await recordProduction({ recipeId: rid, count: 2, date: '2026-12-01' });
    expect(await onHand(bread)).toBe('21');
  });
  it('prevents accidental negative stock, allows it only when confirmed', async () => {
    const { bread, rid } = await seedSandwich();
    await startInventory('2026-12-01', []);
    await expect(recordProduction({ recipeId: rid, count: 13, date: '2026-12-01' })).rejects.toBeInstanceOf(NegativeStockError);
    expect(await onHand(bread)).toBe('25');
    await expect(recordMove({ ingredientId: bread, kind: 'wastage', qty: D(30), date: '2026-12-01', reason: 'Mould' })).rejects.toThrow(/only 25 piece/);
    await recordProduction({ recipeId: rid, count: 13, date: '2026-12-01', allowNegative: true });
    expect(await onHand(bread)).toBe('-1');
  });
  it('opening, wastage, adjustment, count and void (audit trail kept)', async () => {
    const { bread } = await seedSandwich();
    await startInventory('2026-12-01', [{ ingredientId: bread, qty: '5' }]);
    expect(await onHand(bread)).toBe('30');
    await expect(recordMove({ ingredientId: bread, kind: 'adjustment', qty: D(2), date: '2026-12-02', reason: '' })).rejects.toBeInstanceOf(ValidationError);
    await recordMove({ ingredientId: bread, kind: 'wastage', qty: D(3), date: '2026-12-02', reason: 'Expired' });
    await recordMove({ ingredientId: bread, kind: 'adjustment', qty: D(2), date: '2026-12-02', reason: 'Found a packet end' });
    expect(await onHand(bread)).toBe('29');
    expect((await recordCount(bread, D(26), '2026-12-03', 'weekly')).toString()).toBe('-3');
    expect(await onHand(bread)).toBe('26');
    const w = (await db.stock.where('kind').equals('wastage').first())!;
    await voidMove(w.id, 'typed wrong item');
    expect(await onHand(bread)).toBe('29');
    expect((await db.stock.get(w.id))!.voidReason).toBe('typed wrong item'); // never deleted
    const ing = (await db.ingredients.get(bread))!;
    const f = stockFlow(ing, await db.purchases.toArray(), await db.stock.toArray(), '2026-12-01', '2026-12-02', '2026-12-31');
    expect([f.opening, f.purchased, f.consumed, f.wastage, f.adjusted, f.closing].map(String)).toEqual(['30', '0', '0', '0', '-1', '29']);
  });
  it('purchases before the start date are covered by the opening count', async () => {
    const { bread } = await seedSandwich(); // bought 2026-12-01
    await startInventory('2026-12-02', [{ ingredientId: bread, qty: '10' }]);
    expect(await onHand(bread)).toBe('10');
    await addPurchase({ ingredientId: bread, purchaseDate: '2026-12-02', price: '50', quantity: '1', unit: 'packet', usableQuantity: '', usableUnit: 'piece' });
    expect(await onHand(bread)).toBe('35');
  });
  it('paid counter orders deduct once; deleted orders are reversed; unpaid/old orders ignored', async () => {
    const { bread, pb, rid } = await seedSandwich();
    await startInventory('2026-12-01', []);
    const at = Date.UTC(2026, 11, 2, 6);
    const order = (id: string, status: Order['status'], qty: number, paidAt?: number): Order => ({ id, createdAt: at, updatedAt: at, paidAt, status, method: 'cash', customer: {}, items: [{ id: rid, name: 'PB Sandwich', price: '49', qty, lineTotal: '' }], total: '', upiNote: '', upiId: '', payeeName: '' });
    let orders = [order('BS-261202-AAAA', 'paid', 2, at), order('BS-261202-BBBB', 'awaiting_payment', 5), order('BS-261202-CCCC', 'paid', 1, Date.UTC(2026, 10, 30, 6))];
    const fetch = async (m: string) => orders.filter((o) => '20' + o.id.slice(3, 5) + '-' + o.id.slice(5, 7) === m);
    const r = await syncSales(fetch);
    expect(r).toMatchObject({ orders: 1, voided: 0 });
    expect(await onHand(bread)).toBe('21');
    expect(await onHand(pb)).toBe('970');
    await syncSales(fetch); // idempotent
    expect(await onHand(bread)).toBe('21');
    orders = orders.filter((o) => o.id !== 'BS-261202-AAAA'); // order deleted on the counter
    expect((await syncSales(fetch))!.voided).toBe(3); // bread, peanut butter, butter
    expect(await onHand(bread)).toBe('25');
    await saveSettings({ deductSales: false });
    expect(await syncSales(fetch)).toBeNull();
  });
  it('backup includes stock movements; older backups still restore', async () => {
    const { bread } = await seedSandwich();
    await startInventory('2026-12-01', [{ ingredientId: bread, qty: '5' }]);
    const b = await exportBackup();
    expect(b.stock!.length).toBe(1);
    await importBackup(b);
    expect(await onHand(bread)).toBe('30');
    const { stock: _s, ...old } = b;
    await importBackup(old);
    expect(await db.stock.count()).toBe(0);
  });
});

describe('upgrade of an existing phone', () => {
  it('database v2 → v3 keeps every ingredient, purchase and recipe', async () => {
    const Dexie = (await import('dexie')).default;
    const old = new Dexie('bowlsoul-upgrade-test');
    old.version(1).stores({ ingredients: 'id, name, category', purchases: 'id, ingredientId, purchaseDate, createdAt', recipes: 'id, productName, category', snapshots: 'id, recipeId, createdAt', settings: 'id' });
    old.version(2).stores({});
    await old.open();
    await old.table('ingredients').add({ id: 'i1', name: 'Oats', category: 'Grains', dimension: 'mass', createdAt: 1, updatedAt: 1 });
    await old.table('purchases').add({ id: 'p1', ingredientId: 'i1', purchaseDate: '2026-11-01', price: '200', quantity: '1', unit: 'kg', usableQuantity: '1', usableUnit: 'kg', createdAt: 1 });
    old.close();
    const fresh = new BowlSoulDB('bowlsoul-upgrade-test');
    await fresh.open();
    expect(fresh.verno).toBe(3);
    expect(await fresh.ingredients.count()).toBe(1);
    expect((await fresh.purchases.get('p1'))!.price).toBe('200');
    expect(await fresh.stock.count()).toBe(0);
    fresh.close();
  });
});
