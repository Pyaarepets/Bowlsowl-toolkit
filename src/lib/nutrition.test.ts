import { recipeNutrition, validateNutrition, cleanNutrition, hasNutrition } from './nutrition';
import type { Ingredient, Recipe } from '../types';

function ing(id: string, dimension: Ingredient['dimension'], nutrition?: Ingredient['nutrition'], density?: string): Ingredient {
  return { id, name: id, category: 'x', dimension, density, nutrition, createdAt: 0, updatedAt: 0 };
}
const oats = ing('Oats', 'mass', { per: '100', energy: '389', protein: '13', fiber: '10', carbs: '67', sugar: '1', fat: '7' });
const milk = ing('Milk', 'volume', { per: '100', energy: '58', protein: '3.1', fiber: '0', carbs: '4.7', sugar: '4.7', fat: '3' });
const chia = ing('Chia', 'mass', { per: '100', protein: '17', fiber: '34' }); // only protein & fiber known
const honey = ing('Honey', 'mass'); // no nutrition
const egg = ing('Egg', 'piece', { per: '1', protein: '6', energy: '70' });
const ctx = { ingredients: new Map([oats, milk, chia, honey, egg].map((i) => [i.id, i])) };

const recipe = (lines: Recipe['lines']): Pick<Recipe, 'lines' | 'servings'> => ({ servings: '1', lines });

describe('nutrition per bowl', () => {
  it('scales label values (per 100 g) to the grams used', () => {
    const n = recipeNutrition(recipe([{ id: '1', ingredientId: 'Oats', quantity: '40', unit: 'g' }]), ctx);
    expect(n.totals.protein.toString()).toBe('5.2'); // 13 × 40/100
    expect(n.totals.fiber.toString()).toBe('4');
    expect(n.totals.energy.toString()).toBe('155.6');
  });

  it('adds up a multi-ingredient overnight oats bowl', () => {
    const n = recipeNutrition(
      recipe([
        { id: '1', ingredientId: 'Oats', quantity: '40', unit: 'g' },
        { id: '2', ingredientId: 'Milk', quantity: '180', unit: 'ml' },
        { id: '3', ingredientId: 'Chia', quantity: '10', unit: 'g' },
      ]),
      ctx,
    );
    expect(n.totals.protein.toString()).toBe('12.48'); // 5.2 + 5.58 + 1.7
    expect(n.totals.fiber.toString()).toBe('7.4'); // 4 + 0 + 3.4
    expect(n.missing.protein).toEqual([]);
    expect(n.missing.energy).toEqual(['Chia']); // chia has no energy value → total is a minimum
  });

  it('handles kg / litre quantities and per-piece labels', () => {
    const n = recipeNutrition(
      recipe([
        { id: '1', ingredientId: 'Oats', quantity: '0.04', unit: 'kg' },
        { id: '2', ingredientId: 'Milk', quantity: '0.18', unit: 'l' },
        { id: '3', ingredientId: 'Egg', quantity: '2', unit: 'piece' },
      ]),
      ctx,
    );
    expect(n.totals.protein.toString()).toBe('22.78'); // 5.2 + 5.58 + 12
  });

  it('never assumes zero for ingredients without nutrition', () => {
    const n = recipeNutrition(recipe([{ id: '1', ingredientId: 'Oats', quantity: '40', unit: 'g' }, { id: '2', ingredientId: 'Honey', quantity: '15', unit: 'g' }]), ctx);
    expect(n.missing.protein).toEqual(['Honey']);
    expect(n.lines[1].missing).toBe(true);
    expect(n.totals.protein.toString()).toBe('5.2');
  });

  it('refuses ml for a weighed ingredient without density', () => {
    const n = recipeNutrition(recipe([{ id: '1', ingredientId: 'Oats', quantity: '40', unit: 'ml' }]), ctx);
    expect(n.lines[0].warning).toMatch(/density/);
    expect(n.anyData).toBe(false);
  });
});

describe('nutrition validation', () => {
  it('accepts label values and blanks', () => {
    expect(validateNutrition({ per: '100', protein: '13', fiber: '' }, 'mass')).toEqual([]);
    expect(validateNutrition(undefined, 'mass')).toEqual([]);
    expect(validateNutrition({ per: '100' }, 'mass')).toEqual([]); // nothing entered = no nutrition
  });
  it('rejects negatives, bad basis, and impossible values', () => {
    expect(validateNutrition({ per: '100', protein: '-1' }, 'mass').join()).toMatch(/negative/);
    expect(validateNutrition({ per: '0', protein: '5' }, 'mass').join()).toMatch(/greater than zero/);
    expect(validateNutrition({ per: '100', protein: '130' }, 'mass').join()).toMatch(/cannot be more than/);
    expect(validateNutrition({ per: '100', energy: '389' }, 'mass')).toEqual([]); // kcal can exceed grams
  });
  it('cleans empty values', () => {
    expect(cleanNutrition({ per: '100', protein: '13', fiber: ' ' })).toEqual({ per: '100', protein: '13' });
    expect(cleanNutrition({ per: '100' })).toBeUndefined();
    expect(hasNutrition({ per: '100', fiber: '0' })).toBe(true);
  });
});
