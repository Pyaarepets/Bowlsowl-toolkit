import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';
import { readXlsx } from './xlsx';
import { buildImportPlanFromRows, parseDate } from './csvImport';
import { BowlSoulDB, db, setDb } from '../db/db';
import { applyImportPlan, clearAll, loadCostContext } from '../db/repo';

const fixture = new Uint8Array(readFileSync(__dirname + '/__fixtures__/inventory-from-phone.xlsx'));

describe('Excel (.xlsx) import', () => {
  it('reads the sheet, including garbled headers and Excel dates', () => {
    const rows = readXlsx(fixture);
    expect(rows.length).toBe(6);
    expect(rows[0][0]).toBe('ï»¿Ingredient');
    expect(rows[0][10]).toBe('Latest price (â\u0082¹)');
    expect(rows[1][0]).toBe('Rolled Oats');
    expect(parseDate(rows[1][9])).toBe('2026-12-01'); // Excel day-number date
    expect(rows[3][16]).toBe('ripe <soft>'); // XML entities decoded
  });

  it('imports an inventory file that was opened and re-saved on a phone', async () => {
    setDb(new BowlSoulDB('xlsx-test'));
    await clearAll();
    const plan = buildImportPlanFromRows(readXlsx(fixture), [], []);
    expect(plan.errors).toEqual([]);
    expect(plan.kind).toBe('inventory');
    expect(plan.newIngredients).toBe(5);
    expect(plan.newPurchases).toBe(4); // Saffron has no purchase
    await applyImportPlan(plan);
    const ctx = await loadCostContext();
    const cost = Object.fromEntries((await db.ingredients.toArray()).map((i) => [i.name, ctx.unitCosts.get(i.id)!.cost?.toString() ?? 'none']));
    expect(cost).toEqual({ 'Rolled Oats': '0.25', Banana: '0.25', Avocado: '90', 'Brown Rice Cake': '1', Saffron: 'none' });
    const oats = (await db.ingredients.toArray()).find((i) => i.name === 'Rolled Oats')!;
    expect(oats.nutrition).toMatchObject({ per: '100', protein: '13', fiber: '10' });
  });

  it('handles inline strings, rich text and sparse cells', () => {
    const sheet = `<worksheet><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>Ingredient</t></is></c><c r="C1" t="s"><v>0</v></c></row>
      <row r="3"><c r="A3" t="inlineStr"><is><t>Milk &amp; Co</t></is></c><c r="C3"><v>45</v></c></row>
    </sheetData></worksheet>`;
    const zip = zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8('<sst><si><r><t>Pri</t></r><r><t>ce</t></r></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    });
    expect(readXlsx(zip)).toEqual([['Ingredient', '', 'Price'], ['Milk & Co', '', '45']]);
  });

  it('gives a clear error for a broken file', () => {
    expect(() => readXlsx(new Uint8Array([1, 2, 3]))).toThrow(/could not be opened/);
  });

  it('converts Excel day numbers only in a sensible range', () => {
    expect(parseDate('46357')).toBe('2026-12-01');
    expect(parseDate('250')).toBeNull();
  });
});
