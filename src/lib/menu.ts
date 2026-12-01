import type { AppData } from './useData';
import { recipeNutrition } from './nutrition';
import { parseDec } from './decimal';
import type { PublicMenu, MenuItem } from '../shared/ordering';

export interface MenuProblem {
  recipeId: string;
  name: string;
  message: string;
}

/**
 * Build the public menu from recipes marked "Show on customer menu".
 * Only names, prices, ingredient names and nutrition leave the device – never costs or margins.
 */
export function buildPublicMenu(data: Pick<AppData, 'recipes' | 'ctx' | 'settings'>): { menu: PublicMenu; problems: MenuProblem[] } {
  const problems: MenuProblem[] = [];
  const items: MenuItem[] = [];
  for (const r of data.recipes.filter((x) => x.onMenu)) {
    const price = parseDec(r.sellingPrice);
    if (!price || price.lte(0)) {
      problems.push({ recipeId: r.id, name: r.productName, message: 'has no selling price – not shown on the menu' });
      continue;
    }
    const names = Array.from(new Set(r.lines.map((l) => data.ctx.ingredients.get(l.ingredientId)?.name).filter((n): n is string => !!n)));
    const n = recipeNutrition(r, data.ctx);
    const complete = n.anyData && Object.values(n.missing).every((m) => m.length === 0);
    items.push({
      id: r.id,
      name: r.productName,
      category: r.category,
      variant: r.variant || undefined,
      description: r.menuDescription || undefined,
      price: price.toFixed(2),
      ingredients: names,
      nutrition: n.anyData
        ? {
            energy: n.totals.energy.toDecimalPlaces(0).toString(),
            protein: n.totals.protein.toDecimalPlaces(1).toString(),
            fiber: n.totals.fiber.toDecimalPlaces(1).toString(),
            carbs: n.totals.carbs.toDecimalPlaces(1).toString(),
            fat: n.totals.fat.toDecimalPlaces(1).toString(),
            sugar: n.totals.sugar.toDecimalPlaces(1).toString(),
            complete,
          }
        : undefined,
      available: true,
    });
  }
  items.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const s = data.settings;
  return {
    menu: {
      updatedAt: 0,
      business: { name: s.businessName || 'Bowl Sowl', upiId: (s.upiId || '').trim(), acceptingOrders: s.acceptingOrders !== false, message: s.menuMessage || undefined },
      items,
    },
    problems,
  };
}
