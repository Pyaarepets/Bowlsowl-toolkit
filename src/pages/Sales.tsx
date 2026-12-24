import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppData } from '../lib/useData';
import { Metric, Modal } from '../components/ui';
import { Icon, Wordmark } from '../components/Icon';
import { OnlineStatus } from '../components/OnlineOrdering';
import { PushCard } from '../components/PushCard';
import { ApiError, api, ownerToken, type OrderWithUpi } from '../lib/api';
import { monthStats, shiftMonth } from '../lib/sales';
import { Decimal, money, pct } from '../lib/decimal';
import { download, fmtDateTime, toCsv, today } from '../lib/csv';
import { SOURCE_LABEL, fmtDuration, timeTaken, monthKey, paymentLabel, receiptItemName, STATUS_LABEL, type PaidMethod, type Customer, type Order } from '../shared/ordering';
import type { ServerState } from '../lib/ownerSync';
import { waReceipt } from './Counter';

const monthLabel = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const shortTime = (ms: number) => new Date(ms).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function Receipt({ o, onClose }: { o: Order; onClose: () => void }) {
  // Current menu names: older orders stored "Name (description)" – the customer sees the name only.
  const [names, setNames] = useState<Map<string, string>>();
  useEffect(() => { api.menu().then((m) => setNames(new Map(m.items.map((i) => [i.id, i.name])))).catch(() => undefined); }, []);
  return (
    <Modal title={`Receipt ${o.id}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Close</button>{o.customer.phone && <a className="btn" href={waReceipt(o, names)} target="_blank" rel="noreferrer">WhatsApp</a>}<button className="btn primary" onClick={() => window.print()}><Icon name="print" /> Print</button></>}>
      <div className="receipt">
        <div style={{ display: 'flex', justifyContent: 'center' }}><Wordmark height={60} /></div>
        <div className="kv"><span>Order</span><b>{o.id}</b></div>
        <div className="kv"><span>Date</span><span>{fmtDateTime(o.paidAt ?? o.createdAt)}</span></div>
        <div className="kv"><span>Customer</span><span>{[o.customer.name, o.customer.phone].filter(Boolean).join(' · ') || 'Walk-in'}{o.visitNo ? ` · visit #${o.visitNo}` : ''}</span></div>
        <div className="section-title">Items</div>
        {o.items.map((l) => <div key={l.id} className="kv"><span>{l.qty} × {receiptItemName(l, names)} @ {money(new Decimal(l.price))}</span><span className="v">{money(new Decimal(l.lineTotal))}</span></div>)}
        {o.discount && o.subtotal && (
          <>
            <div className="kv"><span>Subtotal</span><span className="v">{money(new Decimal(o.subtotal))}</span></div>
            <div className="kv"><span>Discount{o.discountNote ? ` (${o.discountNote})` : ''}</span><span className="v">− {money(new Decimal(o.discount))}</span></div>
          </>
        )}
        <div className="kv big"><span>Total</span><span className="v">{money(new Decimal(o.total))}</span></div>
        <div className="kv"><span>Payment</span><span>{o.method === 'cash' ? 'Cash' : o.method === 'later' ? 'Pay at pickup' : `UPI to ${o.upiId}`} · {o.status === "awaiting_payment" ? paymentLabel(o) : STATUS_LABEL[o.status]}</span></div>
        <p className="small muted" style={{ textAlign: 'center' }}>Healthy Khao ❤️ Mood Banao 😋</p>
      </div>
    </Modal>
  );
}

export default function Sales({ data, server }: { data: AppData; server: ServerState }) {
  const loggedIn = !!ownerToken.get();
  const [month, setMonth] = useState(monthKey(Date.now()));
  const [orders, setOrders] = useState<OrderWithUpi[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [updated, setUpdated] = useState<number | null>(null);
  const [tab, setTab] = useState<'overview' | 'orders' | 'customers'>('overview');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'visits' | 'spent' | 'last'>('visits');
  const [receipt, setReceipt] = useState<Order | null>(null);

  const load = useCallback(async () => {
    if (!ownerToken.get()) return;
    setLoading(true);
    try {
      const [o, c] = await Promise.all([api.orders(month), api.customers()]);
      setOrders(o.orders);
      setCustomers(c.customers);
      setError('');
      setUpdated(Date.now());
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setLoading(false);
    }
  }, [month]);

  // Refresh every minute while this page is open and visible (keeps Netlify usage low).
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 60000);
    const onVis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [load, loggedIn]);

  // Cost per bowl from this phone's recipes (owner phone) → gross profit.
  const costs = useMemo(() => {
    if (!data.recipes.length) return undefined;
    const m = new Map<string, Decimal | null>();
    for (const r of data.recipes) {
      const c = data.costings.get(r.id);
      m.set(r.id, c && c.complete ? c.totalCost : null);
    }
    return m;
  }, [data.recipes, data.costings]);
  const s = useMemo(() => monthStats(month, orders, customers, costs), [month, orders, customers, costs]);
  const maxDay = Math.max(1, ...s.daily.map((d) => d.revenue.toNumber()));

  const visibleOrders = orders.filter((o) =>
    filter === 'all' ? true : filter === 'unpaid' ? o.status === 'awaiting_payment' : filter === 'cancelled' ? o.status === 'cancelled' : o.status === 'paid' && o.method === filter,
  );
  const monthCounts = new Map<string, number>();
  for (const o of orders) if (o.status === 'paid' && o.customer.phone) monthCounts.set(o.customer.phone, (monthCounts.get(o.customer.phone) ?? 0) + 1);
  const custList = customers
    .filter((c) => !q || `${c.phone} ${c.name ?? ''}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (sort === 'visits' ? b.visits - a.visits : sort === 'spent' ? new Decimal(b.spent).cmp(a.spent) : b.lastVisit - a.lastVisit));

  const act = async (o: Order, what: 'paid' | 'cancel', how?: PaidMethod) => {
    if (what === 'cancel' && !confirm(`Cancel unpaid order ${o.id}?`)) return;
    if (what === 'paid' && !confirm(`Mark ${o.id} (${money(new Decimal(o.total))}) as paid${how ? ` by ${how === 'cash' ? 'cash' : 'UPI'}` : ''}? ${how === 'cash' || (!how && o.method === 'cash') ? '' : 'Check your UPI app first.'}`)) return;
    try {
      await (what === 'paid' ? api.markPaid(o.id, how) : api.cancel(o.id));
      load();
    } catch (e) {
      setError((e as ApiError).message);
    }
  };

  const remove = async (o: Order) => {
    const who = [o.customer.name, o.customer.phone].filter(Boolean).join(' · ') || 'walk-in';
    const msg =
      `Delete order ${o.id}?\n\n${money(new Decimal(o.total))} · ${who}\n${o.items.map((l) => `${l.qty}× ${l.name}`).join(', ')}\n\n` +
      (o.status === 'paid' ? 'It will be removed from sales and from this customer\'s visits. ' : '') +
      'Use this for test or mistaken orders only.';
    if (!confirm(msg)) return;
    try {
      await api.deleteOrder(o.id);
      load();
    } catch (e) {
      setError((e as ApiError).message);
    }
  };

  const exportOrders = () =>
    download(`bowl-sowl-orders-${month}.csv`, toCsv([
      ['Order', 'Date', 'Status', 'Payment', 'Customer mobile', 'Customer name', 'Visit no.', 'Items', 'Subtotal (₹)', 'Discount (₹)', 'Discount reason', 'Total (₹)'],
      ...orders.map((o) => [o.id, new Date(o.paidAt ?? o.createdAt).toISOString(), STATUS_LABEL[o.status], o.method.toUpperCase(), o.customer.phone, o.customer.name, o.visitNo, o.items.map((l) => `${l.qty}x ${l.name}`).join('; '), o.subtotal ?? o.total, o.discount ?? '0.00', o.discountNote ?? '', o.total]),
    ]));
  const exportCustomers = () =>
    download(`bowl-sowl-customers-${today()}.csv`, toCsv([
      ['Mobile', 'Name', 'Total visits', `Visits in ${month}`, 'Total spent (₹)', 'First visit', 'Last visit'],
      ...custList.map((c) => [c.phone, c.name, c.visits, monthCounts.get(c.phone) ?? 0, c.spent, new Date(c.firstVisit).toISOString().slice(0, 10), new Date(c.lastVisit).toISOString().slice(0, 10)]),
    ]));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Sales & customers</h1>
          <div className="sub">{updated ? `Updated ${shortTime(updated)} · refreshes every minute` : 'Orders from the counter phone'}</div>
        </div>
        <div className="actions">
          <button className="btn" onClick={load} disabled={!loggedIn || loading}>↻ Refresh</button>
        </div>
      </div>
      <OnlineStatus data={data} server={server} compact />
      <PushCard compact />
      {loggedIn && (
        <>
          {error && <div className="alert error">{error}</div>}
          <div className="row" style={{ marginBottom: 12 }}>
            <button className="btn sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
            <b style={{ minWidth: 140, textAlign: 'center' }}>{monthLabel(month)}</b>
            <button className="btn sm" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= monthKey(Date.now())} aria-label="Next month">›</button>
            <span className="spacer" />
            <div className="seg">
              {(['overview', 'orders', 'customers'] as const).map((t) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
            </div>
          </div>

          {tab === 'overview' && (
            <>
              <div className="metrics">
                <Metric accent label="Sales" value={money(s.revenue)} hint={`${s.paid} paid order${s.paid === 1 ? '' : 's'}`} />
                <Metric label="Customers" value={s.uniqueCustomers} hint={`${s.newCustomers} new · ${s.returningCustomers} returning`} />
                <Metric label="Repeat this month" value={s.repeatCustomers} hint="came 2+ times" />
                <Metric label="UPI" value={money(s.upi.amount)} hint={`${s.upi.orders} order${s.upi.orders === 1 ? "" : "s"}`} />
                <Metric label="Cash" value={money(s.cash.amount)} hint={`${s.cash.orders} order${s.cash.orders === 1 ? "" : "s"}`} />
                <Metric label="Average order" value={s.avgOrder ? money(s.avgOrder) : '—'} hint={s.walkIns ? `${s.walkIns} walk-in without number` : undefined} />
                {s.grossProfit && (
                  <Metric label="Gross profit (est.)" value={money(s.grossProfit.value)} hint={s.grossProfit.complete ? (s.revenue.gt(0) ? `${pct(s.grossProfit.value.div(s.revenue).mul(100))} margin · current recipe costs` : 'current recipe costs') : '⚠ some items have no cost'} />
                )}
              </div>
              {(s.unpaid > 0 || s.cancelled > 0) && <p className="small muted">{s.unpaid} unpaid UPI order(s) · {s.cancelled} cancelled – not included in sales.</p>}
              <div className="grid grid-2">
                <div className="card">
                  <h2 style={{ marginBottom: 8 }}>Sales per day</h2>
                  {!s.daily.length ? <p className="muted small">No paid orders yet.</p> : (
                    <div className="bars">
                      {s.daily.map((d) => (
                        <div key={d.day} className="bar-row">
                          <span className="small">{new Date(d.day + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</span>
                          <div className="bar-track"><div style={{ width: `${(d.revenue.toNumber() / maxDay) * 100}%` }} /></div>
                          <span className="small num">{money(d.revenue)} · {d.orders}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="card">
                  <h2 style={{ marginBottom: 8 }}>Top customers</h2>
                  {!s.topCustomers.length ? <p className="muted small">Customers appear here once they pay with their number.</p> : (
                    <table><tbody>
                      {s.topCustomers.map((c) => (
                        <tr key={c.phone}>
                          <td><b>{c.name || c.phone}</b>{c.name && <div className="small muted">{c.phone}</div>}</td>
                          <td className="num">{c.orders}× this month{c.allTimeVisits ? <div className="small muted">{c.allTimeVisits} visits total</div> : null}</td>
                          <td className="num">{money(c.spent)}</td>
                        </tr>
                      ))}
                    </tbody></table>
                  )}
                </div>
                <div className="card">
                  <h2 style={{ marginBottom: 8 }}>Best sellers</h2>
                  {!s.topItems.length ? <p className="muted small">No items sold yet.</p> : (
                    <table><tbody>
                      {s.topItems.map((i) => <tr key={i.id}><td>{i.name}</td><td className="num">{i.qty} sold</td><td className="num">{money(i.revenue)}</td></tr>)}
                    </tbody></table>
                  )}
                </div>
              </div>
            </>
          )}

          {tab === 'orders' && (
            <div className="card">
              <div className="toolbar">
                <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter orders">
                  <option value="all">All orders ({orders.length})</option>
                  <option value="upi">Paid by UPI</option>
                  <option value="cash">Paid in cash</option>
                  <option value="unpaid">Unpaid</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                <span className="spacer" />
                <button className="btn sm" onClick={exportOrders} disabled={!orders.length}><Icon name="download" size={15} /> CSV</button>
              </div>
              {!visibleOrders.length ? <p className="muted">No orders.</p> : (
                <div className="order-list">
                  {visibleOrders.map((o) => {
                    const who = o.customer.name || (o.customer.phone ? '' : 'Walk-in');
                    return (
                      <div key={o.id} className={'order-row' + (o.status === 'cancelled' ? ' cancelled' : '')}>
                        <div className="order-row-top">
                          <div className="order-row-who">
                            {who && <b>{who}</b>}
                            {o.customer.phone && <a href={`tel:+91${o.customer.phone}`}>{o.customer.phone}</a>}
                            {o.visitNo ? <span className={'badge' + (o.visitNo === 1 ? '' : ' green')}>{o.visitNo === 1 ? 'new' : `visit #${o.visitNo}`}</span> : null}
                          </div>
                          <b className="order-row-total">{money(new Decimal(o.total))}{o.discount && <small className="discount-tag" style={{ display: 'block', fontSize: '0.75rem' }}>🏷️ −{money(new Decimal(o.discount))}</small>}</b>
                        </div>
                        <div className="order-row-items">{o.items.map((l) => `${l.qty}× ${l.name}`).join(', ')}</div>
                        {o.note && <div className="order-row-note">📝 {o.note}</div>}
                        <div className="order-row-meta small muted">{o.token ? `#${o.token} · ` : ''}{shortTime(o.paidAt ?? o.createdAt)} · {o.id}{o.source && SOURCE_LABEL[o.source] ? ` · ${SOURCE_LABEL[o.source]}` : ''}{timeTaken(o) !== null ? ` · ⏱ took ${fmtDuration(timeTaken(o)!)}` : ''}</div>
                        <div className="order-row-actions">
                          <span className={'badge ' + (o.status === 'paid' ? 'green' : o.status === 'cancelled' ? '' : 'amber')}>{paymentLabel(o)}</span>
                          {o.status === 'awaiting_payment' && (
                            <>
                              {o.method === 'later' ? (
                                <>
                                  <button className="btn sm" onClick={() => act(o, 'paid', 'cash')}>Paid cash</button>
                                  <button className="btn sm" onClick={() => act(o, 'paid', 'upi')}>Paid UPI</button>
                                </>
                              ) : <button className="btn sm" onClick={() => act(o, 'paid')}>Paid</button>}
                              <button className="btn sm ghost danger" onClick={() => act(o, 'cancel')}>Cancel</button>
                            </>
                          )}
                          <span className="spacer" />
                          {o.customer.phone && loggedIn && <a className="btn sm" href={`#/counter/for/${o.customer.phone}`} aria-label={`New order for ${o.customer.name || o.customer.phone}`}>+ Order</a>}
                          <button className="btn ghost sm" onClick={() => setReceipt(o)} aria-label="Receipt"><Icon name="print" size={15} /></button>
                          <button className="btn ghost sm danger" onClick={() => remove(o)} aria-label={`Delete order ${o.id}`}><Icon name="trash" size={15} /></button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'customers' && (
            <div className="card">
              <div className="toolbar">
                <input type="search" placeholder="Search number or name…" value={q} onChange={(e) => setQ(e.target.value)} />
                <select value={sort} onChange={(e) => setSort(e.target.value as never)} aria-label="Sort customers">
                  <option value="visits">Most visits</option>
                  <option value="spent">Most spent</option>
                  <option value="last">Recently visited</option>
                </select>
                <button className="btn sm" onClick={exportCustomers} disabled={!customers.length}><Icon name="download" size={15} /> CSV</button>
              </div>
              <p className="small muted" style={{ marginTop: 0 }}>{customers.length} customers in total · {customers.filter((c) => c.visits >= 2).length} have come back at least once.</p>
              {!custList.length ? <p className="muted">No customers yet.</p> : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Customer</th><th className="num">Visits</th><th className="num">{monthLabel(month).split(' ')[0]}</th><th className="num">Spent</th><th>Last visit</th></tr></thead>
                    <tbody>
                      {custList.map((c) => (
                        <tr key={c.phone}>
                          <td><b>{c.name || '—'}</b> {c.visits >= 2 && <span className="badge green">Repeat</span>}<div className="small"><a href={`tel:+91${c.phone}`}>{c.phone}</a></div>{loggedIn && <a className="btn sm" style={{ marginTop: 4 }} href={`#/counter/for/${c.phone}`} aria-label={`New order for ${c.name || c.phone}`}>+ Order</a>}</td>
                          <td className="num"><b>{c.visits}</b></td>
                          <td className="num">{monthCounts.get(c.phone) ?? 0}</td>
                          <td className="num">{money(new Decimal(c.spent))}</td>
                          <td className="small nowrap">{new Date(c.lastVisit).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {receipt && <Receipt o={receipt} onClose={() => setReceipt(null)} />}
    </>
  );
}
