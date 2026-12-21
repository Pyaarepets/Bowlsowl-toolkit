import type { AppData } from './useData';
import { parseDec } from './decimal';
import { DEFAULT_QUICK_NOTES, instagramUrl, type Menu, type MenuItem } from '../shared/ordering';

/** Settings text "Less sweet, Parcel" → ['Less sweet', 'Parcel']; empty = the defaults. */
export function quickNotesFrom(text: string | undefined): string[] {
  const list = (text ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  return list.length ? list.slice(0, 12) : DEFAULT_QUICK_NOTES;
}

export interface MenuProblem {
  recipeId: string;
  name: string;
  message: string;
}

/** Counter menu = recipes marked "Sell at the counter" with their selling price. Costs never leave the phone. */
export function buildMenu(data: Pick<AppData, 'recipes' | 'settings'>): { menu: Menu; problems: MenuProblem[] } {
  const problems: MenuProblem[] = [];
  const items: MenuItem[] = [];
  for (const r of data.recipes.filter((x) => x.onMenu)) {
    const price = parseDec(r.sellingPrice);
    if (!price || price.lte(0)) {
      problems.push({ recipeId: r.id, name: r.productName, message: 'has no selling price – not on the counter menu' });
      continue;
    }
    items.push({ id: r.id, name: r.productName, category: r.category, variant: r.variant || undefined, price: price.toFixed(2), available: true });
  }
  items.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  return { menu: { updatedAt: 0, business: { name: data.settings.businessName || 'Bowl Sowl', upiId: (data.settings.upiId || '').trim() }, items, quickNotes: quickNotesFrom(data.settings.quickNotes), ...(instagramUrl(data.settings.instagram) ? { instagram: instagramUrl(data.settings.instagram)! } : {}) }, problems };
}
