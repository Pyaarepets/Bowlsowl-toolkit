import { Decimal, ZERO } from './decimal';
import { monthKey, type Customer, type Order } from '../shared/ordering';

export interface MonthStats {
  paid: number;
  revenue: Decimal;
  avgOrder: Decimal | null;
  upi: { orders: number; amount: Decimal };
  cash: { orders: number; amount: Decimal };
  unpaid: number;
  cancelled: number;
  uniqueCustomers: number; // distinct numbers with a paid order this month
  repeatCustomers: number; // 2+ paid orders this month
  newCustomers: number; // first ever visit this month
  returningCustomers: number; // first visit before this month, came again this month
  walkIns: number; // paid orders without a number
  topCustomers: { phone: string; name?: string; orders: number; spent: Decimal; allTimeVisits?: number }[];
  topItems: { id: string; name: string; qty: number; revenue: Decimal }[];
  daily: { day: string; orders: number; revenue: Decimal }[];
  grossProfit: { value: Decimal; complete: boolean } | null;
}

/** Month summary from that month's orders + all customer records (+ optional cost per bowl by recipe id). */
export function monthStats(month: string, orders: Order[], customers: Customer[], costPerItem?: Map<string, Decimal | null>): MonthStats {
  const paid = orders.filter((o) => o.status === 'paid');
  const revenue = paid.reduce((a, o) => a.add(o.total), ZERO);
  const sum = (m: 'upi' | 'cash') => {
    const list = paid.filter((o) => o.method === m);
    return { orders: list.length, amount: list.reduce((a, o) => a.add(o.total), ZERO) };
  };

  const perCustomer = new Map<string, { name?: string; orders: number; spent: Decimal }>();
  for (const o of paid) {
    const p = o.customer.phone;
    if (!p) continue;
    const c = perCustomer.get(p) ?? { orders: 0, spent: ZERO, name: undefined };
    c.orders += 1;
    c.spent = c.spent.add(o.total);
    c.name = o.customer.name || c.name;
    perCustomer.set(p, c);
  }
  const records = new Map(customers.map((c) => [c.phone, c]));
  let newCustomers = 0;
  let returningCustomers = 0;
  for (const phone of perCustomer.keys()) {
    const rec = records.get(phone);
    if (rec && monthKey(rec.firstVisit) < month) returningCustomers++;
    else newCustomers++;
  }

  const items = new Map<string, { id: string; name: string; qty: number; revenue: Decimal }>();
  let profit = ZERO;
  let complete = !!costPerItem;
  for (const o of paid)
    for (const l of o.items) {
      const it = items.get(l.id) ?? { id: l.id, name: l.name, qty: 0, revenue: ZERO };
      it.qty += l.qty;
      it.revenue = it.revenue.add(l.lineTotal);
      items.set(l.id, it);
      if (costPerItem) {
        const cost = costPerItem.get(l.id);
        if (cost) profit = profit.add(new Decimal(l.lineTotal).sub(cost.mul(l.qty)));
        else complete = false;
      }
    }

  const days = new Map<string, { day: string; orders: number; revenue: Decimal }>();
  for (const o of paid) {
    const day = new Date((o.paidAt ?? o.createdAt) + 330 * 60000).toISOString().slice(0, 10);
    const d = days.get(day) ?? { day, orders: 0, revenue: ZERO };
    d.orders += 1;
    d.revenue = d.revenue.add(o.total);
    days.set(day, d);
  }

  return {
    paid: paid.length,
    revenue,
    avgOrder: paid.length ? revenue.div(paid.length) : null,
    upi: sum('upi'),
    cash: sum('cash'),
    unpaid: orders.filter((o) => o.status === 'awaiting_payment').length,
    cancelled: orders.filter((o) => o.status === 'cancelled').length,
    uniqueCustomers: perCustomer.size,
    repeatCustomers: [...perCustomer.values()].filter((c) => c.orders >= 2).length,
    newCustomers,
    returningCustomers,
    walkIns: paid.filter((o) => !o.customer.phone).length,
    topCustomers: [...perCustomer.entries()]
      .map(([phone, c]) => ({ phone, name: c.name || records.get(phone)?.name, orders: c.orders, spent: c.spent, allTimeVisits: records.get(phone)?.visits }))
      .sort((a, b) => b.orders - a.orders || b.spent.cmp(a.spent))
      .slice(0, 10),
    topItems: [...items.values()].sort((a, b) => b.qty - a.qty || b.revenue.cmp(a.revenue)),
    daily: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    grossProfit: costPerItem ? { value: profit, complete } : null,
  };
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}
