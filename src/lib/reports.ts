import type { AppData } from './useData';
import { batchUnitCost, profit, sortBatches, type RecipeCosting } from './costing';
import { BASE_UNIT, STANDARD_UNIT, UNITS } from './units';
import { dec, parseDec } from './decimal';
import { download, toCsv, today, type Cell } from './csv';
import type { Recipe } from '../types';

const r2 = (d: { toFixed: (n: number) => string } | null | undefined) => (d ? d.toFixed(2) : '');
const r4 = (d: { toFixed: (n: number) => string } | null | undefined) => (d ? d.toFixed(4) : '');

export function exportInventoryCsv(data: AppData) {
  const rows: Cell[][] = [[
    'Ingredient', 'Category', 'Supplier', 'Costed per', 'Current cost per base unit (₹)', 'Standard unit', 'Current cost per standard unit (₹)',
    'Costing method', 'Latest purchase date', 'Latest price (₹)', 'Latest qty', 'Latest unit', 'Latest usable qty', 'Usable unit', 'Purchases recorded', 'Notes',
  ]];
  for (const i of data.ingredients) {
    const uc = data.ctx.unitCosts.get(i.id)!;
    const std = STANDARD_UNIT[i.dimension];
    const b = uc.latest;
    rows.push([
      i.name, i.category, i.supplier, BASE_UNIT[i.dimension], uc.cost ? r4(uc.cost) : 'MISSING', UNITS[std].label,
      uc.cost ? r2(uc.cost.mul(UNITS[std].factor)) : 'MISSING',
      uc.method === 'wac' ? `Weighted average (${uc.batchesUsed})` : 'Latest',
      b?.purchaseDate, b?.price, b?.quantity, b ? UNITS[b.unit].label : '', b?.usableQuantity, b ? UNITS[b.usableUnit].label : '',
      data.purchases.filter((p) => p.ingredientId === i.id).length, i.notes,
    ]);
  }
  download(`bowlsoul-inventory-${today()}.csv`, toCsv(rows));
}

export function exportPurchasesCsv(data: AppData) {
  const rows: Cell[][] = [['Ingredient', 'Category', 'Purchase date', 'Supplier', 'Price (₹)', 'Quantity', 'Unit', 'Usable qty', 'Usable unit', 'Cost per base unit (₹)', 'Base unit', 'Expiry', 'Notes']];
  for (const i of data.ingredients) {
    for (const b of sortBatches(data.purchases.filter((p) => p.ingredientId === i.id))) {
      let c = '';
      try { c = batchUnitCost(b, i).toFixed(4); } catch { c = 'INVALID'; }
      rows.push([i.name, i.category, b.purchaseDate, b.supplier, b.price, b.quantity, UNITS[b.unit].label, b.usableQuantity, UNITS[b.usableUnit].label, c, BASE_UNIT[i.dimension], b.expiryDate, b.notes]);
    }
  }
  download(`bowlsoul-purchase-history-${today()}.csv`, toCsv(rows));
}

function summaryRow(r: Recipe, c: RecipeCosting): Cell[] {
  const sp = parseDec(r.sellingPrice);
  const p = sp && c.complete ? profit(sp, c.totalCost, c.foodCost) : null;
  return [
    r.productName, r.variant, r.category, r.servings, c.complete ? 'Yes' : 'NO – missing costs',
    r2(c.ingredientCost), r2(c.wastageCost), r2(c.packagingCost), r2(c.consumablesCost), r2(c.totalCost),
    r.sellingPrice, p ? r2(p.grossProfit) : '', p ? r2(p.grossMargin) : '', p ? r2(p.foodCostPct) : '',
  ];
}

const SUMMARY_HEAD = ['Product', 'Variant', 'Category', 'Servings per batch', 'Cost complete', 'Ingredient cost / serving (₹)', 'Wastage / serving (₹)', 'Packaging / serving (₹)', 'Consumables / serving (₹)', 'Total direct cost / serving (₹)', 'Selling price (₹)', 'Gross profit (₹)', 'Gross margin %', 'Food cost %'];

export function exportRecipesCsv(data: AppData) {
  const rows: Cell[][] = [SUMMARY_HEAD];
  for (const r of data.recipes) rows.push(summaryRow(r, data.costings.get(r.id)!));
  download(`bowlsoul-recipe-costing-${today()}.csv`, toCsv(rows));
}

export function exportRecipeDetailCsv(data: AppData, r: Recipe) {
  const c = data.costings.get(r.id)!;
  const rows: Cell[][] = [SUMMARY_HEAD, summaryRow(r, c), [], ['Section', 'Item', 'Quantity', 'Unit', 'Unit cost (₹)', 'Per', 'Line cost (₹)', 'Note']];
  for (const l of c.lines) rows.push(['Ingredient (batch)', l.name, l.quantity, l.unit, r4(l.unitCost), l.baseUnit, r2(l.cost), l.warning]);
  for (const l of c.packaging) rows.push(['Packaging (per serving)', l.name, l.quantity, l.unit, r4(l.unitCost), l.baseUnit, r2(l.cost), l.warning]);
  for (const l of c.consumables) rows.push(['Consumable (per serving)', l.name, l.quantity, l.unit, r4(l.unitCost), l.baseUnit, r2(l.cost), l.warning]);
  rows.push([], ['Batch ingredient cost', '', '', '', '', '', r2(c.batchIngredientCost)]);
  rows.push(['Wastage', r.wastageType === 'percent' ? `${r.wastageValue}% of ingredients` : `₹${r.wastageValue} per serving`, '', '', '', '', r2(c.wastageCost)]);
  rows.push(['Total direct cost per serving', '', '', '', '', '', r2(c.totalCost)]);
  const slug = r.productName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  download(`bowlsoul-${slug}-${today()}.csv`, toCsv(rows));
}

export function exportSnapshotsCsv(data: AppData, snapshots: { recipeId: string; createdAt: number; reason: string; totalCost: string; ingredientCost: string; packagingCost: string; complete: boolean; sellingPrice?: string }[]) {
  const names = new Map(data.recipes.map((r) => [r.id, r.productName]));
  const rows: Cell[][] = [['Recipe', 'Date', 'Reason', 'Complete', 'Ingredient cost / serving', 'Packaging / serving', 'Total cost / serving', 'Selling price']];
  for (const s of [...snapshots].sort((a, b) => a.createdAt - b.createdAt))
    rows.push([names.get(s.recipeId) ?? '(deleted)', new Date(s.createdAt).toISOString(), s.reason, s.complete ? 'Yes' : 'No', dec(s.ingredientCost).toFixed(2), dec(s.packagingCost).toFixed(2), dec(s.totalCost).toFixed(2), s.sellingPrice]);
  download(`bowlsoul-cost-history-${today()}.csv`, toCsv(rows));
}
