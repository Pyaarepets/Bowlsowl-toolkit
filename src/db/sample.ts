import { db } from './db';
import { addPurchase, saveIngredient, saveRecipe } from './repo';
import type { Dimension, Unit } from '../types';

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

interface S {
  name: string;
  category: string;
  dimension: Dimension;
  price: string;
  qty: string;
  unit: Unit;
  usable?: string;
  usableUnit?: Unit;
  history?: { price: string; days: number }[];
}

const SAMPLE: S[] = [
  { name: 'Rolled Oats', category: 'Grains', dimension: 'mass', price: '200', qty: '1', unit: 'kg', history: [{ price: '185', days: 40 }] },
  { name: 'Milk', category: 'Dairy', dimension: 'volume', price: '70', qty: '1', unit: 'l', history: [{ price: '66', days: 30 }] },
  { name: 'Peanut Butter', category: 'Spreads', dimension: 'mass', price: '250', qty: '340', unit: 'g' },
  { name: 'Chia Seeds', category: 'Seeds', dimension: 'mass', price: '180', qty: '250', unit: 'g' },
  { name: 'Almonds', category: 'Nuts', dimension: 'mass', price: '300', qty: '500', unit: 'g', history: [{ price: '320', days: 25 }] },
  { name: 'Banana', category: 'Fruits', dimension: 'mass', price: '60', qty: '1', unit: 'kg', usable: '650', usableUnit: 'g' },
  { name: 'Bowl 500 ml', category: 'Packaging', dimension: 'piece', price: '600', qty: '100', unit: 'piece' },
  { name: 'Bowl Lid', category: 'Packaging', dimension: 'piece', price: '200', qty: '100', unit: 'piece' },
  { name: 'Wooden Spoon', category: 'Packaging', dimension: 'piece', price: '150', qty: '100', unit: 'piece' },
  { name: 'Tissue', category: 'Packaging', dimension: 'piece', price: '60', qty: '100', unit: 'piece' },
  { name: 'Brand Sticker', category: 'Packaging', dimension: 'piece', price: '250', qty: '500', unit: 'piece' },
  { name: 'Carry Bag', category: 'Packaging', dimension: 'piece', price: '100', qty: '50', unit: 'piece' },
];

export async function loadSampleData() {
  if ((await db.ingredients.count()) > 0) throw new Error('Sample data can only be loaded into an empty database');
  const ids: Record<string, string> = {};
  for (const s of SAMPLE) {
    const usableUnit = s.usableUnit ?? s.unit;
    const hist = s.history ?? [];
    const first = hist[0];
    ids[s.name] = await saveIngredient(
      { name: s.name, category: s.category, dimension: s.dimension, supplier: 'Local supplier' },
      first
        ? { purchaseDate: daysAgo(first.days), price: first.price, quantity: s.qty, unit: s.unit, usableQuantity: s.usable ?? s.qty, usableUnit }
        : { purchaseDate: daysAgo(3), price: s.price, quantity: s.qty, unit: s.unit, usableQuantity: s.usable ?? s.qty, usableUnit },
    );
    if (first)
      await addPurchase({
        ingredientId: ids[s.name],
        purchaseDate: daysAgo(3),
        price: s.price,
        quantity: s.qty,
        unit: s.unit,
        usableQuantity: s.usable ?? s.qty,
        usableUnit,
      });
  }
  const pack = (name: string) => ({ id: crypto.randomUUID(), name, ingredientId: ids[name], quantity: '1', unit: 'piece' as Unit });
  await saveRecipe({
    productName: 'Classic PB Overnight Oats',
    category: 'Overnight Oats',
    variant: 'Regular',
    servingSize: '320 g bowl',
    servings: '1',
    sellingPrice: '99',
    targetMargin: '55',
    rounding: 'end9',
    wastageType: 'percent',
    wastageValue: '5',
    lines: [
      { id: crypto.randomUUID(), ingredientId: ids['Rolled Oats'], quantity: '40', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Milk'], quantity: '180', unit: 'ml' },
      { id: crypto.randomUUID(), ingredientId: ids['Peanut Butter'], quantity: '15', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Chia Seeds'], quantity: '10', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Almonds'], quantity: '10', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Banana'], quantity: '50', unit: 'g' },
    ],
    packaging: ['Bowl 500 ml', 'Bowl Lid', 'Wooden Spoon', 'Tissue', 'Brand Sticker'].map(pack),
    consumables: [{ id: crypto.randomUUID(), name: 'Gloves & cling film', quantity: '1', manualUnitCost: '0.50' }],
  });
  await saveRecipe({
    productName: 'Chocolate Banana Oats',
    category: 'Overnight Oats',
    variant: 'Family pack (4 servings)',
    servingSize: '300 g',
    servings: '4',
    sellingPrice: '119',
    targetMargin: '55',
    rounding: 'end9',
    wastageType: 'amount',
    wastageValue: '1',
    lines: [
      { id: crypto.randomUUID(), ingredientId: ids['Rolled Oats'], quantity: '0.16', unit: 'kg' },
      { id: crypto.randomUUID(), ingredientId: ids['Milk'], quantity: '0.7', unit: 'l' },
      { id: crypto.randomUUID(), ingredientId: ids['Banana'], quantity: '240', unit: 'g' },
      { id: crypto.randomUUID(), ingredientId: ids['Chia Seeds'], quantity: '30', unit: 'g' },
    ],
    packaging: ['Bowl 500 ml', 'Bowl Lid', 'Wooden Spoon', 'Carry Bag'].map(pack),
    consumables: [],
  });
}
