import { Decimal, parseDec } from './decimal';
import { unitDef, unitLabel } from './units';
import { fillUsable, validateBatch } from './costing';
import { NUTRIENTS, cleanNutrition, validateNutrition } from './nutrition';
import type { Dimension, Ingredient, Nutrition, PurchaseBatch, Unit } from '../types';

/* ------------------------------------------------------------------ */
/* CSV parsing (RFC 4180: quotes, commas and newlines inside quotes)  */
/* ------------------------------------------------------------------ */

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  // Excel in some locales saves with semicolons.
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return cleanRows(rows);
}

/** Trim cells, undo the export's formula-injection guard ('=x → =x) and drop empty rows. */
export function cleanRows(rows: string[][]): string[][] {
  return rows
    .map((r) => r.map((c) => String(c ?? '').trim().replace(/^'(?=[=+\-@])/, '')))
    .filter((r) => r.some((c) => c !== ''));
}

/* ------------------------------------------------------------------ */
/* Value parsing                                                       */
/* ------------------------------------------------------------------ */

const UNIT_ALIASES: Record<string, Unit> = {
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilogram: 'kg', kilograms: 'kg',
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g', gr: 'g',
  l: 'l', ltr: 'l', litre: 'l', liter: 'l', litres: 'l', liters: 'l', lt: 'l',
  ml: 'ml', millilitre: 'ml', milliliter: 'ml', mls: 'ml',
  piece: 'piece', pieces: 'piece', pc: 'piece', pcs: 'piece', nos: 'piece', no: 'piece', unit: 'piece', units: 'piece',
  packet: 'packet', packets: 'packet', pack: 'packet', packs: 'packet', pkt: 'packet', pkts: 'packet',
  dozen: 'dozen', dozens: 'dozen', dz: 'dozen', doz: 'dozen', slice: 'slice', slices: 'slice',
  box: 'box', boxes: 'box', bottle: 'bottle', bottles: 'bottle', btl: 'bottle',
};

export function parseUnit(s: string): Unit | null {
  return UNIT_ALIASES[s.trim().toLowerCase().replace(/\.$/, '')] ?? null;
}

export function parseDimension(s: string): Dimension | null {
  const v = s.trim().toLowerCase();
  if (!v) return null;
  if (['weight', 'mass'].includes(v)) return 'mass';
  if (v === 'volume') return 'volume';
  const u = parseUnit(v);
  return u && unitDef(u) ? unitDef(u)!.dimension : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Accepts 2026-12-01, 01-12-2026, 01/12/2026, 1.12.26, 01 Dec 2026, 1-Dec-26. Day-first (Indian format). */
export function parseDate(s: string): string | null {
  const v = s.trim();
  if (!v) return null;
  let y: number, m: number, d: number;
  let r: RegExpMatchArray | null;
  // Excel stores dates as day numbers since 1899-12-30 (e.g. 46357 = 2026-12-01)
  if (/^\d{5}(\.\d+)?$/.test(v) && +v >= 20000 && +v <= 80000) {
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(+v) * 86400000);
    return dt.toISOString().slice(0, 10);
  }
  if ((r = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/))) [y, m, d] = [+r[1], +r[2], +r[3]];
  else if ((r = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) [d, m, y] = [+r[1], +r[2], +r[3]];
  else if ((r = v.match(/^(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*,?[ -](\d{2}|\d{4})$/))) {
    const mi = MONTHS.indexOf(r[2].toLowerCase());
    if (mi < 0) return null;
    [d, m, y] = [+r[1], mi + 1, +r[3]];
  } else return null;
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function num(s: string): string {
  const d = parseDec(s.replace(/₹|rs\.?/gi, '').trim());
  return d ? d.toString() : s.trim();
}

/* ------------------------------------------------------------------ */
/* Import plan                                                         */
/* ------------------------------------------------------------------ */

type Field =
  | 'name' | 'category' | 'supplier' | 'dimension' | 'density' | 'date' | 'price' | 'quantity' | 'unit'
  | 'usable' | 'usableUnit' | 'expiry' | 'notes' | 'nutritionPer';

const ALIASES: Record<Field, string[]> = {
  name: ['ingredient', 'ingredient name', 'name', 'item'],
  category: ['category'],
  supplier: ['supplier', 'supplier name'],
  dimension: ['measured in', 'costed per', 'base unit', 'measured & costed in'],
  density: ['density'],
  date: ['purchase date', 'latest purchase date', 'date'],
  price: ['price', 'latest price', 'purchase price', 'total price', 'amount'],
  quantity: ['quantity', 'latest qty', 'qty', 'purchased quantity'],
  unit: ['unit', 'latest unit', 'purchase unit'],
  usable: ['usable qty', 'latest usable qty', 'usable quantity'],
  usableUnit: ['usable unit'],
  expiry: ['expiry', 'expiry date'],
  notes: ['notes', 'note'],
  nutritionPer: ['nutrition per'],
};

/** "Price (₹)" → "price", "Energy (kcal)" → "energy". */
const normHeader = (h: string) =>
  h
    .replace(/^(\ufeff|ï»¿|\u00ef\u00bb\u00bf)+/, '') // BOM, also when an app decoded it wrongly
    .toLowerCase()
    .replace(/\(.*?\)/g, '') // "(₹)", "(g)", or a garbled "(â‚¹)"
    .replace(/[^a-z0-9& /-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export interface PlannedIngredient {
  key: string; // lower-case name
  existingId?: string;
  data: Omit<Ingredient, 'id' | 'createdAt' | 'updatedAt'>;
  /** For existing ingredients: fields that were empty in the app and will be filled from the file. */
  fill?: Partial<Pick<Ingredient, 'supplier' | 'notes' | 'nutrition'>>;
  purchases: Omit<PurchaseBatch, 'id' | 'ingredientId' | 'createdAt'>[];
  duplicates: number;
}

export interface ImportPlan {
  kind: 'inventory' | 'purchases';
  items: PlannedIngredient[];
  errors: { row: number; message: string }[];
  newIngredients: number;
  newPurchases: number;
  duplicates: number;
  /** EXAMPLE rows from the template, ignored. */
  examplesIgnored: number;
}

export class ImportError extends Error {}

function purchaseKey(b: Pick<PurchaseBatch, 'purchaseDate' | 'price' | 'quantity' | 'unit' | 'usableQuantity' | 'usableUnit'>): string {
  const n = (v: string) => (parseDec(v) ?? new Decimal(-1)).toString();
  return [b.purchaseDate, n(b.price), n(b.quantity), b.unit, n(b.usableQuantity), b.usableUnit].join('|');
}

export const EXCEL_HELP =
  'This file type can\'t be read. Use .xlsx or .csv: in Excel choose File → Save As → Excel Workbook (.xlsx) or CSV UTF-8. In Google Sheets: File → Download → .xlsx or .csv.';

export function buildImportPlan(text: string, existing: Ingredient[], existingPurchases: PurchaseBatch[]): ImportPlan {
  if (text.startsWith('PK\u0003\u0004') || text.startsWith('\u00d0\u00cf\u0011\u00e0') || text.startsWith('\ufffd\ufffd\u0011\ufffd')) throw new ImportError(EXCEL_HELP);
  return buildImportPlanFromRows(parseCsv(text), existing, existingPurchases);
}

export function buildImportPlanFromRows(input: string[][], existing: Ingredient[], existingPurchases: PurchaseBatch[]): ImportPlan {
  const rows = cleanRows(input);
  if (rows.length < 2) throw new ImportError('The file is empty or has only a header row.');
  const head = rows[0].map(normHeader);
  const col = {} as Record<Field, number>;
  for (const f of Object.keys(ALIASES) as Field[]) col[f] = ALIASES[f].map((a) => head.indexOf(a)).find((i) => i >= 0) ?? -1;
  const nutCol = Object.fromEntries(NUTRIENTS.map((n) => [n.key, head.indexOf(n.label.toLowerCase())]));

  if (col.name < 0) {
    if (head.includes('product')) throw new ImportError('This is a recipe CSV. Recipes can only be restored from the full backup (.json) in Settings → Restore from backup.');
    throw new ImportError('Could not find an "Ingredient" column. Use a CSV exported from Bowl Sowl, or download the template.');
  }
  const kind: ImportPlan['kind'] = head.includes('latest price') ? 'inventory' : 'purchases';
  const get = (r: string[], f: Field) => (col[f] >= 0 ? (r[col[f]] ?? '').trim() : '');

  const byName = new Map(existing.map((i) => [i.name.trim().toLowerCase(), i]));
  const existingKeys = new Map<string, Set<string>>();
  for (const p of existingPurchases) {
    const set = existingKeys.get(p.ingredientId) ?? new Set<string>();
    set.add(purchaseKey(p));
    existingKeys.set(p.ingredientId, set);
  }

  const items = new Map<string, PlannedIngredient>();
  const errors: ImportPlan['errors'] = [];
  let examplesIgnored = 0;

  rows.slice(1).forEach((r, idx) => {
    const rowNo = idx + 2; // spreadsheet row number
    const err = (message: string) => errors.push({ row: rowNo, message });
    const name = get(r, 'name');
    if (/^example\b/i.test(name)) { examplesIgnored++; return; }
    if (!name) return err('Ingredient name is empty');
    const key = name.toLowerCase();

    const unit = get(r, 'unit') ? parseUnit(get(r, 'unit')) : null;
    const usableUnit = get(r, 'usableUnit') ? parseUnit(get(r, 'usableUnit')) : null;
    if (get(r, 'unit') && !unit) return err(`Unknown unit "${get(r, 'unit')}" (use kg, g, litre, ml, piece, dozen, packet, box or bottle)`);
    if (get(r, 'usableUnit') && !usableUnit) return err(`Unknown usable unit "${get(r, 'usableUnit')}"`);

    const ex = byName.get(key);
    let item = items.get(key);
    if (!item) {
      const dimText = get(r, 'dimension');
      const dimension = parseDimension(dimText) ?? (usableUnit && unitDef(usableUnit) ? unitDef(usableUnit)!.dimension : unit && unitDef(unit) ? unitDef(unit)!.dimension : null);
      if (dimText && !parseDimension(dimText)) return err(`Unknown "measured in" value "${dimText}" (use g, ml, piece or packet)`);
      if (!ex && !dimension) return err('Cannot tell how this ingredient is measured – fill the "Measured in" column (g, ml, piece or packet)');
      if (ex && dimension && dimension !== ex.dimension)
        return err(`"${ex.name}" is measured in ${ex.dimension === 'mass' ? 'g' : ex.dimension === 'volume' ? 'ml' : ex.dimension} in the app, but in ${dimText || unitLabel(unit!)} in the file`);

      let nutrition: Nutrition | undefined;
      const values = Object.fromEntries(NUTRIENTS.map((n) => [n.key, nutCol[n.key] >= 0 ? num(r[nutCol[n.key]] ?? '') : '']));
      if (Object.values(values).some((v) => v !== '')) {
        const per = (get(r, 'nutritionPer').match(/[\d.]+/) ?? [''])[0] || ((ex?.dimension ?? dimension) === 'mass' || (ex?.dimension ?? dimension) === 'volume' ? '100' : '1');
        nutrition = cleanNutrition({ per, ...values });
        const ne = validateNutrition(nutrition, (ex?.dimension ?? dimension)!);
        if (ne.length) { err(ne.join('; ')); nutrition = undefined; }
      }
      const density = get(r, 'density') ? num(get(r, 'density')) : undefined;
      if (density && !(Number(density) > 0)) return err('Density must be a positive number');

      const ingNotes = kind === 'inventory' ? get(r, 'notes') || undefined : undefined;
      item = {
        key,
        existingId: ex?.id,
        data: ex
          ? { ...ex }
          : { name, category: get(r, 'category') || 'Other', supplier: get(r, 'supplier') || undefined, dimension: dimension!, density, notes: ingNotes, nutrition },
        purchases: [],
        duplicates: 0,
      };
      if (ex) {
        const fill: PlannedIngredient['fill'] = {};
        if (!ex.supplier && get(r, 'supplier')) fill.supplier = get(r, 'supplier');
        if (!ex.notes && ingNotes) fill.notes = ingNotes;
        if (!ex.nutrition && nutrition) fill.nutrition = nutrition;
        if (Object.keys(fill).length) item.fill = fill;
      }
    }
    // Only add a new ingredient to the plan once the whole row is valid.
    const commit = () => {
      if (!items.has(key)) items.set(key, item!);
    };

    // Purchase part of the row (optional: a row may describe the ingredient only)
    const price = get(r, 'price'), quantity = get(r, 'quantity'), dateText = get(r, 'date');
    if (!price && !quantity) return commit();
    if (!price || !quantity) return err('Purchase needs both a price and a quantity');
    const date = parseDate(dateText);
    if (!date) return err(dateText ? `Cannot read date "${dateText}" (use DD-MM-YYYY or YYYY-MM-DD)` : 'Purchase date is empty');
    const expiryText = get(r, 'expiry');
    const expiry = expiryText ? parseDate(expiryText) : undefined;
    if (expiryText && !expiry) return err(`Cannot read expiry date "${expiryText}"`);
    if (!unit) return err('Purchase unit is empty');

    const draft = fillUsable(
      {
        purchaseDate: date,
        price: num(price),
        quantity: num(quantity),
        unit,
        usableQuantity: get(r, 'usable') ? num(get(r, 'usable')) : '',
        usableUnit: (usableUnit ?? unit) as Unit,
        supplier: get(r, 'supplier') || undefined,
        expiryDate: expiry ?? undefined,
        notes: kind === 'purchases' ? get(r, 'notes') || undefined : undefined,
      },
      item.data,
    );
    const be = validateBatch(draft, item.data);
    if (be.length) return err(be.join('; '));

    commit();
    const k = purchaseKey(draft);
    const seen = (item.existingId && existingKeys.get(item.existingId)) || new Set<string>();
    if (seen.has(k) || item.purchases.some((p) => purchaseKey(p) === k)) {
      item.duplicates++;
      return;
    }
    item.purchases.push(draft);
  });

  const list = [...items.values()];
  return {
    kind,
    items: list,
    errors,
    newIngredients: list.filter((i) => !i.existingId).length,
    newPurchases: list.reduce((a, i) => a + i.purchases.length, 0),
    duplicates: list.reduce((a, i) => a + i.duplicates, 0),
    examplesIgnored,
  };
}
