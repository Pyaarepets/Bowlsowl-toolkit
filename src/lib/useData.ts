import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { db } from '../db/db';
import { buildCostContext } from '../db/repo';
import { costRecipe, type RecipeCosting } from './costing';
import { DEFAULT_SETTINGS, type Recipe, type StockMove } from '../types';

/** Live view of the whole (small) database + derived costs. Re-computes automatically when data changes. */
export function useData() {
  const ingredients = useLiveQuery(() => db.ingredients.orderBy('name').toArray(), []);
  const purchases = useLiveQuery(() => db.purchases.toArray(), []);
  const recipes = useLiveQuery(() => db.recipes.orderBy('productName').toArray(), []);
  const settingsRow = useLiveQuery(() => db.settings.get('app'), []);
  const stock = useLiveQuery(() => db.stock.toArray(), []);
  const settings = useMemo(() => ({ ...DEFAULT_SETTINGS, ...(settingsRow ?? {}) }), [settingsRow]);
  const loading = !ingredients || !purchases || !recipes;

  const ctx = useMemo(
    () => buildCostContext(ingredients ?? [], purchases ?? [], settings),
    [ingredients, purchases, settings],
  );

  const costings = useMemo(() => {
    const m = new Map<string, RecipeCosting>();
    for (const r of recipes ?? []) m.set(r.id, costRecipe(r, ctx));
    return m;
  }, [recipes, ctx]);

  return {
    loading,
    ingredients: ingredients ?? [],
    purchases: purchases ?? [],
    recipes: recipes ?? ([] as Recipe[]),
    stock: stock ?? ([] as StockMove[]),
    settings,
    ctx,
    costings,
  };
}

export type AppData = ReturnType<typeof useData>;
