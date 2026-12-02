import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { Decimal, ZERO } from './decimal';
import { stockFlow, stockStatus, type StockFlow, type StockStatus } from './inventory';
import type { AppData } from './useData';
import type { Ingredient } from '../types';
import { syncSales, type SyncResult } from '../db/inventory';

export interface StockRow {
  ing: Ingredient;
  onHand: Decimal;
  status: StockStatus;
  value: Decimal | null; // ₹ at current unit cost (null = no cost)
  min: Decimal | null;
}

/** Current stock, status and value per ingredient (empty until stock tracking has started). */
export function useStock(data: AppData) {
  const start = data.settings.inventoryStart;
  return useMemo(() => {
    const rows: StockRow[] = [];
    if (!start) return { started: false as const, rows, value: ZERO, unvalued: 0 };
    let value = ZERO;
    let unvalued = 0;
    for (const ing of data.ingredients) {
      const onHand = stockFlow(ing, data.purchases, data.stock, start).closing;
      const cost = data.ctx.unitCosts.get(ing.id)?.cost ?? null;
      const v = onHand.gt(0) ? (cost ? cost.mul(onHand) : null) : ZERO;
      if (v) value = value.add(v);
      else unvalued++;
      rows.push({ ing, onHand, status: stockStatus(onHand, ing.minStock), value: v, min: ing.minStock ? new Decimal(ing.minStock) : null });
    }
    return { started: true as const, rows, value, unvalued, start };
  }, [data.ingredients, data.purchases, data.stock, data.ctx, start]);
}

export function flowFor(data: AppData, ing: Ingredient, from?: string, to?: string): StockFlow | null {
  const start = data.settings.inventoryStart;
  return start ? stockFlow(ing, data.purchases, data.stock, start, from, to) : null;
}

/* ---------- counter sales → stock (owner phone, automatic) ---------- */

type SyncState = { state: 'idle' | 'syncing' | 'done' | 'error'; result?: SyncResult | null; error?: string; at?: number };
let st: SyncState = { state: 'idle' };
const subs = new Set<() => void>();
const set = (s: SyncState) => { st = s; subs.forEach((f) => f()); };
export const useSalesSyncState = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => st);

export async function runSalesSync() {
  if (st.state === 'syncing') return;
  set({ ...st, state: 'syncing' });
  try {
    const result = await syncSales();
    set({ state: 'done', result, at: Date.now() });
  } catch (e) {
    set({ ...st, state: 'error', error: (e as Error).message });
  }
}

/** Checks counter sales when the app opens and every 2 minutes while it is open. */
export function useAutoSalesSync(data: AppData, enabled: boolean) {
  const ready = enabled && !data.loading && !!data.settings.inventoryStart && data.settings.deductSales !== false && data.recipes.length > 0;
  useEffect(() => {
    if (!ready) return;
    runSalesSync();
    const t = setInterval(runSalesSync, 120000);
    return () => clearInterval(t);
  }, [ready]);
}
