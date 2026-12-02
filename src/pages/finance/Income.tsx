import { useState } from 'react';
import type { FinanceCtx } from '../../lib/useFinance';
import { Metric } from '../../components/ui';
import { summarize, type Txn, type TxnType } from '../../shared/finance';
import { MonthNav, TxnModal, TxnRows, fmtDay, inr, monthEnd } from './parts';
import { Decimal } from '../../lib/decimal';

export default function Income({ ctx }: { ctx: FinanceCtx }) {
  const d = ctx.data!;
  const [month, setMonth] = useState(d.today.slice(0, 7));
  const [add, setAdd] = useState<TxnType | null>(null);
  const [open, setOpen] = useState<Txn | null>(null);
  const from = month + '-01', to = monthEnd(month);
  const s = summarize(d.txns, d.days, d.settings, from, to);
  const days = d.days.filter((x) => x.date >= from && x.date <= to && x.date >= d.settings.startDate && x.orders > 0).slice().reverse();
  const other = d.txns.filter((t) => t.type === 'income' && t.date >= from && t.date <= to).slice().reverse();
  const refunds = d.txns.filter((t) => t.type === 'refund' && t.date >= from && t.date <= to).slice().reverse();
  return (
    <>
      <div className="quick-actions">
        <button className="btn" onClick={() => setAdd('income')}>+ Other income</button>
        <button className="btn" onClick={() => setAdd('refund')}>↩ Refund</button>
      </div>
      <MonthNav month={month} setMonth={setMonth} max={d.today.slice(0, 7)} />
      <div className="metrics">
        <Metric accent label="Revenue" value={inr(s.revenue)} hint="counter sales − refunds" />
        <Metric label="Counter sales" value={inr(s.sales)} hint={`${s.orders} paid orders`} />
        <Metric label="Cash sales" value={inr(s.cashSales)} />
        <Metric label="UPI sales" value={inr(s.upiSales)} />
        <Metric label="Other income" value={inr(s.otherIncome)} hint={s.loansIn.gt(0) ? `+ loans received ${inr(s.loansIn)} (not income)` : 'catering, events…'} />
        <Metric label="Refunds" value={inr(s.refunds)} />
      </div>
      <div className="card">
        <div className="card-head"><h2>Counter sales by day</h2><span className="small muted">automatic · paid orders only</span></div>
        {!days.length ? (
          <p className="muted small">No paid counter orders in this month{from < d.settings.startDate ? ' (or before your books start date)' : ''}.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Day</th><th className="num">Orders</th><th className="num">Cash</th><th className="num">UPI</th><th className="num">Total</th></tr></thead>
              <tbody>
                {days.map((x) => (
                  <tr key={x.date}>
                    <td>{fmtDay(x.date)}</td>
                    <td className="num">{x.orders}</td>
                    <td className="num">{inr(x.cash.amount)}</td>
                    <td className="num">{inr(x.upi.amount)}</td>
                    <td className="num"><b>{inr(new Decimal(x.cash.amount).add(x.upi.amount))}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted" style={{ marginBottom: 0 }}>Each paid order is counted once, by its order number – sales are never typed in twice. Unpaid and cancelled orders are not included.</p>
      </div>
      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card"><h2 style={{ marginBottom: 8 }}>Other income</h2><TxnRows txns={other} accounts={d.accounts.accounts} onOpen={setOpen} empty="Nothing this month." /></div>
        <div className="card"><h2 style={{ marginBottom: 8 }}>Refunds</h2><TxnRows txns={refunds} accounts={d.accounts.accounts} onOpen={setOpen} empty="No refunds this month." /></div>
      </div>
      {add && <TxnModal ctx={ctx} type={add} onClose={() => setAdd(null)} />}
      {open && <TxnModal ctx={ctx} type={open.type} existing={open} onClose={() => setOpen(null)} />}
    </>
  );
}
