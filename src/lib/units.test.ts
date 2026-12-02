import { Decimal } from './decimal';
import { convert, isCompatible, toBase, unitsFor, UnitError } from './units';

const d = (n: string | number) => new Decimal(n);

describe('unit conversions', () => {
  it('kg ↔ g', () => {
    expect(toBase(d(1), 'kg', 'mass').toString()).toBe('1000');
    expect(toBase(d('0.25'), 'kg', 'mass').toString()).toBe('250');
    expect(convert(d(340), 'g', 'kg').toString()).toBe('0.34');
  });
  it('litre ↔ ml', () => {
    expect(toBase(d(1), 'l', 'volume').toString()).toBe('1000');
    expect(toBase(d('1.5'), 'l', 'volume').toString()).toBe('1500');
    expect(convert(d(180), 'ml', 'l').toString()).toBe('0.18');
  });
  it('pieces & packets stay as they are', () => {
    expect(toBase(d(12), 'piece', 'piece').toString()).toBe('12');
    expect(toBase(d(3), 'packet', 'packet').toString()).toBe('3');
  });
  it('refuses g ↔ ml without density', () => {
    expect(() => toBase(d(100), 'ml', 'mass')).toThrow(UnitError);
    expect(() => toBase(d(100), 'g', 'volume')).toThrow(/density/);
    expect(isCompatible('ml', 'mass')).toBe(false);
  });
  it('converts g ↔ ml only with a defined density', () => {
    expect(toBase(d(100), 'ml', 'mass', '1.42').toString()).toBe('142');
    expect(toBase(d(142), 'g', 'volume', '1.42').toString()).toBe('100');
    expect(toBase(d(1), 'l', 'mass', '1.03').toString()).toBe('1030');
    expect(() => toBase(d(1), 'ml', 'mass', '0')).toThrow(UnitError);
  });
  it('refuses piece ↔ packet and count ↔ mass', () => {
    expect(() => toBase(d(1), 'piece', 'packet')).toThrow(UnitError);
    expect(() => toBase(d(1), 'piece', 'mass')).toThrow(UnitError);
    expect(() => toBase(d(1), 'kg', 'piece')).toThrow(UnitError);
  });
  it('lists allowed units', () => {
    expect(unitsFor('mass')).toEqual(['kg', 'g']);
    expect(unitsFor('mass', '1.03')).toEqual(['kg', 'g', 'l', 'ml']);
    expect(unitsFor('piece')).toEqual(['piece', 'slice', 'unit', 'dozen']);
    expect(unitsFor('packet')).toEqual(['packet']);
  });
});
