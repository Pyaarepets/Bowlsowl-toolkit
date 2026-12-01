import { useState } from 'react';
import type { AppData } from '../lib/useData';
import { Icon, Wordmark } from '../components/Icon';
import { Metric, Modal } from '../components/ui';
import { OnlineStatus } from '../components/OnlineOrdering';
import { PushCard } from '../components/PushCard';
import { api, ownerToken } from '../lib/api';
import { refreshOrders, useOrderPolling, useOrdersState, ordersStore } from '../lib/ownerSync';
import { Decimal, money } from '../lib/decimal';
import { fmtDateTime } from '../lib/csv';
import { NEXT_STATUSES, STATUS_LABEL, type Order, type OrderStatus } from '../shared/ordering';
import type { ServerState } from '../lib/ownerSync';

const TABS: { key: string; label: string; statuses: OrderStatus[] }[] = [
  { key: 'action', label: 'Needs action', statuses: ['payment_to_verify', 'paid', 'preparing', 'ready'] },
  { key: 'unpaid', label: 'Unpaid', statuses: ['awaiting_payment', 'rejected'] },
  { key: 'done', label: 'Done', statuses: ['completed', 'cancelled'] },
  { key: 'all', label: 'All', statuses: [] },
];

const ACTION_LABEL: Partial<Record<OrderStatus, string>> = {
  paid: '✓ Payment received',
  rejected: 'Payment not found',
  preparing: 'Start preparing',
  ready: 'Mark ready',
  completed: 'Done / delivered',
  cancelled: 'Cancel order',
};

export const STATUS_CLASS: Record<OrderStatus, string> = {
  awaiting_payment: '',
  payment_to_verify: 'amber',
  paid: 'green',
  preparing: 'green',
  ready: 'green',
  completed: '',
  rejected: 'red',
  cancelled: '',
};

function ago(ms: number) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : fmtDateTime(ms);
}

function waLink(o: Order) {
  const text =
    o.status === 'ready' ? `Hi ${o.customer.name}, your Bowl Sowl order ${o.id} is ready! 🥣`
    : o.status === 'rejected' ? `Hi ${o.customer.name}, we couldn't find your payment for Bowl Sowl order ${o.id} (₹${o.total}). Could you please check the UTR?`
    : `Hi ${o.customer.name}, thank you for your Bowl Sowl order ${o.id} (₹${o.total}).`;
  return `https://wa.me/91${o.customer.phone}?text=${encodeURIComponent(text)}`;
}

export function ReceiptModal({ o, onClose }: { o: Order; onClose: () => void }) {
  return (
    <Modal title={`Receipt ${o.id}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" onClick={() => window.print()}><Icon name="print" /> Print</button></>}>
      <div className="receipt">
        <div style={{ display: 'flex', justifyContent: 'center' }}><Wordmark height={60} /></div>
        <div className="kv"><span>Order</span><b>{o.id}</b></div>
        <div className="kv"><span>Date</span><span>{fmtDateTime(o.createdAt)}</span></div>
        <div className="kv"><span>Customer</span><span>{o.customer.name} · {o.customer.phone}</span></div>
        {o.customer.note && <div className="kv"><span>Note</span><span>{o.customer.note}</span></div>}
        <div className="section-title">Items</div>
        {o.items.map((l) => <div key={l.id} className="kv"><span>{l.qty} × {l.name} @ {money(new Decimal(l.price))}</span><span className="v">{money(new Decimal(l.lineTotal))}</span></div>)}
        <div className="kv big"><span>Total</span><span className="v">{money(new Decimal(o.total))}</span></div>
        <div className="kv"><span>Payment</span><span>UPI to {o.upiId}{o.utr ? ` · UTR ${o.utr}` : ''}</span></div>
        <div className="kv"><span>Status</span><b>{STATUS_LABEL[o.status]}</b></div>
        <p className="small muted" style={{ textAlign: 'center' }}>Healthy Bites ♥ Happy Souls</p>
      </div>
    </Modal>
  );
}

function OrderCard({ o, onReceipt }: { o: Order; onReceipt: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const act = async (s: OrderStatus) => {
    let note: string | undefined;
    if (s === 'rejected') {
      note = prompt('Why? (shown to the customer)', 'Payment not received in PhonePe') ?? undefined;
      if (!note) return;
    }
    if (s === 'cancelled' && !confirm(`Cancel order ${o.id}?`)) return;
    if (s === 'paid' && o.status === 'awaiting_payment' && !confirm('Mark as paid without a UPI reference (e.g. paid in cash)?')) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api.setStatus(o.id, s, note);
      ordersStore.set({ orders: ordersStore.get().orders.map((x) => (x.id === o.id ? r.order : x)) });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={'order-card' + (o.status === 'payment_to_verify' ? ' attention' : '')}>
      <div className="row">
        <b>{o.id}</b>
        <span className={'badge ' + STATUS_CLASS[o.status]}>{STATUS_LABEL[o.status]}</span>
        <span className="spacer" />
        <span className="small muted">{ago(o.createdAt)}</span>
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <b>{o.customer.name}</b>
        <a href={`tel:+91${o.customer.phone}`} className="small">📞 {o.customer.phone}</a>
        <a href={waLink(o)} target="_blank" rel="noreferrer" className="small">WhatsApp</a>
      </div>
      <ul className="order-lines">
        {o.items.map((l) => <li key={l.id}><b>{l.qty} ×</b> {l.name} <span className="muted">{money(new Decimal(l.lineTotal))}</span></li>)}
      </ul>
      {o.customer.note && <div className="small" style={{ background: 'var(--cream)', padding: '6px 8px', borderRadius: 8 }}>📝 {o.customer.note}</div>}
      <div className="row" style={{ marginTop: 8 }}>
        <b style={{ fontSize: '1.15rem' }}>{money(new Decimal(o.total))}</b>
        {o.utr && <span className="small">UTR <b className="utr" onClick={() => navigator.clipboard?.writeText(o.utr!)} title="Tap to copy">{o.utr}</b></span>}
      </div>
      {o.duplicateUtrOf && <div className="alert error" style={{ margin: '8px 0 0' }}>⚠ This UTR was already used on order <b>{o.duplicateUtrOf}</b>. Check carefully before confirming.</div>}
      {o.status === 'payment_to_verify' && <div className="small muted" style={{ marginTop: 4 }}>Open PhonePe → History and find <b>{money(new Decimal(o.total))}</b> with this UTR, then confirm.</div>}
      {o.rejectReason && <div className="small" style={{ color: 'var(--red)' }}>Reason: {o.rejectReason}</div>}
      {err && <div className="alert error" style={{ margin: '8px 0 0' }}>{err}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        {NEXT_STATUSES[o.status].map((s) => (
          <button key={s} className={'btn sm ' + (s === 'paid' || (s !== 'cancelled' && s !== 'rejected' && NEXT_STATUSES[o.status][0] === s) ? 'primary' : s === 'rejected' || s === 'cancelled' ? 'danger' : '')} disabled={busy} onClick={() => act(s)}>
            {ACTION_LABEL[s]}
          </button>
        ))}
        <span className="spacer" />
        <button className="btn sm ghost" onClick={onReceipt}><Icon name="print" size={15} /> Receipt</button>
      </div>
    </div>
  );
}

export default function Orders({ data, server }: { data: AppData; server: ServerState }) {
  const loggedIn = !!ownerToken.get();
  useOrderPolling(loggedIn, 30000);
  const { orders, loading, error, lastFetch } = useOrdersState();
  const [tab, setTab] = useState('action');
  const [receipt, setReceipt] = useState<Order | null>(null);
  const t = TABS.find((x) => x.key === tab)!;
  const list = orders.filter((o) => !t.statuses.length || t.statuses.includes(o.status));
  const today = new Date().toDateString();
  const todays = orders.filter((o) => new Date(o.createdAt).toDateString() === today);
  const paidStatuses: OrderStatus[] = ['paid', 'preparing', 'ready', 'completed'];
  const revenue = todays.filter((o) => paidStatuses.includes(o.status)).reduce((a, o) => a.add(new Decimal(o.total)), new Decimal(0));
  const count = (k: string) => {
    const s = TABS.find((x) => x.key === k)!.statuses;
    return orders.filter((o) => !s.length || s.includes(o.status)).length;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Orders</h1>
          <div className="sub">{lastFetch ? `Updated ${ago(lastFetch)} · refreshes every 30 s` : 'Customer orders from your online menu'}</div>
        </div>
        <div className="actions">
          <button className="btn" onClick={refreshOrders} disabled={!loggedIn || loading}>↻ Refresh</button>
        </div>
      </div>
      <OnlineStatus data={data} server={server} compact />
      <PushCard compact />
      {loggedIn && (
        <>
          {error && <div className="alert error">{error}</div>}
          <div className="metrics">
            <Metric accent label="Need action" value={count('action')} hint="verify payment / prepare" />
            <Metric label="Orders today" value={todays.length} />
            <Metric label="Paid today" value={money(revenue)} hint="confirmed payments" />
          </div>
          <div className="seg" style={{ marginBottom: 12, display: 'flex', flexWrap: 'wrap' }}>
            {TABS.map((x) => <button key={x.key} className={tab === x.key ? 'on' : ''} onClick={() => setTab(x.key)}>{x.label} ({count(x.key)})</button>)}
          </div>
          {!list.length ? (
            <div className="card empty">{loading && !lastFetch ? 'Loading orders…' : tab === 'action' ? 'Nothing to do right now 🎉' : 'No orders here.'}</div>
          ) : (
            <div className="order-grid">{list.map((o) => <OrderCard key={o.id} o={o} onReceipt={() => setReceipt(o)} />)}</div>
          )}
        </>
      )}
      {receipt && <ReceiptModal o={orders.find((x) => x.id === receipt.id) ?? receipt} onClose={() => setReceipt(null)} />}
    </>
  );
}
