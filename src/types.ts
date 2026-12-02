/** All money and quantity values are stored as decimal strings to avoid float drift. */
export type Unit = 'kg' | 'g' | 'l' | 'ml' | 'piece' | 'packet';
export type Dimension = 'mass' | 'volume' | 'piece' | 'packet';

export type NutrientKey = 'energy' | 'protein' | 'carbs' | 'sugar' | 'fat' | 'fiber';

/** Values from the pack label, for `per` base units (e.g. per 100 g, per 100 ml, per 1 piece). */
export type Nutrition = { per: string } & Partial<Record<NutrientKey, string>>;

export interface Ingredient {
  id: string;
  name: string;
  category: string;
  supplier?: string;
  /** What this ingredient is measured & costed in: g (mass), ml (volume), piece or packet. */
  dimension: Dimension;
  /** Optional density in grams per ml. Only used to convert between mass and volume. */
  density?: string;
  notes?: string;
  /** Optional nutrition per `per` base units, e.g. per 100 g. */
  nutrition?: Nutrition;
  /** Created by "Load sample data" (removable with "Remove sample data"). */
  sample?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PurchaseBatch {
  id: string;
  ingredientId: string;
  purchaseDate: string; // YYYY-MM-DD
  supplier?: string;
  price: string; // total paid ₹
  quantity: string; // purchased quantity
  unit: Unit; // purchase unit
  usableQuantity: string; // usable quantity after trimming/peeling etc.
  usableUnit: Unit; // must belong to the ingredient's dimension
  expiryDate?: string;
  notes?: string;
  /** Payment recorded in the Finance cashbook (optional). */
  payment?: PurchasePayment;
  createdAt: number;
  updatedAt?: number;
}

export interface PurchasePayment {
  status: 'paid' | 'pending' | 'skipped'; // skipped = paid before the books started / not tracked
  accountId?: string;
  txnId?: string;
}

export interface RecipeLine {
  id: string;
  ingredientId: string;
  quantity: string;
  unit: Unit;
}

/** Packaging / consumable line, always PER SERVING. Either linked to inventory or with a manual unit cost. */
export interface CostLine {
  id: string;
  name: string;
  ingredientId?: string;
  quantity: string;
  unit?: Unit; // used when linked to inventory
  manualUnitCost?: string; // ₹ per 1 item when not linked
}

export type WastageType = 'percent' | 'amount';
export type RoundingMode = 'none' | 'end9' | 'up5' | 'up10';

export interface Recipe {
  id: string;
  productName: string;
  category: string;
  variant?: string;
  servingSize?: string;
  /** Number of servings the ingredient quantities produce (batch yield). */
  servings: string;
  /** Selling price per serving, ₹ (net of GST). */
  sellingPrice?: string;
  targetMargin?: string; // %
  rounding?: RoundingMode;
  wastageType: WastageType;
  wastageValue: string; // % of ingredient cost, or ₹ per serving
  lines: RecipeLine[];
  packaging: CostLine[];
  consumables: CostLine[];
  notes?: string;
  /** Customer ordering: show this recipe on the public menu (uses sellingPrice). */
  onMenu?: boolean;
  /** Short description shown to customers. */
  menuDescription?: string;
  /** Created by "Load sample data". */
  sample?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SnapshotLine {
  name: string;
  quantity: string;
  unit: string;
  cost: string | null;
}

export interface CostSnapshot {
  id: string;
  recipeId: string;
  createdAt: number;
  reason: 'saved' | 'price-change' | 'manual';
  complete: boolean;
  ingredientCost: string; // per serving
  packagingCost: string;
  consumablesCost: string;
  wastageCost: string;
  totalCost: string; // per serving
  sellingPrice?: string;
  lines: SnapshotLine[];
}

export type CostingMethod = 'wac' | 'latest';

export interface Settings {
  id: 'app';
  costingMethod: CostingMethod;
  /** Weighted average window: 0 = all purchases, N = last N purchases. */
  wacWindow: number;
  defaultRounding: RoundingMode;
  /* ---- online ordering ---- */
  businessName?: string;
  upiId?: string;
  acceptingOrders?: boolean;
  menuMessage?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  id: 'app',
  costingMethod: 'wac',
  wacWindow: 0,
  defaultRounding: 'end9',
  businessName: 'Bowl Sowl',
  upiId: '9327382503@ybl',
  acceptingOrders: true,
  menuMessage: '',
};
