import { useMemo, useState } from 'react';
import type { FinanceCtx } from '../../lib/useFinance';
import { accountBalances, txnEffects, type Txn, type TxnInput, type TxnType } from '../../shared/finance';
import { MonthNav, TxnModal, fmtDay, inr, monthEnd, signOf } from './parts';
import { Icon } from '../../components/Icon';
import { Decimal, ZERO } from '../../lib/decimal';
import { download, toCsv } from '../../lib/csv';

interface Row {
  key: string;
  date: string;
  label: string;
  detail: string;
  delta: Decimal | null; // for the selected account (null = all accounts view)
  amountIn: Decimal;
  amountOut: Decimal;
  txn?: Txn;
}

const prevDay = (d: string) => {
  const x = new Date(d + 'T00:00:00Z');
  x.setUTCDate(x.getUTCDate() - 1);
  return x.toISOString().slice(0, 10);
};

export default function Cashbook({ ctx }: { ctx: FinanceCtx }) {
  const d = ctx.data!;
  const [month, setMonth] = useState(d.today.slice(0, 7));
  const [acc, setAcc] = useState('');
  const [add, setAdd] = useState<{ type: TxnType; preset?: Partial<TxnInput> } | null>(null);
  const [open, setOpen] = useState<Txn | null>(null);
  const from = month + '-01', to = monthEnd(month);
  const name = (id?: string) => d.accounts.accounts.find((a) => a.id === id)?.name ?? '';

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const day of d.days) {
      if (day.date < from || day.date > to || day.date < d.settings.startDate) continue;
      for (const [m, accId] of [['cash', d.settings.cashSalesAccountId], ['upi', d.settings.upiSalesAccountId]] as const) {
        const v = new Decimal(day[m].amount);
        if (v.isZero() || (acc && acc !== accId)) continue;
        out.push({ key: day.date + m, date: day.date, label: `Counter sales – ${m === 'cash' ? 'cash' : 'UPI'}`, detail: `${day[m].orders} order${day[m].orders === 1 ? '' : 's'} · ${name(accId)}`, delta: acc ? v : null, amountIn: v, amountOut: ZERO });
      }
    }
    for (const t of d.txns) {
      if (t.date < from || t.date > to) continue;
      const eff = txnEffects(t);
      if (acc && !eff.some((e) => e.accountId === acc) && !(t.type === 'expense' && t.status === 'pending' && t.accountId === acc)) continue;
      const delta = acc ? eff.filter((e) => e.accountId === acc).reduce((a, e) => a.add(e.delta), ZERO) : null;
      const s = signOf(t);
      const amt = new Decimal(t.amount);
      out.push({
        key: t.id, date: t.date, txn: t,
        label: t.description || t.category,
        detail: t.type === 'transfer' ? `${name(t.accountId)} → ${name(t.toAccountId)}` : `${t.category} · ${name(t.accountId)}${t.status === 'pending' ? ' · to pay' : ''}`,
        delta, amountIn: s > 0 ? amt : ZERO, amountOut: s < 0 ? amt : ZERO,
      });
    }
    return out.sort((a, b) => (a.date === b.date ? (a.txn?.createdAt ?? 0) - (b.txn?.createdAt ?? 0) : a.date < b.date ? -1 : 1));
  }, [d, acc, from, to]);

  const opening = acc ? accountBalances(d.accounts.accounts, d.txns, d.days, d.settings, prevDay(from)).get(acc) ?? ZERO : null;
  let running = opening;
  const withRunning = rows.map((r) => {
    if (running && r.delta) running = running.add(r.delta);
    return { ...r, balance: running };
  });
  const tin = rows.reduce((a, r) => a.add(acc ? (r.delta && r.delta.gt(0) ? r.delta : ZERO) : r.amountIn), ZERO);
  const tout = rows.reduce((a, r) => a.add(acc ? (r.delta && r.delta.lt(0) ? r.delta.neg() : ZERO) : r.amountOut), ZERO);

  const exportCsv = () =>
    download(`bowl-sowl-cashbook-${acc || 'all'}-${month}.csv`, toCsv([
      ['Date', 'Entry', 'Details', 'Money in (₹)', 'Money out (₹)', ...(acc ? ['Balance (₹)'] : [])],
      ...(acc ? [['', 'Opening balance', name(acc), '', '', opening!.toFixed(2)]] : []),
      ...withRunning.map((r) => [r.date, r.label, r.detail, acc ? (r.delta && r.delta.gt(0) ? r.delta.toFixed(2) : '') : r.amountIn.gt(0) ? r.amountIn.toFixed(2) : '', acc ? (r.delta && r.delta.lt(0) ? r.delta.neg().toFixed(2) : '') : r.amountOut.gt(0) ? r.amountOut.toFixed(2) : '', ...(acc ? [r.balance?.toFixed(2) ?? ''] : [])]),
    ]));

  return (
    <>
      <div className="quick-actions">
        <button className="btn" onClick={() => setAdd({ type: 'transfer', preset: { category: 'Cash deposit to bank', accountId: 'cash', toAccountId: 'bank' } })}>Cash → bank</button>
        <button className="btn" onClick={() => setAdd({ type: 'transfer', preset: { category: 'Cash withdrawal from bank', accountId: 'bank', toAccountId: 'cash' } })}>Bank → cash</button>
        <button className="btn" onClick={() => setAdd({ type: 'transfer', preset: { category: 'UPI settlement to bank', accountId: 'upi', toAccountId: 'bank' } })}>UPI → bank</button>
        <button className="btn" onClick={() => setAdd({ type: 'adjustment' })}>± Adjustment</button>
      </div>
      <div className="row" style={{ marginBottom: 4 }}>
        <MonthNav month={month} setMonth={setMonth} max={d.today.slice(0, 7)} />
        <span className="spacer" />
        <select value={acc} onChange={(e) => setAcc(e.target.value)} style={{ width: 'auto', marginBottom: 12 }} aria-label="Account">
          <option value="">All accounts</option>
          {d.accounts.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <button className="btn sm" style={{ marginBottom: 12 }} onClick={exportCsv}><Icon name="download" size={15} /> CSV</button>
      </div>
      <div className="card">
        {acc && <div className="kv"><span>Opening balance · {fmtDay(from)}</span><span className="v">{inr(opening!)}</span></div>}
        {!withRunning.length ? <p className="muted small">No money movements this month{acc ? ` in ${name(acc)}` : ''}.</p> : (
          <div className="table-wrap">
            <table>
              {acc ? (
                <>
                  <thead><tr><th>Entry</th><th className="num">Amount</th><th className="num">Balance</th></tr></thead>
                  <tbody>
                    {withRunning.map((r) => (
                      <tr key={r.key} className={r.txn ? 'click' : ''} onClick={() => r.txn && setOpen(r.txn)}>
                        <td><b>{r.label}</b><div className="small muted">{fmtDay(r.date)} · {r.detail}</div></td>
                        <td className={'num ' + (r.delta && r.delta.lt(0) ? 'amt-out' : 'amt-in')}>{r.delta && !r.delta.isZero() ? (r.delta.gt(0) ? '+' : '') + inr(r.delta) : <span className="muted small">to pay</span>}</td>
                        <td className="num">{r.balance ? inr(r.balance) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><td>In {inr(tin)} · Out {inr(tout)}</td><td /><td className="num">{inr(running!)}</td></tr></tfoot>
                </>
              ) : (
                <>
                  <thead><tr><th>Entry</th><th className="num">In</th><th className="num">Out</th></tr></thead>
                  <tbody>
                    {withRunning.map((r) => (
                      <tr key={r.key} className={r.txn ? 'click' : ''} onClick={() => r.txn && setOpen(r.txn)}>
                        <td><b>{r.label}</b><div className="small muted">{fmtDay(r.date)} · {r.detail}</div></td>
                        <td className="num amt-in">{r.amountIn.gt(0) ? inr(r.amountIn) : ''}</td>
                        <td className="num amt-out">{r.amountOut.gt(0) ? inr(r.amountOut) : r.txn?.type === 'transfer' ? <span className="muted small">transfer</span> : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><td>Total this month</td><td className="num">{inr(tin)}</td><td className="num">{inr(tout)}</td></tr></tfoot>
                </>
              )}
            </table>
          </div>
        )}
        {acc && <div className="kv big"><span>Closing balance · {fmtDay(to < d.today ? to : d.today)}</span><span className="v">{inr(running!)}</span></div>}
      </div>
      <p className="small muted">Transfers between your own accounts are shown but never count as income or expense. Choose an account above to see its statement with running balance.</p>
      {add && <TxnModal ctx={ctx} type={add.type} preset={add.preset} onClose={() => setAdd(null)} />}
      {open && <TxnModal ctx={ctx} type={open.type} existing={open} onClose={() => setOpen(null)} />}
    </>
  );
}
