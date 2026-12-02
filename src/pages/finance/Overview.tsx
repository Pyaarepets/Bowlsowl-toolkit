import { useState } from 'react';
import type { FinanceCtx } from '../../lib/useFinance';
import { Metric } from '../../components/ui';
import { capitalSummary, dueDates, summarize, ACCOUNT_TYPE_LABEL, type TxnType } from '../../shared/finance';
import { TxnModal, inr, monthLabel, monthEnd } from './parts';
import { go } from '../../lib/route';
import { ZERO } from '../../lib/decimal';

export default function Overview({ ctx }: { ctx: FinanceCtx }) {
  const d = ctx.data!;
  const [add, setAdd] = useState<TxnType | null>(null);
  const month = d.today.slice(0, 7);
  const today = summarize(d.txns, d.days, d.settings, d.today, d.today);
  const m = summarize(d.txns, d.days, d.settings, month + '-01', monthEnd(month));
  const cap = capitalSummary(d.txns);
  const accounts = d.accounts.accounts.filter((a) => !a.archived);
  const total = accounts.reduce((a, x) => a.add(ctx.balances.get(x.id) ?? ZERO), ZERO);
  const due = d.recurring.items.flatMap((r) => dueDates(r, d.today).map((date) => ({ r, date })));
  const spent = m.direct.add(m.operating).add(m.financeCost);

  return (
    <>
      <div className="quick-actions">
        <button className="btn primary" onClick={() => setAdd('expense')}>+ Expense</button>
        <button className="btn" onClick={() => setAdd('investment')}>+ Investment</button>
        <button className="btn" onClick={() => setAdd('income')}>+ Other income</button>
        <button className="btn" onClick={() => setAdd('transfer')}>⇄ Transfer</button>
      </div>

      {due.length > 0 && (
        <button className="alert warn" style={{ width: '100%', textAlign: 'left', font: 'inherit', cursor: 'pointer' }} onClick={() => go('finance/expenses')}>
          🔁 {due.length} recurring expense{due.length === 1 ? ' is' : 's are'} due ({due.slice(0, 3).map((x) => x.r.name).join(', ')}) – tap to add
        </button>
      )}

      <div className="section-title">Today · {new Date(d.today + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}</div>
      <div className="metrics">
        <Metric accent label="Sales today" value={inr(today.sales)} hint={`${today.orders} paid order${today.orders === 1 ? '' : 's'} · cash ${inr(today.cashSales)} · UPI ${inr(today.upiSales)}`} />
        <Metric label="Spent today" value={inr(today.outflow)} hint="all money out (excl. transfers)" />
        <Metric label="Net cash today" value={inr(today.netCash)} hint="money in − money out" />
      </div>

      <div className="section-title">Money you have now</div>
      <div className="metrics">
        <Metric accent label="All accounts" value={inr(total)} hint="cash + UPI + bank, after everything recorded" />
        {accounts.map((a) => <Metric key={a.id} label={a.name} value={inr(ctx.balances.get(a.id) ?? ZERO)} hint={ACCOUNT_TYPE_LABEL[a.type]} />)}
      </div>

      <div className="section-title">{monthLabel(month)}</div>
      <div className="metrics">
        <Metric label="Revenue" value={inr(m.revenue)} hint={`sales ${inr(m.sales)}${m.refunds.gt(0) ? ` − refunds ${inr(m.refunds)}` : ''}`} />
        <Metric label="Running costs paid" value={inr(spent)} hint="ingredients, packaging, rent, bills…" />
        <Metric label="Bought assets" value={inr(m.capex)} hint="equipment, furniture" />
        <Metric label="Net cash flow" value={inr(m.netCash)} hint="all money in − all money out" />
        {m.pending.gt(0) && <Metric label="Still to pay" value={inr(m.pending)} hint="expenses marked “to pay later”" />}
      </div>

      <div className="section-title">Your investment</div>
      <div className="metrics">
        <Metric label="Total invested" value={inr(cap.total)} hint={`initial ${inr(cap.initial)} · added ${inr(cap.additional)}`} />
        <Metric label="Taken out" value={inr(cap.withdrawn)} hint="owner withdrawals" />
        <Metric label="Capital in the business" value={inr(cap.balance)} hint="invested − taken out" />
      </div>

      <div className="card" style={{ marginTop: 6 }}>
        <h3 style={{ marginBottom: 6 }}>What these numbers mean</h3>
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li><b>Revenue</b> – what customers paid for paid orders, minus refunds. Investment is never revenue.</li>
          <li><b>Money you have now</b> – your cash, UPI and bank balances as recorded in the app. It is not profit: it includes money you invested.</li>
          <li><b>Net cash flow</b> – all money that came in minus all money that went out (transfers between your own accounts don't count).</li>
          <li><b>Capital</b> – money you and your partner put in, minus what you took out.</li>
          <li>Profit & loss, daily closing and checking balances against your real cash/PhonePe/bank come in the next update.</li>
        </ul>
      </div>
      {add && <TxnModal ctx={ctx} type={add} onClose={() => setAdd(null)} />}
      {m.sales.eq(0) && d.days.length === 0 && <p className="small muted">Counter sales from {new Date(d.settings.startDate + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })} onward appear here automatically (change the start date in Accounts).</p>}
    </>
  );
}
