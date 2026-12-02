import { Decimal } from './decimal';
import type { BuiltinUnit, Dimension, Ingredient, PackSize, Unit } from '../types';

interface UnitDef {
  label: string;
  dimension: Dimension;
  /** Multiplier to the dimension's base unit (g, ml, piece, packet). */
  factor: number;
  /** Packet / box / bottle: its contents differ per ingredient, so it only converts through a pack size. */
  container?: boolean;
}

export const UNITS: Record<BuiltinUnit, UnitDef> = {
  kg: { label: 'kg', dimension: 'mass', factor: 1000 },
  g: { label: 'g', dimension: 'mass', factor: 1 },
  l: { label: 'litre', dimension: 'volume', factor: 1000 },
  ml: { label: 'ml', dimension: 'volume', factor: 1 },
  piece: { label: 'piece', dimension: 'piece', factor: 1 },
  slice: { label: 'slice', dimension: 'piece', factor: 1 },
  unit: { label: 'unit', dimension: 'piece', factor: 1 },
  dozen: { label: 'dozen', dimension: 'piece', factor: 12 },
  packet: { label: 'packet', dimension: 'packet', factor: 1, container: true },
  box: { label: 'box', dimension: 'packet', factor: 1, container: true },
  bottle: { label: 'bottle', dimension: 'packet', factor: 1, container: true },
};

export const ALL_UNITS = Object.keys(UNITS) as BuiltinUnit[];
export const CONTAINER_UNITS = ALL_UNITS.filter((u) => UNITS[u].container);

export const BASE_UNIT: Record<Dimension, BuiltinUnit> = {
  mass: 'g',
  volume: 'ml',
  piece: 'piece',
  packet: 'packet',
};

/** Standard reporting unit (₹/kg, ₹/litre, ₹/piece, ₹/packet). */
export const STANDARD_UNIT: Record<Dimension, BuiltinUnit> = {
  mass: 'kg',
  volume: 'l',
  piece: 'piece',
  packet: 'packet',
};

export const DIMENSION_LABEL: Record<Dimension, string> = {
  mass: 'Weight (g / kg)',
  volume: 'Volume (ml / litre)',
  piece: 'Pieces',
  packet: 'Packets',
};

export const isBuiltin = (u: string | undefined): u is BuiltinUnit => !!u && u in UNITS;
export const isCustom = (u: string | undefined): u is `c:${string}` => !!u && u.startsWith('c:');
export const unitDef = (u: string | undefined): UnitDef | undefined => (isBuiltin(u) ? UNITS[u] : undefined);

type IngUnits = Pick<Ingredient, 'dimension' | 'density'> & { packs?: PackSize[] };

/** Display name of any unit (built-in or the ingredient's custom unit). */
export function unitLabel(u: string | undefined, ing?: { packs?: PackSize[] }): string {
  if (!u) return '';
  if (isBuiltin(u)) return UNITS[u].label;
  const p = ing?.packs?.find((x) => x.unit === u);
  return p?.label || u.replace(/^c:/, '');
}

export const customUnitKey = (name: string) => `c:${name.trim().toLowerCase().replace(/\s+/g, ' ')}` as Unit;

/** Built-in units that measure the same thing as the ingredient (no pack size needed). */
export function unitsFor(dimension: Dimension, density?: string): BuiltinUnit[] {
  const own = ALL_UNITS.filter((u) => UNITS[u].dimension === dimension && (!UNITS[u].container || u === BASE_UNIT[dimension]));
  if (density && new Decimal(density || 0).gt(0)) {
    if (dimension === 'mass') return [...own, 'l', 'ml'];
    if (dimension === 'volume') return [...own, 'kg', 'g'];
  }
  return own;
}

/** Every unit this ingredient can be measured in: matching built-ins + its pack sizes / custom units. */
export function unitsForIng(ing: IngUnits): Unit[] {
  const out: Unit[] = [...unitsFor(ing.dimension, ing.density)];
  for (const p of ing.packs ?? []) if (!out.includes(p.unit) && packValid(p, ing)) out.push(p.unit);
  return out;
}

export function dimensionOf(u: BuiltinUnit): Dimension {
  return UNITS[u].dimension;
}

export class UnitError extends Error {}

/**
 * Convert an amount from a built-in unit into the base unit of `target` dimension.
 * Mass <-> volume only allowed when density (g per ml) is supplied and > 0.
 * Packet/box/bottle never convert without a pack size. Throws UnitError — never silently converts.
 */
export function toBase(amount: Decimal, from: Unit, target: Dimension, density?: string | null): Decimal {
  const def = unitDef(from);
  if (!def) throw new UnitError(`Unknown unit "${unitLabel(from)}"`);
  if (def.container && from !== BASE_UNIT[target]) {
    throw new UnitError(`Set how many ${BASE_UNIT[target]} one ${def.label} contains (pack size on the ingredient)`);
  }
  const inOwnBase = amount.mul(def.factor);
  if (def.dimension === target) return inOwnBase;
  const d = density ? new Decimal(density) : null;
  const hasDensity = d !== null && d.gt(0);
  if (def.dimension === 'volume' && target === 'mass' && hasDensity) return inOwnBase.mul(d!);
  if (def.dimension === 'mass' && target === 'volume' && hasDensity) return inOwnBase.div(d!);
  if ((def.dimension === 'mass' && target === 'volume') || (def.dimension === 'volume' && target === 'mass')) {
    throw new UnitError(`Cannot convert ${def.label} to ${BASE_UNIT[target]} without a density (g per ml) on the ingredient`);
  }
  throw new UnitError(`Cannot convert ${def.label} to ${BASE_UNIT[target]} – incompatible units`);
}

function packValid(p: PackSize, ing: IngUnits): boolean {
  try {
    const c = new Decimal(p.contains);
    if (!c.gt(0) || !unitDef(p.containsUnit)) return false;
    toBase(c, p.containsUnit, ing.dimension, ing.density);
    return true;
  } catch {
    return false;
  }
}

export function packOf(u: Unit, ing: IngUnits): PackSize | undefined {
  return ing.packs?.find((p) => p.unit === u && packValid(p, ing));
}

/**
 * Ingredient-aware conversion to its base unit (g / ml / piece / packet).
 * Uses the ingredient's pack sizes and custom units first, then the built-in conversions.
 */
export function toBaseIng(amount: Decimal, u: Unit, ing: IngUnits): Decimal {
  const own = unitDef(u);
  // A unit that already measures the ingredient (g for a weighed item) never goes through a pack.
  if (own && !own.container && isCompatible(u, ing.dimension, ing.density)) return toBase(amount, u, ing.dimension, ing.density);
  const p = packOf(u, ing);
  if (p) return toBase(amount.mul(p.contains), p.containsUnit, ing.dimension, ing.density);
  if (isCustom(u)) throw new UnitError(`Unit "${unitLabel(u, ing)}" is not defined for this ingredient`);
  return toBase(amount, u, ing.dimension, ing.density);
}

export function convert(amount: Decimal, from: Unit, to: Unit, density?: string | null): Decimal {
  const toDef = unitDef(to);
  if (!toDef) throw new UnitError(`Unknown unit "${unitLabel(to)}"`);
  const base = toBase(amount, from, toDef.dimension, density);
  return base.div(toDef.factor);
}

export function isCompatible(from: Unit, target: Dimension, density?: string | null): boolean {
  try {
    toBase(new Decimal(1), from, target, density);
    return true;
  } catch {
    return false;
  }
}

export function isCompatibleIng(from: Unit, ing: IngUnits): boolean {
  try {
    toBaseIng(new Decimal(1), from, ing);
    return true;
  } catch {
    return false;
  }
}

/** Units a pack size may be defined for: anything that doesn't already measure the ingredient. */
export function packableUnits(ing: Pick<Ingredient, 'dimension' | 'density'>): BuiltinUnit[] {
  const own = unitsFor(ing.dimension, ing.density);
  return ALL_UNITS.filter((u) => !own.includes(u));
}

/** Friendly quantity in the ingredient's standard unit: 2500 g → "2.5 kg", 21 piece → "21 piece". */
export function stockLabel(base: Decimal, dim: Dimension): string {
  const std = STANDARD_UNIT[dim];
  const f = UNITS[std].factor;
  const useStd = f > 1 && base.abs().gte(f);
  const v = useStd ? base.div(f) : base;
  const n = v.toDecimalPlaces(v.abs().lt(10) ? 2 : 1).toString();
  return `${n} ${useStd ? UNITS[std].label : BASE_UNIT[dim]}`;
}
