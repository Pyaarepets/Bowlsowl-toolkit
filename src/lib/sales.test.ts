import { monthStats, shiftMonth } from './sales';
import { Decimal } from './decimal';
import type { Customer, Order } from '../shared/ordering';

const t = (d: string) => new Date(d + 'T06:00:00Z').getTime();
let n = 0;
function o(day: string, total: string, method: 'upi' | 'cash', phone?: string, items = [{ id: 'pb', name: 'PB Sandwich', price: total, qty: 1, lineTotal: total }], status: Order['status'] = 'paid'): Order {
  return { id: `BS-${n++}`, createdAt: t(day), updatedAt: t(day), paidAt: status === 'paid' ? t(day) : undefined, status, method, customer: { phone, name: phone === '9000000001' ? 'Riya' : undefined }, items, total, upiNote: '', upiId: '', payeeName: '' };
}

describe('month sales stats', () => {
  const orders = [
    o('2026-12-01', '79.00', 'upi', '9000000001'),
    o('2026-12-01', '158.00', 'cash', '9000000002', [{ id: 'pb', name: 'PB Sandwich', price: '79.00', qty: 2, lineTotal: '158.00' }]),
    o('2026-12-03', '99.00', 'upi', '9000000001', [{ id: 'oats', name: 'Oats', price: '99.00', qty: 1, lineTotal: '99.00' }]),
    o('2026-12-03', '79.00', 'cash'), // walk-in
    o('2026-12-04', '79.00', 'upi', '9000000003', undefined, 'awaiting_payment'),
    o('2026-12-04', '79.00', 'upi', '9000000004', undefined, 'cancelled'),
  ];
  const customers: Customer[] = [
    { phone: '9000000001', name: 'Riya', firstVisit: t('2026-11-10'), lastVisit: t('2026-12-03'), visits: 6, spent: '600.00' },
    { phone: '9000000002', firstVisit: t('2026-12-01'), lastVisit: t('2026-12-01'), visits: 1, spent: '158.00' },
  ];

  it('revenue, payment split and order counts (paid only)', () => {
    const s = monthStats('2026-12', orders, customers);
    expect(s.paid).toBe(4);
    expect(s.revenue.toString()).toBe('415');
    expect(s.avgOrder!.toString()).toBe('103.75');
    expect(s.upi).toEqual({ orders: 2, amount: new Decimal(178) });
    expect(s.cash).toEqual({ orders: 2, amount: new Decimal(237) });
    expect([s.unpaid, s.cancelled, s.walkIns]).toEqual([1, 1, 1]);
  });

  it('customers: unique, repeat, new vs returning, top list', () => {
    const s = monthStats('2026-12', orders, customers);
    expect(s.uniqueCustomers).toBe(2);
    expect(s.repeatCustomers).toBe(1); // Riya ordered twice this month
    expect(s.returningCustomers).toBe(1); // Riya first came in November
    expect(s.newCustomers).toBe(1);
    expect(s.topCustomers[0]).toMatchObject({ phone: '9000000001', name: 'Riya', orders: 2, allTimeVisits: 6 });
    expect(s.topCustomers[0].spent.toString()).toBe('178');
  });

  it('best sellers and daily totals', () => {
    const s = monthStats('2026-12', orders, customers);
    expect(s.topItems.map((i) => [i.id, i.qty, i.revenue.toString()])).toEqual([['pb', 4, '316'], ['oats', 1, '99']]);
    expect(s.daily.map((d) => [d.day, d.orders, d.revenue.toString()])).toEqual([['2026-12-01', 2, '237'], ['2026-12-03', 2, '178']]);
  });

  it('gross profit from recipe cost per bowl (flags missing costs)', () => {
    const all = monthStats('2026-12', orders, customers, new Map([['pb', new Decimal('40.5')], ['oats', new Decimal('45')]]));
    // pb: 316 − 4×40.5 = 154 ; oats: 99 − 45 = 54
    expect(all.grossProfit).toEqual({ value: new Decimal(208), complete: true });
    const partial = monthStats('2026-12', orders, customers, new Map([['pb', new Decimal('40.5')]]));
    expect(partial.grossProfit!.complete).toBe(false);
    expect(monthStats('2026-12', orders, customers).grossProfit).toBeNull();
  });

  it('month navigation', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});
