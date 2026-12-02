import { useState } from 'react';
import type { FinanceCtx } from '../../lib/useFinance';
import type { AppData } from '../../lib/useData';
import { Field, Metric, Modal } from '../../components/ui';
import { categoriesFor, categoryOf, dueDates, summarize, type Recurring, type Txn } from '../../shared/finance';
import { MonthNav, TxnModal, TxnRows, inr, monthEnd, fmtDay } from './parts';
import { fin } from '../../lib/financeApi';
import { recordPurchasePayment } from '../../lib/purchasePay';
import type { ApiError } from '../../lib/api';
import { Decimal, ZERO } from '../../lib/decimal';

function RecurringModal({ ctx, item, onClose }: { ctx: FinanceCtx; item?: Recurring; onClose: () => void }) {
  const d = ctx.data!;
  const [f, setF] = useState<Recurring>(item ?? { id: 'r' + Date.now().toString(36), name: '', category: 'Rent', amount: '', accountId: 'bank', frequency: 'monthly', day: 1, startDate: d.today, active: true });
  const [err, setErr] = useState('');
  const save = async (items: Recurring[]) => {
    try {
      const doc = await fin.saveRecurring({ version: d.recurring.version, items });
      ctx.patch({ recurring: doc });
      onClose();
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };
  const others = d.recurring.items.filter((x) => x.id !== f.id);
  return (
    <Modal title={item ? 'Edit recurring expense' : 'New recurring expense'} onClose={onClose} footer={<>
      {item && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => confirm(`Stop and remove "${item.name}"? Expenses already added stay.`) && save(others)}>Remove</button>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={() => save([...others, f])}>Save</button>
    </>}>
      <div className="form-grid">
        <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Shop rent" /></Field>
        <Field label="Amount"><div className="input-prefix"><b>₹</b><input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div></Field>
        <Field label="Category"><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{categoriesFor('expense').map((c) => <option key={c.name}>{c.name}</option>)}</select></Field>
        <Field label="Paid from"><select value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>{d.accounts.accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="Repeats"><select value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value as Recurring['frequency'], day: e.target.value === 'weekly' ? 1 : 1 })}><option value="monthly">Every month</option><option value="weekly">Every week</option></select></Field>
        <Field label={f.frequency === 'monthly' ? 'Day of month (1–28)' : 'Day of week'}>
          {f.frequency === 'monthly'
            ? <input type="number" min={1} max={28} value={f.day} onChange={(e) => setF({ ...f, day: Number(e.target.value) })} />
            : <select value={f.day} onChange={(e) => setF({ ...f, day: Number(e.target.value) })}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((n, i) => <option key={n} value={i}>{n}</option>)}</select>}
        </Field>
        <Field label="Starting from"><input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
        <Field label="Vendor (optional)"><input value={f.vendor ?? ''} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
      </div>
      <p className="small muted">When it's due, Bowl Sowl reminds you and adds it with one tap – nothing is added without you confirming.</p>
      {err && <div className="alert error">{err}</div>}
    </Modal>
  );
}

function UnrecordedPurchases({ ctx, app }: { ctx: FinanceCtx; app: AppData }) {
  const d = ctx.data!;
  const ings = new Map(app.ingredients.map((i) => [i.id, i]));
  const list = app.purchases.filter((p) => !p.payment && p.purchaseDate >= d.settings.startDate).sort((a, b) => (a.purchaseDate < b.purchaseDate ? 1 : -1));
  const [acc, setAcc] = useState('cash');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!list.length) return null;
  const act = async (id: string, status: 'paid' | 'pending' | 'skipped') => {
    const p = list.find((x) => x.id === id)!;
    setBusy(id);
    setErr('');
    try {
      await recordPurchasePayment(p, ings.get(p.ingredientId) ?? { name: 'Ingredient', category: '' }, status === 'skipped' ? { status } : { status, accountId: acc });
      ctx.reload();
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="card" style={{ borderColor: '#e2bf6d' }}>
      <div className="card-head"><h2>Ingredient purchases not in the cashbook ({list.length})</h2></div>
      <p className="small muted" style={{ marginTop: 0 }}>Record how each purchase was paid. Each one is added once, linked to the purchase, so it is never counted twice.</p>
      <div className="row" style={{ marginBottom: 8 }}>
        <span className="small">Paid from:</span>
        <select value={acc} onChange={(e) => setAcc(e.target.value)} style={{ width: 'auto' }}>{d.accounts.accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      </div>
      {err && <div className="alert error">{err}</div>}
      <div className="fin-list">
        {list.slice(0, 30).map((p) => (
          <div key={p.id} className="fin-row" style={{ cursor: 'default' }}>
            <div className="fin-row-main"><b>{ings.get(p.ingredientId)?.name ?? 'Ingredient'}</b><span className="small muted">{fmtDay(p.purchaseDate)} · {p.quantity} {p.unit}{p.supplier ? ` · ${p.supplier}` : ''}</span></div>
            <div className="fin-row-amt">
              <b>{inr(p.price)}</b>
              <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                <button className="btn sm primary" disabled={!!busy} onClick={() => act(p.id, 'paid')}>Paid</button>
                <button className="btn sm" disabled={!!busy} onClick={() => act(p.id, 'pending')}>To pay</button>
                <button className="btn sm ghost" disabled={!!busy} onClick={() => act(p.id, 'skipped')} title="Not tracked in the books">Skip</button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Expenses({ ctx, app }: { ctx: FinanceCtx; app: AppData }) {
  const d = ctx.data!;
  const [month, setMonth] = useState(d.today.slice(0, 7));
  const [adding, setAdding] = useState<Partial<Txn> | null>(null);
  const [open, setOpen] = useState<Txn | null>(null);
  const [rec, setRec] = useState<Recurring | 'new' | null>(null);
  const [err, setErr] = useState('');
  const from = month + '-01', to = monthEnd(month);
  const s = summarize(d.txns, d.days, d.settings, from, to);
  const list = d.txns.filter((t) => (t.type === 'expense' || t.type === 'withdrawal') && t.date >= from && t.date <= to).slice().reverse();
  const pending = d.txns.filter((t) => t.type === 'expense' && t.status === 'pending');
  const due = d.recurring.items.flatMap((r) => dueDates(r, d.today).map((date) => ({ r, date })));
  const byCat = new Map<string, Decimal>();
  for (const t of list) if (t.type === 'expense' && t.status !== 'pending') byCat.set(t.category, (byCat.get(t.category) ?? ZERO).add(t.amount));

  const postDue = async (r: Recurring, date: string, skip = false) => {
    setErr('');
    try {
      if (!skip) {
        const t = await fin.addTxn({ type: 'expense', category: r.category, amount: r.amount, date, accountId: r.accountId, status: 'paid', method: r.method, vendor: r.vendor, description: r.name, source: { type: 'recurring', id: r.id } });
        ctx.upsertTxn(t.txn);
      }
      const doc = await fin.saveRecurring({ version: d.recurring.version, items: d.recurring.items.map((x) => (x.id === r.id ? { ...x, lastPosted: date } : x)) });
      ctx.patch({ recurring: doc });
    } catch (e) {
      setErr((e as ApiError).message);
      ctx.reload();
    }
  };

  return (
    <>
      <button className="btn primary block" style={{ marginBottom: 12 }} onClick={() => setAdding({})}>+ Add expense</button>
      {err && <div className="alert error">{err}</div>}
      {due.length > 0 && (
        <div className="card" style={{ marginBottom: 12, borderColor: '#e2bf6d' }}>
          <h2 style={{ marginBottom: 6 }}>Recurring expenses due</h2>
          <div className="fin-list">
            {due.map(({ r, date }) => (
              <div key={r.id + date} className="fin-row" style={{ cursor: 'default' }}>
                <div className="fin-row-main"><b>{r.name}</b><span className="small muted">{fmtDay(date)} · {r.category}</span></div>
                <div className="fin-row-amt"><b>{inr(r.amount)}</b><div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}><button className="btn sm primary" onClick={() => postDue(r, date)}>Add now</button><button className="btn sm ghost" onClick={() => postDue(r, date, true)}>Skip</button></div></div>
              </div>
            ))}
          </div>
        </div>
      )}
      <UnrecordedPurchases ctx={ctx} app={app} />
      <MonthNav month={month} setMonth={setMonth} max={d.today.slice(0, 7)} />
      <div className="metrics">
        <Metric accent label="Running costs" value={inr(s.operating.add(s.financeCost))} hint="rent, bills, salaries, interest…" />
        <Metric label="Direct costs" value={inr(s.direct)} hint="ingredients, packaging, consumables" />
        <Metric label="Assets bought" value={inr(s.capex)} hint="equipment, furniture" />
        <Metric label="Owner withdrawals" value={inr(s.withdrawals)} hint="not a business expense" />
        {s.loanRepayment.gt(0) && <Metric label="Loan repaid" value={inr(s.loanRepayment)} hint="principal – not an expense" />}
        <Metric label="Still to pay" value={inr(pending.reduce((a, t) => a.add(t.amount), ZERO))} hint={`${pending.length} unpaid`} />
      </div>
      {byCat.size > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3 style={{ marginBottom: 6 }}>By category</h3>
          <div className="chip-set">{[...byCat].sort((a, b) => b[1].cmp(a[1])).map(([c, v]) => <span key={c} className="badge">{c} · {inr(v)} · {categoryOf('expense', c)?.group.split(' ')[0]}</span>)}</div>
        </div>
      )}
      {pending.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h2 style={{ marginBottom: 6 }}>To pay</h2>
          <TxnRows txns={pending} accounts={d.accounts.accounts} onOpen={setOpen} empty="" />
        </div>
      )}
      <div className="card">
        <h2 style={{ marginBottom: 8 }}>Expenses this month</h2>
        <TxnRows txns={list} accounts={d.accounts.accounts} onOpen={setOpen} empty="No expenses recorded this month." />
      </div>
      <div className="card" style={{ marginTop: 12 }}>
        <div className="card-head"><h2>Recurring expenses</h2><div className="actions"><button className="btn sm" onClick={() => setRec('new')}>+ Add</button></div></div>
        {!d.recurring.items.length ? <p className="muted small">Add rent, salaries, internet… Bowl Sowl reminds you when they're due.</p> : (
          <div className="fin-list">
            {d.recurring.items.map((r) => (
              <button key={r.id} className="fin-row" onClick={() => setRec(r)}>
                <div className="fin-row-main"><b>{r.name}</b><span className="small muted">{r.frequency === 'monthly' ? `every month on day ${r.day}` : `every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][r.day]}`} · {r.category}{r.lastPosted ? ` · last added ${fmtDay(r.lastPosted)}` : ''}</span></div>
                <div className="fin-row-amt"><b>{inr(r.amount)}</b></div>
              </button>
            ))}
          </div>
        )}
      </div>
      {adding && <TxnModal ctx={ctx} type="expense" preset={adding} onClose={() => setAdding(null)} />}
      {open && <TxnModal ctx={ctx} type={open.type} existing={open} onClose={() => setOpen(null)} />}
      {rec && <RecurringModal ctx={ctx} item={rec === 'new' ? undefined : rec} onClose={() => setRec(null)} />}
    </>
  );
}
