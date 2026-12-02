import { useState } from 'react';
import type { FinanceCtx } from '../../lib/useFinance';
import { Metric } from '../../components/ui';
import { capitalSummary, categoryOf, type Txn, type TxnType } from '../../shared/finance';
import { TxnModal, TxnRows, inr } from './parts';
import { pct } from '../../lib/decimal';

export default function Investments({ ctx }: { ctx: FinanceCtx }) {
  const d = ctx.data!;
  const [add, setAdd] = useState<TxnType | null>(null);
  const [open, setOpen] = useState<Txn | null>(null);
  const cap = capitalSummary(d.txns);
  const list = d.txns.filter((t) => ['capital', 'drawings'].includes(categoryOf(t.type, t.category)?.cls ?? '')).slice().reverse();
  return (
    <>
      <div className="quick-actions">
        <button className="btn primary" onClick={() => setAdd('investment')}>+ Add investment</button>
        <button className="btn" onClick={() => setAdd('withdrawal')}>− Owner withdrawal</button>
      </div>
      <div className="metrics">
        <Metric accent label="Total invested" value={inr(cap.total)} hint="all money put into Bowl Sowl" />
        <Metric label="Initial investment" value={inr(cap.initial)} />
        <Metric label="Additional investment" value={inr(cap.additional)} />
        <Metric label="Withdrawals" value={inr(cap.withdrawn)} hint="money taken out by owners" />
        <Metric label="Capital balance" value={inr(cap.balance)} hint="invested − withdrawn" />
        <Metric label="Spent on assets" value={inr(cap.assets)} hint={cap.utilisation ? `${pct(cap.utilisation, 0)} of investment` : 'equipment, furniture…'} />
      </div>
      <p className="small muted">Investment is never counted as revenue, and owner withdrawals are never counted as business expenses.</p>
      <div className="card">
        <h2 style={{ marginBottom: 8 }}>Investment history</h2>
        <TxnRows txns={list} accounts={d.accounts.accounts} onOpen={setOpen} empty="No investments recorded yet. Tap “Add investment” – e.g. your initial ₹20,000." />
      </div>
      {add && <TxnModal ctx={ctx} type={add} onClose={() => setAdd(null)} />}
      {open && <TxnModal ctx={ctx} type={open.type} existing={open} onClose={() => setOpen(null)} />}
    </>
  );
}
