/** All money and quantity values are stored as decimal strings to avoid float drift. */
export type BuiltinUnit = 'kg' | 'g' | 'l' | 'ml' | 'piece' | 'slice' | 'unit' | 'dozen' | 'packet' | 'box' | 'bottle';
/** A built-in unit, or a custom unit defined on the ingredient ("c:scoop"). */
export type Unit = BuiltinUnit | `c:${string}`;

/** "1 packet contains 25 piece", "1 scoop = 30 g" – remembered per ingredient, used for purchases and recipes. */
export interface PackSize {
  unit: Unit;
  /** Display name for a custom unit. */
  label?: string;
  contains: string;
  containsUnit: BuiltinUnit;
}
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
  /** Pack sizes & custom units (purchase unit and recipe unit are independent). */
  packs?: PackSize[];
  /** Low-stock alert level, in base units (g / ml / piece / packet). */
  minStock?: string;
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
  /** Pack size at the time of purchase, e.g. 1 packet = 25 piece (kept for history). */
  contains?: string;
  containsUnit?: BuiltinUnit;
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
  /** One-tap order notes for the counter, comma separated. Empty = defaults. */
  quickNotes?: string;
  /** Instagram page (link or @name) shown to customers after ordering. */
  instagram?: string;
  costingMethod: CostingMethod;
  /** Weighted average window: 0 = all purchases, N = last N purchases. */
  wacWindow: number;
  defaultRounding: RoundingMode;
  /* ---- online ordering ---- */
  businessName?: string;
  upiId?: string;
  acceptingOrders?: boolean;
  menuMessage?: string;
  /* ---- inventory ---- */
  /** Stock tracking starts on this date (purchases from this date add stock). Unset = not started. */
  inventoryStart?: string;
  /** Deduct ingredients automatically for paid counter orders. Default on. */
  deductSales?: boolean;
  /** Last time counter sales were checked for stock deduction. */
  salesSyncedAt?: number;
}

export type StockKind = 'opening' | 'sale' | 'production' | 'wastage' | 'adjustment';

/** One inventory movement (append-only; mistakes are voided with a reason, never deleted). Purchases add stock from the purchases table. */
export interface StockMove {
  id: string;
  ingredientId: string;
  date: string; // YYYY-MM-DD
  kind: StockKind;
  /** Signed quantity in base units: + adds stock, − removes it. */
  qty: string;
  reason?: string;
  /** Order id (sales) or production batch id – groups the lines of one event. */
  ref?: string;
  recipeId?: string;
  /** Number of bowls for sale / production lines. */
  servings?: number;
  createdAt: number;
  voidedAt?: number;
  voidReason?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  id: 'app',
  costingMethod: 'wac',
  wacWindow: 0,
  defaultRounding: 'end9',
  businessName: 'Bowl Sowl',
  upiId: 'BHARATPE2D0D0P9K5W22344@unitype',
  instagram: 'https://instagram.com/bowlsowl.in',
  acceptingOrders: true,
  menuMessage: '',
};
