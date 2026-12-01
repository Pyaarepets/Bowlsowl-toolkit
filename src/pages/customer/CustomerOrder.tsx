import { useCallback, useEffect, useState } from 'react';
import { CustomerShell } from './CustomerShell';
import { Qr } from '../../components/Qr';
import { ApiError, api, myOrders } from '../../lib/api';
import { Decimal, money } from '../../lib/decimal';
import { fmtDateTime } from '../../lib/csv';
import { STATUS_LABEL, type CustomerOrderView, type OrderStatus } from '../../shared/ordering';

function useCustomerOrder(id: string) {
  const token = myOrders.token(id);
  const [order, setOrder] = useState<CustomerOrderView | null>(null);
  const [error, setError] = useState(token ? '' : 'This order was placed on another phone or browser.');
  const load = useCallback(() => {
    if (!token) return;
    api.getOrder(id, token).then((r) => { setOrder(r.order); setError(''); }).catch((e: ApiError) => setError(e.message));
  }, [id, token]);
  useEffect(load, [load]);
  return { order, setOrder, error, token, reload: load };
}

const STEPS: { key: OrderStatus; label: string }[] = [
  { key: 'payment_to_verify', label: 'Payment sent' },
  { key: 'paid', label: 'Payment confirmed' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready', label: 'Ready' },
];
const ORDER_OF: OrderStatus[] = ['awaiting_payment', 'payment_to_verify', 'paid', 'preparing', 'ready', 'completed'];

function Receipt({ o }: { o: CustomerOrderView }) {
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="card-head"><h2>Order {o.id}</h2><span className="small muted">{fmtDateTime(o.createdAt)}</span></div>
      {o.items.map((l) => (
        <div key={l.id} className="kv"><span>{l.qty} × {l.name}</span><span className="v">{money(new Decimal(l.lineTotal))}</span></div>
      ))}
      <div className="kv big"><span>Total</span><span className="v">{money(new Decimal(o.total))}</span></div>
      <p className="small muted" style={{ margin: 0 }}>{o.customer.name} · {o.customer.phone}{o.customer.note && ` · ${o.customer.note}`}{o.utr && ` · UTR ${o.utr}`}</p>
    </div>
  );
}

/** Pay screen (UPI QR + UTR) and live status in one page. */
export default function CustomerOrder({ id }: { id: string }) {
  const { order: o, setOrder, error, token, reload } = useCustomerOrder(id);
  const [utr, setUtr] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);

  const live = o && ['payment_to_verify', 'paid', 'preparing', 'ready'].includes(o.status);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), 15000);
    return () => clearInterval(t);
  }, [live, reload]);

  const submit = async () => {
    if (!o || !token) return;
    setErr('');
    setBusy(true);
    try {
      setOrder((await api.submitUtr(o.id, token, utr)).order);
      window.scrollTo(0, 0);
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!o || !token || !confirm('Cancel this order?')) return;
    try { setOrder((await api.cancel(o.id, token)).order); } catch (e) { setErr((e as ApiError).message); }
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  };

  return (
    <CustomerShell back={{ href: '#/order', label: 'Menu' }}>
      {error && <div className="alert error">{error} <a href="#/order/my">My orders</a></div>}
      {!o && !error && <div className="empty">Loading your order…</div>}
      {o && (o.status === 'awaiting_payment' || o.status === 'rejected') && (
        <>
          <div className="pay-card">
            {o.status === 'rejected' && (
              <div className="alert error" style={{ textAlign: 'left' }}>
                <b>We couldn't find this payment.</b> {o.rejectReason} Please check the reference number and submit it again, or contact us.
              </div>
            )}
            <div className="small muted">Pay to {o.payeeName}</div>
            <div className="pay-amount">{money(new Decimal(o.total))}</div>
            <div className="small muted" style={{ marginBottom: 10 }}>Order {o.id}</div>
            <Qr text={o.upiUri} size={230} label={`UPI QR code to pay ${o.total} rupees`} />
            <a className="btn primary block" href={o.upiUri} style={{ marginTop: 12 }}>Open UPI app to pay</a>
            <button className="btn ghost sm" onClick={() => copy(o.upiId)} style={{ marginTop: 6 }}>
              UPI ID: <b>{o.upiId}</b> {copied ? '✓ copied' : '(copy)'}
            </button>
            <ol className="small pay-steps">
              <li>Scan the QR with PhonePe / GPay / Paytm, or tap <b>Open UPI app</b>.</li>
              <li>Pay exactly <b>{money(new Decimal(o.total))}</b>.</li>
              <li>Copy the <b>UTR / UPI reference</b> (12 digits) from the payment receipt and enter it below.</li>
            </ol>
          </div>
          <div className="card" style={{ marginTop: 12 }}>
            <label className="field">
              <span>UTR / UPI reference number</span>
              <input value={utr} onChange={(e) => setUtr(e.target.value)} inputMode="text" autoComplete="off" placeholder="e.g. 412356789012" maxLength={40} />
              <small className="help">PhonePe: History → this payment → UTR. GPay: payment details → UPI transaction ID.</small>
            </label>
            {err && <div className="alert error" style={{ marginTop: 10 }}>{err}</div>}
            <button className="btn primary block" style={{ marginTop: 10 }} onClick={submit} disabled={busy || !utr.trim()}>
              {busy ? 'Sending…' : "I've paid – confirm my order"}
            </button>
            {o.status === 'awaiting_payment' && <button className="btn ghost sm block" style={{ marginTop: 6 }} onClick={cancel}>Cancel order</button>}
          </div>
          <Receipt o={o} />
        </>
      )}
      {o && !(o.status === 'awaiting_payment' || o.status === 'rejected') && (
        <>
          <div className="status-hero">
            {o.status === 'cancelled' ? (
              <><div className="status-icon">✕</div><h1>Order cancelled</h1></>
            ) : o.status === 'completed' ? (
              <><div className="status-icon ok">✓</div><h1>Enjoy your meal!</h1><p className="muted">Thank you for ordering from {o.payeeName}.</p></>
            ) : o.status === 'payment_to_verify' ? (
              <><div className="status-icon wait">⏳</div><h1>Checking your payment</h1><p className="muted">We'll confirm in a few minutes. This page updates automatically.</p></>
            ) : (
              <><div className="status-icon ok">✓</div><h1>{o.status === 'ready' ? 'Your order is ready!' : 'Order confirmed'}</h1><p className="muted">{STATUS_LABEL[o.status]}</p></>
            )}
          </div>
          {o.status !== 'cancelled' && (
            <ol className="progress" aria-label="Order progress">
              {STEPS.map((s) => (
                <li key={s.key} className={ORDER_OF.indexOf(o.status) >= ORDER_OF.indexOf(s.key) ? 'done' : ''}>{s.label}</li>
              ))}
            </ol>
          )}
          <Receipt o={o} />
          <a className="btn block" href="#/order" style={{ marginTop: 12 }}>Order something else</a>
        </>
      )}
    </CustomerShell>
  );
}

export function MyOrders() {
  const list = myOrders.list();
  const [state, setState] = useState<Record<string, OrderStatus>>({});
  useEffect(() => {
    list.slice(0, 10).forEach((r) => api.getOrder(r.id, r.token).then((x) => setState((s) => ({ ...s, [r.id]: x.order.status }))).catch(() => {}));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <CustomerShell back={{ href: '#/order', label: 'Menu' }}>
      <h1 style={{ marginBottom: 12 }}>My orders</h1>
      {!list.length ? (
        <div className="empty"><h3>No orders yet</h3><a className="btn primary" href="#/order">See the menu</a></div>
      ) : (
        <div className="card" style={{ padding: 8 }}>
          {list.map((r) => (
            <a key={r.id} href={'#/order/pay/' + r.id} className="cart-line" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div><b>{r.id}</b><div className="small muted">{fmtDateTime(r.createdAt)}</div></div>
              <span className="badge">{state[r.id] ? STATUS_LABEL[state[r.id]] : '…'}</span>
              <b className="num">{money(new Decimal(r.total))}</b>
            </a>
          ))}
        </div>
      )}
    </CustomerShell>
  );
}
