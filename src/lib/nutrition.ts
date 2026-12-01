import { Decimal, ZERO, parseDec } from './decimal';
import { BASE_UNIT, toBase } from './units';
import type { CostContext } from './costing';
import type { Ingredient, Nutrition, NutrientKey, Recipe } from '../types';

export const NUTRIENTS: { key: NutrientKey; label: string; unit: 'kcal' | 'g' }[] = [
  { key: 'energy', label: 'Energy', unit: 'kcal' },
  { key: 'protein', label: 'Protein', unit: 'g' },
  { key: 'carbs', label: 'Carbs', unit: 'g' },
  { key: 'sugar', label: 'Sugar', unit: 'g' },
  { key: 'fat', label: 'Fat', unit: 'g' },
  { key: 'fiber', label: 'Fiber', unit: 'g' },
];

export function hasNutrition(n?: Nutrition): boolean {
  return !!n && NUTRIENTS.some((x) => String(n[x.key] ?? '').trim() !== '');
}

/** Drop empty values; returns undefined when nothing was entered. */
export function cleanNutrition(n?: Nutrition): Nutrition | undefined {
  if (!hasNutrition(n)) return undefined;
  const out: Nutrition = { per: String(n!.per ?? '').trim() };
  for (const { key } of NUTRIENTS) {
    const v = String(n![key] ?? '').trim();
    if (v !== '') out[key] = v;
  }
  return out;
}

export function validateNutrition(n: Nutrition | undefined, dimension: Ingredient['dimension']): string[] {
  if (!hasNutrition(n)) return [];
  const e: string[] = [];
  const per = parseDec(n!.per);
  if (!per || per.lte(0)) e.push('Nutrition: "values per" quantity must be greater than zero');
  for (const { key, label } of NUTRIENTS) {
    const raw = String(n![key] ?? '').trim();
    if (raw === '') continue;
    const v = parseDec(raw);
    if (!v) e.push(`Nutrition: ${label} must be a number`);
    else if (v.isNeg()) e.push(`Nutrition: ${label} cannot be negative`);
    // grams of a nutrient can't exceed the weight it is measured in (typo guard)
    else if (key !== 'energy' && dimension === 'mass' && per && per.gt(0) && v.gt(per))
      e.push(`Nutrition: ${label} (${raw} g) cannot be more than the ${per.toString()} g it is measured in`);
  }
  return e;
}

export interface NutritionLine {
  id: string;
  name: string;
  quantity: string;
  unit: string;
  values: Partial<Record<NutrientKey, Decimal>>; // contribution of this line
  missing: boolean; // ingredient has no nutrition entered
  warning?: string;
}

export interface RecipeNutrition {
  lines: NutritionLine[];
  totals: Record<NutrientKey, Decimal>; // per bowl
  /** Ingredients that have no value for this nutrient – total is then a minimum. */
  missing: Record<NutrientKey, string[]>;
  anyData: boolean;
}

/** Nutrition per bowl = Σ (recipe quantity in base units ÷ label basis × label value). */
export function recipeNutrition(r: Pick<Recipe, 'lines' | 'servings'>, ctx: Pick<CostContext, 'ingredients'>): RecipeNutrition {
  const totals = Object.fromEntries(NUTRIENTS.map((n) => [n.key, ZERO])) as Record<NutrientKey, Decimal>;
  const missing = Object.fromEntries(NUTRIENTS.map((n) => [n.key, [] as string[]])) as Record<NutrientKey, string[]>;
  const servings = parseDec(r.servings)?.gt(0) ? parseDec(r.servings)! : new Decimal(1);
  let anyData = false;

  const lines: NutritionLine[] = r.lines.map((l) => {
    const ing = ctx.ingredients.get(l.ingredientId);
    const line: NutritionLine = { id: l.id, name: ing?.name ?? 'Unknown', quantity: l.quantity, unit: l.unit, values: {}, missing: true };
    if (!ing) return line;
    const n = ing.nutrition;
    const q = parseDec(l.quantity);
    const per = parseDec(n?.per);
    const fail = (warning?: string) => {
      for (const { key } of NUTRIENTS) missing[key].push(ing.name);
      return { ...line, warning };
    };
    if (!hasNutrition(n) || !per || per.lte(0)) return fail();
    if (!q || q.isNeg()) return fail('Invalid quantity');
    let base: Decimal;
    try {
      base = toBase(q, l.unit, ing.dimension, ing.density);
    } catch (e) {
      return fail((e as Error).message);
    }
    anyData = true;
    line.missing = false;
    const factor = base.div(per).div(servings);
    for (const { key } of NUTRIENTS) {
      const v = parseDec(n![key]);
      if (!v) {
        missing[key].push(ing.name);
        continue;
      }
      line.values[key] = v.mul(factor);
      totals[key] = totals[key].add(line.values[key]!);
    }
    return line;
  });
  return { lines, totals, missing, anyData };
}

export function nutritionBasisLabel(ing: Pick<Ingredient, 'dimension' | 'nutrition'>): string {
  const per = ing.nutrition?.per || (ing.dimension === 'mass' || ing.dimension === 'volume' ? '100' : '1');
  return `per ${per} ${BASE_UNIT[ing.dimension]}`;
}

export function fmtNutrient(v: Decimal, unit: 'kcal' | 'g'): string {
  return unit === 'kcal' ? `${v.toDecimalPlaces(0).toString()} kcal` : `${v.toDecimalPlaces(1).toFixed(1)} g`;
}
