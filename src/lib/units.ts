import { Decimal } from './decimal';
import type { Dimension, Unit } from '../types';

interface UnitDef {
  label: string;
  dimension: Dimension;
  /** Multiplier to the dimension's base unit (g, ml, piece, packet). */
  factor: number;
}

export const UNITS: Record<Unit, UnitDef> = {
  kg: { label: 'kg', dimension: 'mass', factor: 1000 },
  g: { label: 'g', dimension: 'mass', factor: 1 },
  l: { label: 'litre', dimension: 'volume', factor: 1000 },
  ml: { label: 'ml', dimension: 'volume', factor: 1 },
  piece: { label: 'piece', dimension: 'piece', factor: 1 },
  packet: { label: 'packet', dimension: 'packet', factor: 1 },
};

export const ALL_UNITS = Object.keys(UNITS) as Unit[];

export const BASE_UNIT: Record<Dimension, Unit> = {
  mass: 'g',
  volume: 'ml',
  piece: 'piece',
  packet: 'packet',
};

/** Standard reporting unit (₹/kg, ₹/litre, ₹/piece, ₹/packet). */
export const STANDARD_UNIT: Record<Dimension, Unit> = {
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

export function unitsFor(dimension: Dimension, density?: string): Unit[] {
  const own = ALL_UNITS.filter((u) => UNITS[u].dimension === dimension);
  if (density && new Decimal(density || 0).gt(0)) {
    if (dimension === 'mass') return [...own, 'l', 'ml'];
    if (dimension === 'volume') return [...own, 'kg', 'g'];
  }
  return own;
}

export function dimensionOf(u: Unit): Dimension {
  return UNITS[u].dimension;
}

export class UnitError extends Error {}

/**
 * Convert an amount from one unit into the base unit of `target` dimension.
 * Mass <-> volume only allowed when density (g per ml) is supplied and > 0.
 * Throws UnitError for incompatible units — never silently converts.
 */
export function toBase(amount: Decimal, from: Unit, target: Dimension, density?: string | null): Decimal {
  const def = UNITS[from];
  if (!def) throw new UnitError(`Unknown unit "${from}"`);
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

export function convert(amount: Decimal, from: Unit, to: Unit, density?: string | null): Decimal {
  const base = toBase(amount, from, UNITS[to].dimension, density);
  return base.div(UNITS[to].factor);
}

export function isCompatible(from: Unit, target: Dimension, density?: string | null): boolean {
  try {
    toBase(new Decimal(1), from, target, density);
    return true;
  } catch {
    return false;
  }
}
