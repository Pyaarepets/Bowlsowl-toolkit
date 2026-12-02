import { Decimal } from './decimal';
import {
  batchUnitCost, changePct, costRecipe, fillUsable, needsContents, toPerBowl, ingredientUnitCost, marginTable, profit, roundPrice, suggestedPrice, validateBatch,
} from './costing';
import type { Ingredient, PurchaseBatch, Recipe } from '../types';
import { buildCostContext } from '../db/repo';
import { DEFAULT_SETTINGS } from '../types';

const d = (n: string | number) => new Decimal(n);
let n = 0;
function ing(name: string, dimension: Ingredient['dimension'], density?: string): Ingredient {
  return { id: name, name, category: 'x', dimension, density, createdAt: 0, updatedAt: 0 };
}
function batch(ingredientId: string, price: string, quantity: string, unit: PurchaseBatch['unit'], usable?: string, usableUnit?: PurchaseBatch['unit'], date = '2026-01-01'): PurchaseBatch {
  return { id: 'b' + n++, ingredientId, purchaseDate: date, price, quantity, unit, usableQuantity: usable ?? quantity, usableUnit: usableUnit ?? unit, createdAt: n };
}

describe('ingredient cost per unit', () => {
  it('matches the Bowl Sowl examples exactly', () => {
    expect(batchUnitCost(batch('o', '200', '1', 'kg'), ing('o', 'mass')).toString()).toBe('0.2'); // ₹0.20/g
    expect(batchUnitCost(batch('m', '70', '1', 'l'), ing('m', 'volume')).toString()).toBe('0.07'); // ₹0.07/ml
    expect(batchUnitCost(batch('c', '180', '250', 'g'), ing('c', 'mass')).toString()).toBe('0.72');
    expect(batchUnitCost(batch('a', '300', '500', 'g'), ing('a', 'mass')).toString()).toBe('0.6');
    expect(batchUnitCost(batch('b', '60', '1', 'kg'), ing('b', 'mass')).toString()).toBe('0.06');
    expect(batchUnitCost(batch('p', '250', '340', 'g'), ing('p', 'mass')).toDecimalPlaces(6).toString()).toBe('0.735294');
  });
  it('uses usable quantity (e.g. banana after peeling)', () => {
    // ₹60 for 1 kg, 650 g usable → ₹0.0923…/g
    expect(batchUnitCost(batch('b', '60', '1', 'kg', '650', 'g'), ing('b', 'mass')).toDecimalPlaces(6).toString()).toBe('0.092308');
  });
  it('supports packets with declared contents', () => {
    const b = batch('x', '90', '2', 'packet', '1', 'kg');
    expect(validateBatch(b, ing('x', 'mass'))).toEqual([]);
    expect(batchUnitCost(b, ing('x', 'mass')).toString()).toBe('0.09');
  });
  it('cost per piece', () => {
    expect(batchUnitCost(batch('e', '84', '12', 'piece'), ing('e', 'piece')).toString()).toBe('7');
  });
  it('avoids floating point errors', () => {
    // 0.1 + 0.2 style traps: ₹0.30 for 3 g = exactly 0.1
    expect(batchUnitCost(batch('z', '0.3', '3', 'g'), ing('z', 'mass')).toString()).toBe('0.1');
  });
});

describe('purchase validation', () => {
  const m = ing('m', 'mass');
  it('rejects negatives and zero', () => {
    expect(validateBatch(batch('m', '-5', '1', 'kg'), m).join()).toMatch(/negative/);
    expect(validateBatch(batch('m', '5', '0', 'kg'), m).join()).toMatch(/greater than zero/);
    expect(validateBatch(batch('m', '5', '1', 'kg', '-1', 'g'), m).join()).toMatch(/negative/);
    expect(validateBatch({ ...batch('m', '', '1', 'kg') }, m).join()).toMatch(/required/);
  });
  it('rejects usable > purchased', () => {
    expect(validateBatch(batch('m', '5', '1', 'kg', '1200', 'g'), m).join()).toMatch(/more than/);
  });
  it('rejects ml for a weighed ingredient without density', () => {
    expect(validateBatch(batch('m', '5', '1', 'l'), m).length).toBeGreaterThan(0);
    expect(validateBatch(batch('m', '5', '1', 'l'), ing('m', 'mass', '1.03'))).toEqual([]);
  });
});

describe('optional usable quantity', () => {
  const m = ing('m', 'mass');
  const blank = (unit: PurchaseBatch['unit'], qty = '1') => ({ ...batch('m', '250', qty, unit), usableQuantity: '' });
  it('empty usable = everything purchased is usable', () => {
    expect(validateBatch(blank('kg'), m)).toEqual([]);
    const f = fillUsable(blank('kg'), m);
    expect([f.usableQuantity, f.usableUnit]).toEqual(['1', 'kg']);
    expect(batchUnitCost(f, m).toString()).toBe('0.25'); // ₹250 / 1 kg = ₹0.25/g
  });
  it('keeps a filled usable quantity as entered', () => {
    expect(fillUsable(batch('m', '60', '1', 'kg', '650', 'g'), m).usableQuantity).toBe('650');
  });
  it('piece bought but costed per gram: asks for grams, never guesses', () => {
    expect(needsContents('piece', m)).toBe(true);
    expect(needsContents('kg', m)).toBe(false);
    expect(needsContents('l', m)).toBe(false); // litre vs gram is a unit mismatch, not "contents"
    expect(validateBatch({ ...blank('l') }, m).join()).toMatch(/can't be mixed/);
    expect(validateBatch(blank('piece'), m).join()).toMatch(/how many g one piece contains/);
    expect(validateBatch({ ...blank('piece'), usableQuantity: '400', usableUnit: 'g' }, m)).toEqual([]);
  });
  it('piece bought and costed per piece: no contents needed', () => {
    const p = ing('p', 'piece');
    const b = { ...batch('p', '5', '1', 'piece'), usableQuantity: '' };
    expect(validateBatch(b, p)).toEqual([]);
    expect(batchUnitCost(fillUsable(b, p), p).toString()).toBe('5');
  });
});

describe('weighted average purchase cost & price updates', () => {
  const oats = ing('oats', 'mass');
  const b1 = batch('oats', '200', '1', 'kg', undefined, undefined, '2026-01-01'); // 0.20/g
  const b2 = batch('oats', '440', '2', 'kg', undefined, undefined, '2026-02-01'); // 0.22/g
  const b3 = batch('oats', '120', '500', 'g', undefined, undefined, '2026-03-01'); // 0.24/g

  it('weighted average across all purchases = Σ₹ / Σqty', () => {
    const r = ingredientUnitCost(oats, [b3, b1, b2], { costingMethod: 'wac', wacWindow: 0 });
    // (200+440+120)/(1000+2000+500) = 760/3500
    expect(r.cost!.eq(d(760).div(3500))).toBe(true);
    expect(r.batchesUsed).toBe(3);
    expect(r.latestCost!.toString()).toBe('0.24');
    expect(r.previousCost!.toString()).toBe('0.22');
    expect(changePct(r.previousCost, r.latestCost)!.toDecimalPlaces(4).toString()).toBe('9.0909');
  });
  it('windowed weighted average uses only the last N', () => {
    const r = ingredientUnitCost(oats, [b1, b2, b3], { costingMethod: 'wac', wacWindow: 2 });
    expect(r.cost!.eq(d(560).div(2500))).toBe(true);
  });
  it('latest method', () => {
    expect(ingredientUnitCost(oats, [b1, b2, b3], { costingMethod: 'latest', wacWindow: 0 }).cost!.toString()).toBe('0.24');
  });
  it('never assumes a missing price', () => {
    const r = ingredientUnitCost(oats, [], { costingMethod: 'wac', wacWindow: 0 });
    expect(r.cost).toBeNull();
    expect(r.error).toMatch(/No purchase/);
  });
  it('price decrease is negative change', () => {
    expect(changePct(d('0.24'), d('0.18'))!.toString()).toBe('-25');
  });
});

function recipe(p: Partial<Recipe>): Recipe {
  return {
    id: 'r', productName: 'R', category: 'c', servings: '1', wastageType: 'percent', wastageValue: '0',
    lines: [], packaging: [], consumables: [], createdAt: 0, updatedAt: 0, ...p,
  };
}

describe('multi-ingredient recipe costing (Classic PB Overnight Oats)', () => {
  const ings = [ing('oats', 'mass'), ing('milk', 'volume'), ing('pb', 'mass'), ing('chia', 'mass'), ing('alm', 'mass'), ing('ban', 'mass'), ing('bowl', 'piece')];
  const batches = [
    batch('oats', '200', '1', 'kg'), batch('milk', '70', '1', 'l'), batch('pb', '250', '340', 'g'),
    batch('chia', '180', '250', 'g'), batch('alm', '300', '500', 'g'), batch('ban', '60', '1', 'kg'), batch('bowl', '600', '100', 'piece'),
  ];
  const ctx = buildCostContext(ings, batches, DEFAULT_SETTINGS);
  const lines = [
    { id: '1', ingredientId: 'oats', quantity: '40', unit: 'g' as const },
    { id: '2', ingredientId: 'milk', quantity: '180', unit: 'ml' as const },
    { id: '3', ingredientId: 'pb', quantity: '15', unit: 'g' as const },
    { id: '4', ingredientId: 'chia', quantity: '10', unit: 'g' as const },
    { id: '5', ingredientId: 'alm', quantity: '10', unit: 'g' as const },
    { id: '6', ingredientId: 'ban', quantity: '50', unit: 'g' as const },
  ];

  it('costs each line and totals exactly', () => {
    const c = costRecipe(recipe({ lines }), ctx);
    expect(c.complete).toBe(true);
    expect(c.lines.map((l) => l.cost!.toDecimalPlaces(4).toString())).toEqual(['8', '12.6', '11.0294', '7.2', '6', '3']);
    // 8 + 12.6 + 11.029411… + 7.2 + 6 + 3 = 47.829411…
    expect(c.ingredientCost.toDecimalPlaces(2).toString()).toBe('47.83');
  });

  it('accepts kg/litre quantities in recipes', () => {
    const c = costRecipe(recipe({ lines: [{ id: '1', ingredientId: 'oats', quantity: '0.04', unit: 'kg' }, { id: '2', ingredientId: 'milk', quantity: '0.18', unit: 'l' }] }), ctx);
    expect(c.ingredientCost.toString()).toBe('20.6');
  });

  it('packaging, consumables and wastage (%)', () => {
    const c = costRecipe(
      recipe({
        lines,
        wastageType: 'percent',
        wastageValue: '5',
        packaging: [
          { id: 'p1', name: 'Bowl', ingredientId: 'bowl', quantity: '1', unit: 'piece' },
          { id: 'p2', name: 'Lid', quantity: '1', manualUnitCost: '2' },
          { id: 'p3', name: 'Spoon', quantity: '1', manualUnitCost: '1.5' },
        ],
        consumables: [{ id: 'c1', name: 'Gloves', quantity: '2', manualUnitCost: '0.25' }],
      }),
      ctx,
    );
    expect(c.packagingCost.toString()).toBe('9.5'); // 6 + 2 + 1.5
    expect(c.consumablesCost.toString()).toBe('0.5');
    const ingCost = c.ingredientCost;
    expect(c.wastageCost.eq(ingCost.mul('0.05'))).toBe(true);
    expect(c.foodCost.eq(ingCost.mul('1.05'))).toBe(true);
    expect(c.totalCost.eq(ingCost.mul('1.05').add('10'))).toBe(true);
    expect(c.totalCost.toDecimalPlaces(2).toString()).toBe('60.22');
  });

  it('converts an old 4-serving recipe to per bowl with identical cost per bowl', () => {
    const quad = recipe({ servings: '4', lines: lines.map((l) => ({ ...l, quantity: String(Number(l.quantity) * 4) })) });
    const bowl = toPerBowl(quad);
    expect(bowl.servings).toBe('1');
    expect(bowl.lines.map((l) => l.quantity)).toEqual(lines.map((l) => l.quantity));
    expect(costRecipe(bowl, ctx).totalCost.toDecimalPlaces(10).eq(costRecipe(quad, ctx).totalCost.toDecimalPlaces(10))).toBe(true);
    expect(toPerBowl(recipe({ servings: '1', lines })).lines).toEqual(lines);
  });

  it('wastage as a fixed amount', () => {
    const c = costRecipe(recipe({ lines, wastageType: 'amount', wastageValue: '2' }), ctx);
    expect(c.wastageCost.toString()).toBe('2');
  });

  it('divides batch cost by number of servings', () => {
    const quad = lines.map((l) => ({ ...l, quantity: String(Number(l.quantity) * 4) }));
    const c1 = costRecipe(recipe({ lines }), ctx);
    const c4 = costRecipe(recipe({ lines: quad, servings: '4' }), ctx);
    expect(c4.ingredientCost.toDecimalPlaces(20).eq(c1.ingredientCost.toDecimalPlaces(20))).toBe(true);
    expect(c4.batchIngredientCost.toDecimalPlaces(20).eq(c1.ingredientCost.mul(4).toDecimalPlaces(20))).toBe(true);
  });

  it('flags missing prices and incompatible units instead of guessing', () => {
    const noPrice = buildCostContext([...ings, ing('honey', 'mass')], batches, DEFAULT_SETTINGS);
    const c = costRecipe(recipe({ lines: [...lines, { id: '7', ingredientId: 'honey', quantity: '10', unit: 'g' }] }), noPrice);
    expect(c.complete).toBe(false);
    expect(c.warnings.join()).toMatch(/No purchase cost for honey/);
    const bad = costRecipe(recipe({ lines: [{ id: '1', ingredientId: 'oats', quantity: '40', unit: 'ml' }] }), ctx);
    expect(bad.complete).toBe(false);
    expect(bad.warnings.join()).toMatch(/density/);
  });

  it('flags a manual packaging line with no cost', () => {
    const c = costRecipe(recipe({ lines, packaging: [{ id: 'p', name: 'Bag', quantity: '1', manualUnitCost: '' }] }), ctx);
    expect(c.complete).toBe(false);
  });
});

describe('pricing & gross margin', () => {
  it('gross profit, margin, food cost and markup', () => {
    const p = profit(d(99), d('40.5'), d('30'));
    expect(p.grossProfit.toString()).toBe('58.5');
    expect(p.grossMargin!.toDecimalPlaces(4).toString()).toBe('59.0909');
    expect(p.foodCostPct!.toDecimalPlaces(4).toString()).toBe('30.303');
    expect(p.markup!.toDecimalPlaces(4).toString()).toBe('144.4444'); // markup ≠ margin
  });
  it('suggested price = cost / (1 - margin)', () => {
    expect(suggestedPrice(d(40), d(60)).toString()).toBe('100');
    expect(suggestedPrice(d(45), d(55)).toString()).toBe('100');
    expect(suggestedPrice(d(30), d(50)).toString()).toBe('60');
    expect(() => suggestedPrice(d(30), d(100))).toThrow();
  });
  it('rounds up to practical price points', () => {
    expect(roundPrice(d('72.3'), 'end9').toString()).toBe('79');
    expect(roundPrice(d('79'), 'end9').toString()).toBe('79');
    expect(roundPrice(d('79.01'), 'end9').toString()).toBe('89');
    expect(roundPrice(d('100'), 'end9').toString()).toBe('109');
    expect(roundPrice(d('112'), 'end9').toString()).toBe('119');
    expect(roundPrice(d('81'), 'up5').toString()).toBe('85');
    expect(roundPrice(d('81'), 'up10').toString()).toBe('90');
    expect(roundPrice(d('81.234'), 'none').toString()).toBe('81.24');
  });
  it('margin table shows actual margin after rounding, never below target', () => {
    const rows = marginTable(d(40), 'end9');
    expect(rows.map((r) => r.target)).toEqual([40, 45, 50, 55, 60, 65]);
    const r60 = rows.find((r) => r.target === 60)!;
    expect(r60.exactPrice.toString()).toBe('100');
    expect(r60.roundedPrice.toString()).toBe('109');
    expect(r60.grossProfit.toString()).toBe('69');
    expect(r60.actualMargin.toDecimalPlaces(2).toString()).toBe('63.3');
    for (const r of rows) expect(r.actualMargin.gte(r.target)).toBe(true);
  });
});
