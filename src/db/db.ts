import Dexie, { type Table } from 'dexie';
import { toPerBowl } from '../lib/costing';
import type { CostSnapshot, Ingredient, PurchaseBatch, Recipe, Settings, StockMove } from '../types';

export class BowlSoulDB extends Dexie {
  ingredients!: Table<Ingredient, string>;
  purchases!: Table<PurchaseBatch, string>;
  recipes!: Table<Recipe, string>;
  snapshots!: Table<CostSnapshot, string>;
  settings!: Table<Settings, string>;
  stock!: Table<StockMove, string>;

  constructor(name = 'bowlsoul-costing') {
    super(name);
    this.version(1).stores({
      ingredients: 'id, name, category',
      purchases: 'id, ingredientId, purchaseDate, createdAt',
      recipes: 'id, productName, category',
      snapshots: 'id, recipeId, createdAt',
      settings: 'id',
    });
    // v2: every recipe is per bowl – convert multi-serving recipes.
    this.version(2).upgrade((tx) =>
      tx.table('recipes').toCollection().modify((r: Recipe) => {
        Object.assign(r, toPerBowl(r));
      }),
    );
    // v3: inventory movements (additive – no existing data is changed).
    this.version(3).stores({ stock: 'id, ingredientId, date, kind, ref, createdAt' });
  }
}

export let db = new BowlSoulDB();

/** Test helper: swap the database instance (e.g. to simulate an app restart). */
export function setDb(next: BowlSoulDB) {
  db = next;
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
