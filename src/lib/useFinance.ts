import { useCallback, useEffect, useMemo, useState } from 'react';
import { fin, type FinanceState } from './financeApi';
import { accountBalances, type DayStats, type Txn } from '../shared/finance';
import type { ApiError } from './api';

const CACHE = 'bs-finance-cache';

export interface FinanceData extends FinanceState {
  txns: Txn[];
  days: DayStats[];
}

/** Loads all finance data (shared between both phones). Keeps a read-only copy for offline viewing. */
export function useFinance() {
  const [data, setData] = useState<FinanceData | null>(() => {
    try { return JSON.parse(localStorage.getItem(CACHE) ?? 'null'); } catch { return null; }
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const st = await fin.state();
      const [t, d] = await Promise.all([fin.allTxns(), fin.days(st.settings.startDate < st.today ? st.settings.startDate : st.today, st.today)]);
      const next: FinanceData = { ...st, txns: t.txns, days: d.days };
      setData(next);
      setError('');
      setOffline(false);
      try { localStorage.setItem(CACHE, JSON.stringify(next)); } catch { /* storage full – ignore */ }
    } catch (e) {
      const x = e as ApiError;
      if (x.code === 'OFFLINE') setOffline(true);
      setError(x.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const onVis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load]);

  /** Apply a saved/deleted entry locally right away (then the next load confirms it). */
  const upsertTxn = useCallback((t: Txn) => setData((d) => (d ? { ...d, txns: [...d.txns.filter((x) => x.id !== t.id), t] } : d)), []);
  const removeTxn = useCallback((id: string) => setData((d) => (d ? { ...d, txns: d.txns.filter((x) => x.id !== id) } : d)), []);
  const patch = useCallback((p: Partial<FinanceData>) => setData((d) => (d ? { ...d, ...p } : d)), []);

  const balances = useMemo(() => (data ? accountBalances(data.accounts.accounts, data.txns, data.days, data.settings) : new Map()), [data]);

  return { data, loading, error, offline, reload: load, upsertTxn, removeTxn, patch, balances };
}

export type FinanceCtx = ReturnType<typeof useFinance>;
