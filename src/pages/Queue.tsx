import { useEffect, useState } from 'react';
import { Qr } from '../components/Qr';
import { Modal } from '../components/ui';
import { ApiError, api, type OrderWithUpi } from '../lib/api';
import { Decimal, money } from '../lib/decimal';
import { applyOrder, minutesWaiting, refreshQueue, useQueue } from '../lib/useQueue';
import { PREP_LABEL, QUEUE_LATE_MINUTES, SOURCE_LABEL, discountTotal, fmtDuration, isOnline, timeTaken, paymentLabel, type Order, type PaidMethod, type PrepStatus } from '../shared/ordering';
import { DiscountBox, NO_DISCOUNT, type DiscountValue } from '../components/DiscountBox';

const NEXT: Record<Exclude<PrepStatus, 'done'>, { to: PrepStatus; label: string }> = {
  new: { to: 'making', label: 'Start making' },
  making: { to: 'ready', label: 'Ready' },
  ready: { to: 'done', label: '✓ Handed over' },
};

const who = (o: Order) => o.customer.name || (o.customer.phone ? o.customer.phone : 'Walk-in');

/** Kitchen to-do list: every order until it is handed over, oldest first, with notes. */
export type QueueTab = 'all' | 'counter' | 'online';

export default function Queue({ tab = 'all' }: { tab?: QueueTab }) {
  const all = useQueue(15000);
  // Tabs: counter orders vs online orders (from the customer's own phone)
  const pick = (l: OrderWithUpi[]) => (tab === 'all' ? l : l.filter((o) => isOnline(o) === (tab === 'online')));
  const q = { ...all, open: pick(all.open), done: pick(all.done) };
  const onlineCount = all.open.filter(isOnline).length;
  const [, setNow] = useState(0);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []); // live ⏱ timers
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [qr, setQr] = useState<OrderWithUpi | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [handOver, setHandOver] = useState<OrderWithUpi | null>(null);
  // Discount on an unpaid order; `back` = reopen the hand-over screen afterwards
  const [disc, setDisc] = useState<{ o: OrderWithUpi; v: DiscountValue; back: boolean } | null>(null);
  const openDiscount = (o: OrderWithUpi, back = false) => { setHandOver(null); setDisc({ o, v: o.discount ? { amount: o.discount, note: o.discountNote ?? '' } : NO_DISCOUNT, back }); };
  const saveDiscount = async () => {
    if (!disc) return;
    const { o, v, back } = disc;
    setBusy(o.id);
    setErr('');
    try {
      const r = await api.discount(o.id, v.amount.trim() || '0', v.note.trim() || undefined);
      applyOrder(r.order);
      setDisc(null);
      if (back) setHandOver(r.order);
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy('');
      refreshQueue();
    }
  };

  const run = async (o: Order, f: () => Promise<{ order: OrderWithUpi }>) => {
    setBusy(o.id);
    setErr('');
    try {
      applyOrder((await f()).order);
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy('');
      refreshQueue();
    }
  };
  const step = (o: Order, to: PrepStatus) => run(o, () => api.prep(o.id, to));
  // Handing over an unpaid order: first show what to collect (cash) or check (UPI).
  const next = (o: OrderWithUpi, to: PrepStatus) => (to === 'done' && o.status === 'awaiting_payment' ? setHandOver(o) : step(o, to));
  /** `how`: how the money actually came – cash or UPI (needed for pay-later orders). */
  const paidAndHandOver = (o: Order, how: PaidMethod) => {
    setHandOver(null);
    run(o, async () => { await api.markPaid(o.id, how); return api.prep(o.id, 'done'); });
  };
  const paid = (o: Order, how: PaidMethod = o.method === 'cash' ? 'cash' : 'upi') => {
    const what = how === 'cash' ? `Did you receive ${money(new Decimal(o.total))} cash for #${o.token}?` : `Did ${money(new Decimal(o.total))} for #${o.token} arrive in your UPI / BharatPe app?`;
    if (confirm(what)) run(o, async () => { const r = await api.markPaid(o.id, how); setQr(null); return r; });
  };
  const payButtons = (o: Order) => (o.method === 'later' ? (
    <>
      <button className="btn sm" disabled={busy === o.id} onClick={() => paid(o, 'cash')}>✓ Paid cash</button>
      <button className="btn sm" disabled={busy === o.id} onClick={() => paid(o, 'upi')}>✓ Paid UPI</button>
    </>
  ) : <button className="btn sm" disabled={busy === o.id} onClick={() => paid(o)}>✓ Paid</button>);
  const cancel = (o: Order) => {
    if (confirm(`Cancel unpaid order #${o.token} (${money(new Decimal(o.total))})?`)) run(o, () => api.cancel(o.id));
  };

  const taken = q.done.map(timeTaken).filter((t): t is number => t !== null);
  const avgTaken = taken.length ? Math.round(taken.reduce((a, t) => a + t, 0) / taken.length) : null;
  const unpaid = q.open.filter((o) => o.status === 'awaiting_payment').length;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Order queue</h1>
          <div className="sub">{q.open.length ? `${q.open.length} to make${unpaid ? ` · ${unpaid} payment${unpaid === 1 ? '' : 's'} to check` : ''} · oldest first` : 'All orders handed over'}</div>
        </div>
        <div className="actions">
          <button className="btn sm" onClick={() => refreshQueue()}>↻ Refresh</button>
          <a className="btn sm primary" href="#/counter">+ New order</a>
        </div>
      </div>
      <div className="queue-tabs" role="tablist">
        <a role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} href="#/queue">All ({all.open.length})</a>
        <a role="tab" aria-selected={tab === 'counter'} className={tab === 'counter' ? 'on' : ''} href="#/queue/counter">Counter ({all.open.length - onlineCount})</a>
        <a role="tab" aria-selected={tab === 'online'} className={'online' + (tab === 'online' ? ' on' : '') + (onlineCount ? ' has' : '')} href="#/queue/online">🌐 Online ({onlineCount})</a>
      </div>
      {err && <div className="alert error">{err}</div>}
      {q.error && !q.loadedAt && <div className="alert error">{q.error}</div>}
      {!q.loadedAt && !q.error && <div className="empty">Loading orders…</div>}
      {q.loadedAt > 0 && !q.open.length && <div className="card empty"><h3>Nothing waiting 🎉</h3><p>{tab === 'online' ? 'Orders customers place from their phone (Scan to order) appear here.' : 'New orders appear here.'}</p></div>}

      <div className="queue-list">
        {q.open.map((o) => {
          const mins = minutesWaiting(o, q.skew);
          const late = mins >= QUEUE_LATE_MINUTES && o.prep !== 'ready';
          const nx = NEXT[(o.prep ?? 'new') as Exclude<PrepStatus, 'done'>];
          const label = nx.to !== 'done' ? nx.label : o.status === 'paid' ? `✓ Handed over · paid ${o.method === 'cash' ? 'cash' : 'online'}` : o.method === 'cash' ? `Collect ${money(new Decimal(o.total))} & hand over` : o.method === 'later' ? 'Collect payment & hand over' : 'Check UPI & hand over';
          return (
            <div key={o.id} className={'queue-card' + (late ? ' late' : '') + (o.prep === 'ready' ? ' ready' : '') + (isOnline(o) ? ' online' : '')} data-testid="queue-card">
              {isOnline(o) && <div className="online-tag">🌐 ONLINE ORDER</div>}
              <div className="queue-top">
                <span className="queue-token">#{o.token ?? '–'}</span>
                <div className="queue-who">
                  <b>{who(o)}</b>
                  <span className="small muted">{new Date(o.createdAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}{o.source && SOURCE_LABEL[o.source] ? ` · ${SOURCE_LABEL[o.source]}` : ''}</span>
                </div>
                <span className={'queue-timer' + (late ? ' late' : '')} aria-label="Time since the order came in">⏱ {fmtDuration(Date.now() + q.skew - o.createdAt)}</span>
                <span className={'badge prep-' + (o.prep ?? 'new')}>{PREP_LABEL[o.prep ?? 'new']}</span>
              </div>
              <ul className="queue-items">
                {o.items.map((l) => <li key={l.id}><b>{l.qty} ×</b> {l.name}</li>)}
              </ul>
              {o.note && <div className="queue-note">📝 {o.note}</div>}
              <div className="queue-pay">
                <span className={'badge ' + (o.status === 'paid' ? 'green' : 'amber')}>{paymentLabel(o)}</span>
                <b>{money(new Decimal(o.total))}</b>
                {o.discount && <span className="small discount-tag">🏷️ −{money(new Decimal(o.discount))}{o.discountNote ? ` ${o.discountNote}` : ''}</span>}
                {o.status === 'awaiting_payment' && (
                  <>
                    <span className="spacer" />
                    <button className="btn sm ghost" disabled={busy === o.id} onClick={() => openDiscount(o)}>🏷️ Discount</button>
                    {o.method !== 'cash' && o.upiUri && <button className="btn sm" onClick={() => setQr(o)}>Show QR</button>}
                    {payButtons(o)}
                    <button className="btn sm ghost danger" disabled={busy === o.id} onClick={() => cancel(o)}>Cancel</button>
                  </>
                )}
              </div>
              <div className="queue-actions">
                {o.prep && o.prep !== 'new' && <button className="btn ghost sm" disabled={busy === o.id} onClick={() => step(o, o.prep === 'ready' ? 'making' : 'new')}>‹ Back</button>}
                <button className="btn primary" disabled={busy === o.id} onClick={() => next(o, nx.to)}>{label}</button>
              </div>
            </div>
          );
        })}
      </div>

      {q.done.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button className="btn ghost sm" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>{showDone ? '▾' : '▸'} Handed over today ({q.done.length})</button>
            {avgTaken !== null && <span className="small" data-testid="avg-time">Average time: <b>{fmtDuration(avgTaken)}</b> per order</span>}
          </div>
          {showDone && q.done.map((o) => (
            <div key={o.id} className="queue-done-row">
              <b>#{o.token}</b>
              <span>{who(o)} · {o.items.map((l) => `${l.qty}× ${l.name}`).join(', ')}</span>
              {timeTaken(o) !== null && <span className="badge took" aria-label="Time taken">⏱ took {fmtDuration(timeTaken(o)!)}</span>}
              {o.status === 'awaiting_payment' && <span className="badge amber">{paymentLabel(o)}</span>}
              <span className="spacer" />
              {o.status === 'awaiting_payment' && payButtons(o)}
              <button className="btn ghost sm" disabled={busy === o.id} onClick={() => step(o, 'ready')}>Undo</button>
            </div>
          ))}
        </div>
      )}

      {handOver && (
        <Modal title={`Hand over #${handOver.token}`} onClose={() => setHandOver(null)} footer={<button className="btn ghost" onClick={() => setHandOver(null)}>Back</button>}>
          {handOver.method === 'cash' ? (
            <div className="handover cash"><span>💵 Collect cash</span><b>{money(new Decimal(handOver.total))}</b><small>Not paid yet</small></div>
          ) : handOver.method === 'later' ? (
            <div className="handover later"><span>🕐 Payment pending</span><b>{money(new Decimal(handOver.total))}</b><small>Ask the customer: cash or UPI?</small></div>
          ) : (
            <div className="handover upi"><span>📱 UPI payment not confirmed yet</span><b>{money(new Decimal(handOver.total))}</b><small>Check that it arrived in your UPI / BharatPe app</small></div>
          )}
          {handOver.discount && <div className="small discount-tag" style={{ textAlign: 'center', marginTop: 6 }}>after {money(new Decimal(handOver.discount))} discount{handOver.discountNote ? ` (${handOver.discountNote})` : ''}</div>}
          <div className="handover-btns">
            <button className="btn ghost" onClick={() => openDiscount(handOver, true)}>🏷️ {handOver.discount ? 'Change discount' : 'Give a discount'}</button>
            {handOver.method === 'later' ? (
              <button className="btn primary" onClick={() => paidAndHandOver(handOver, 'cash')}>💵 Paid cash – hand over</button>
            ) : (
              <button className="btn primary" onClick={() => paidAndHandOver(handOver, handOver.method === 'cash' ? 'cash' : 'upi')}>{handOver.method === 'cash' ? '✓ Cash received – hand over' : '✓ Money received – hand over'}</button>
            )}
            {handOver.method !== 'cash' && handOver.upiUri && <button className="btn" onClick={() => { setQr(handOver); setHandOver(null); }}>📱 Show QR to the customer</button>}
            <button className="btn ghost" onClick={() => { const o = handOver; setHandOver(null); step(o, 'done'); }}>Hand over – payment still due</button>
          </div>
        </Modal>
      )}

      {disc && (
        <Modal title={`Discount · #${disc.o.token}`} onClose={() => setDisc(null)} footer={<><button className="btn" onClick={() => setDisc(null)}>Cancel</button><button className="btn primary" disabled={busy === disc.o.id || 'error' in discountTotal(disc.o.subtotal ?? disc.o.total, disc.v.amount)} onClick={saveDiscount}>Save discount</button></>}>
          <DiscountBox subtotal={disc.o.subtotal ?? disc.o.total} value={disc.v} onChange={(v) => setDisc({ ...disc, v })} startOpen />
          {err && <div className="alert error" style={{ marginTop: 10 }}>{err}</div>}
        </Modal>
      )}

      {qr?.upiUri && (
        <Modal title={`Pay #${qr.token} · ${money(new Decimal(qr.total))}`} onClose={() => setQr(null)} footer={<><button className="btn" onClick={() => setQr(null)}>Close</button><button className="btn primary" onClick={() => paid(qr, 'upi')}>✓ Payment received</button></>}>
          <div style={{ display: 'flex', justifyContent: 'center' }}><Qr text={qr.upiUri} size={260} label={`UPI QR to pay ${qr.total} rupees`} /></div>
          <p className="small muted" style={{ textAlign: 'center' }}>{qr.payeeName} · {qr.upiId}</p>
        </Modal>
      )}
    </>
  );
}
