import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Qr } from '../components/Qr';
import { Icon } from '../components/Icon';
import { ApiError, api, type OrderWithUpi } from '../lib/api';
import { Decimal, money } from '../lib/decimal';
import { go } from '../lib/route';
import { OrderNotes } from '../components/OrderNotes';
import { DiscountBox, NO_DISCOUNT, type DiscountValue } from '../components/DiscountBox';
import { refreshQueue, useQueue } from '../lib/useQueue';
import { MAX_QTY, cashChange, discountTotal, isOnline, matchCustomers, cashSuggestions, normalizePhone, receiptItemName, receiptText, type Customer, type Menu, type Order, type PaymentMethod } from '../shared/ordering';

type Step = 'items' | 'customer' | 'cash' | 'qr' | 'done';

function daysAgo(ms: number) {
  const d = Math.floor((Date.now() - ms) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}

export function waReceipt(o: Order, names?: Map<string, string>) {
  return `https://wa.me/91${o.customer.phone}?text=${encodeURIComponent(receiptText(o, names))}`;
}

/** `forPhone`: start a new order for this saved customer (from Sales → Orders / Customers). */
export default function Counter({ forPhone }: { forPhone?: string } = {}) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [menuErr, setMenuErr] = useState('');
  const [cat, setCat] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [step, setStep] = useState<Step>('items');
  const [phone, setPhone] = useState(forPhone ?? '');
  const [walkIn, setWalkIn] = useState(false);
  const [name, setName] = useState('');
  const [known, setKnown] = useState<Customer | null | 'new'>(null);
  const [order, setOrder] = useState<OrderWithUpi | null>(null);
  const [pending, setPending] = useState<OrderWithUpi[]>([]);
  const [showPending, setShowPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [given, setGiven] = useState('');
  const [note, setNote] = useState('');
  // Check for new orders every 30 s on the counter, so online orders show up quickly.
  const queue = useQueue(30000);
  const onlineOpen = queue.open.filter(isOnline).length;
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState<Customer[]>([]);
  const [lookIn, setLookIn] = useState<'phone' | 'name' | null>(null);
  // Keyboard for the number/name box: letters by default (search by name), 123 for typing a number quickly.
  const [kb, setKb] = useState<'text' | 'tel'>('text');
  const phoneRef = useRef<HTMLInputElement>(null);
  const switchKb = () => {
    setKb((k) => (k === 'text' ? 'tel' : 'text'));
    // Re-focus so the phone shows the other keyboard straight away.
    const el = phoneRef.current;
    if (el) {
      el.blur();
      // …unless staff already tapped another box in the meantime.
      setTimeout(() => { const a = document.activeElement; if (!a || a === document.body || a === el) el.focus(); }, 30);
    }
  };

  // Saved customers for the pick list (refreshed whenever the details screen opens).
  const loadSaved = useCallback(() => { api.customers().then((r) => setSaved(r.customers)).catch(() => {}); }, []);
  useEffect(() => { if (step === 'customer') loadSaved(); }, [step, loadSaved]);
  // Opened from Sales for a customer: their details are filled in, just pick the items.
  useEffect(() => { if (forPhone) { setPhone(forPhone); setWalkIn(false); } }, [forPhone]);

  const loadMenu = useCallback(() => {
    setMenuErr('');
    api.menu().then(setMenu).catch((e: ApiError) => setMenuErr(e.message));
  }, []);
  const loadPending = useCallback(() => {
    api.orders().then((r) => setPending(r.orders.filter((o) => o.status === 'awaiting_payment' && o.method === 'upi' && (o.source ?? 'counter') === 'counter'))).catch(() => {});
  }, []);
  useEffect(() => { loadMenu(); loadPending(); }, [loadMenu, loadPending]);

  const items = menu?.items.filter((i) => i.available) ?? [];
  const cats = useMemo(() => Array.from(new Set(items.map((i) => i.category))), [items]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const menuNames = new Map((menu?.items ?? []).map((i) => [i.id, i.name]));
  const lines = Object.entries(cart).filter(([id]) => byId.has(id)).map(([id, qty]) => ({ item: byId.get(id)!, qty }));
  const count = lines.reduce((a, l) => a + l.qty, 0);
  const subtotal = lines.reduce((a, l) => a.add(new Decimal(l.item.price).mul(l.qty)), new Decimal(0));
  const [disc, setDisc] = useState<DiscountValue>(NO_DISCOUNT);
  const dc = discountTotal(subtotal.toFixed(2), disc.amount);
  const discBad = 'error' in dc;
  // Final amount to pay (after any discount): used for the QR, cash change and the order.
  const total = discBad ? subtotal : new Decimal(dc.total);
  const setQty = (id: string, q: number) => setCart((c) => {
    const n = { ...c };
    if (q <= 0) delete n[id];
    else n[id] = Math.min(MAX_QTY, q);
    return n;
  });

  // Look up the customer as soon as a full mobile number is typed.
  const phone10 = normalizePhone(phone);
  useEffect(() => {
    setKnown(null);
    if (!phone10) return;
    let live = true;
    api.customer(phone10)
      .then((r) => { if (live) { setKnown(r.customer); setName((n) => n || r.customer.name || ''); } })
      .catch((e: ApiError) => { if (live) setKnown(e.code === 'NEW' ? 'new' : null); });
    return () => { live = false; };
  }, [phone10]);

  const reset = () => {
    setCart({}); setPhone(''); setName(''); setNote(''); setWalkIn(false); setKnown(null); setOrder(null); setErr(''); setGiven(''); setStep('items'); setLookIn(null); setDisc(NO_DISCOUNT);
    loadPending();
    if (forPhone) go('counter');
  };

  const place = async (method: PaymentMethod) => {
    setErr('');
    if (!walkIn && !phone10) return setErr('Enter a valid 10-digit mobile number (or tap “No number”).');
    // Cash: first ask how much the customer gave, to show the change.
    if (method === 'cash' && step !== 'cash') { setGiven(''); setStep('cash'); return; }
    setBusy(true);
    try {
      const r = await api.createOrder({ items: lines.map((l) => ({ id: l.item.id, qty: l.qty })), phone: walkIn ? undefined : phone10!, name: name.trim() || undefined, note: note.trim() || undefined, method, cashGiven: method === 'cash' && given.trim() ? given.trim() : undefined, ...(!discBad && dc.discount !== '0.00' ? { discount: dc.discount, discountNote: disc.note.trim() || undefined } : {}) });
      setOrder(r.order);
      setStep(method === 'upi' ? 'qr' : 'done');
      refreshQueue();
    } catch (e) {
      const x = e as ApiError;
      setErr(x.message);
      if (x.code === 'MENU_CHANGED') loadMenu();
    } finally {
      setBusy(false);
    }
  };

  const markPaid = async (o: OrderWithUpi) => {
    setBusy(true);
    setErr('');
    try {
      const r = await api.markPaid(o.id);
      if (order?.id === o.id) { setOrder(r.order); setStep('done'); }
      loadPending();
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (o: OrderWithUpi) => {
    if (!confirm(`Cancel unpaid order ${o.id} (${money(new Decimal(o.total))})?`)) return;
    try {
      await api.cancel(o.id);
      if (order?.id === o.id) reset();
      else loadPending();
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };

  /** Saved customers matching the typed number or name – tap one to fill in both. */
  const pickList = (query: string) => {
    // Typing a name in the number box also works.
    const found = matchCustomers(saved, query);
    if (!found.length) return null;
    return (
      <div className="cust-pick" role="listbox" aria-label="Saved customers">
        {found.map((c) => (
          <button key={c.phone} type="button" role="option" aria-selected={false} className="cust-pick-row"
            onClick={() => { setPhone(c.phone); setName(c.name ?? ''); setLookIn(null); setErr(''); }}>
            <b>{c.name || 'No name saved'}</b>
            <span>{c.phone.slice(0, 5)} {c.phone.slice(5)}</span>
            <small>{c.visits} visit{c.visits === 1 ? '' : 's'} · last {daysAgo(c.lastVisit)}</small>
          </button>
        ))}
      </div>
    );
  };

  /* ---------------- screens ---------------- */

  const pendingBar = pending.length > 0 && step === 'items' && (
    <button className="alert warn" style={{ width: '100%', textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={() => setShowPending((v) => !v)}>
      ⏳ <b>{pending.length}</b> UPI order{pending.length === 1 ? '' : 's'} waiting for payment – tap to {showPending ? 'hide' : 'view'}
    </button>
  );

  if (step === 'qr' && order?.upiUri)
    return (
      <div className="pos-pay">
        <div className="small muted">Order {order.id}{order.customer.name ? ` · ${order.customer.name}` : ''}</div>
        <div className="pay-amount">{money(new Decimal(order.total))}</div>
        {order.discount && <div className="small" style={{ color: 'var(--down)' }}>{money(new Decimal(order.subtotal ?? order.total))} − {money(new Decimal(order.discount))} discount{order.discountNote ? ` (${order.discountNote})` : ''}</div>}
        <div className="small" style={{ marginBottom: 10 }}><b>Customer: scan & pay</b> with PhonePe / GPay / Paytm</div>
        <Qr text={order.upiUri} size={280} label={`UPI QR to pay ${order.total} rupees`} />
        <div className="small muted" style={{ marginTop: 8 }}>{order.payeeName} · {order.upiId}</div>
        {err && <div className="alert error" style={{ marginTop: 12 }}>{err}</div>}
        <button className="btn primary block" style={{ marginTop: 16 }} disabled={busy} onClick={() => markPaid(order)}>✓ Payment received</button>
        <div className="row" style={{ justifyContent: 'center', marginTop: 8 }}>
          <button className="btn ghost sm" onClick={reset}>Keep waiting · new order</button>
          <button className="btn ghost sm danger" onClick={() => cancel(order)}>Cancel order</button>
        </div>
        <p className="small muted">Only tap “Payment received” after you see the money in PhonePe.</p>
      </div>
    );

  if (step === 'cash') {
    const totalStr = total.toFixed(2);
    const c = given.trim() ? cashChange(totalStr, given) : null;
    const ok = !given.trim() || (c && Number(c.short) === 0);
    return (
      <div className="pos-pay">
        <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => { setErr(''); setStep('customer'); }}><Icon name="back" size={14} /> Back</button>
        <div className="small muted">💵 Cash payment</div>
        <div className="small" style={{ marginTop: 6 }}>Total to pay</div>
        <div className="pay-amount">{money(total)}</div>
        {!discBad && dc.discount !== '0.00' && <div className="small" style={{ color: 'var(--down)' }}>after {money(new Decimal(dc.discount))} discount{disc.note.trim() ? ` (${disc.note.trim()})` : ''}</div>}
        <label className="field" style={{ width: '100%', marginTop: 10 }}>
          <span>Cash received from customer</span>
          <div className="input-prefix">
            <b>₹</b>
            <input className="pos-phone" value={given} onChange={(e) => setGiven(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" autoComplete="off" placeholder={totalStr.replace(/\.00$/, '')} autoFocus aria-label="Cash received" />
          </div>
        </label>
        <div className="cash-quick">
          {cashSuggestions(totalStr).map((v) => (
            <button key={v} type="button" className={'chip-opt' + (Number(given) === Number(v) ? ' on' : '')} onClick={() => setGiven(v)}>
              {Number(v) === Number(totalStr) ? 'Exact ' : ''}₹{v}
            </button>
          ))}
        </div>
        {c && Number(c.short) > 0 ? (
          <div className="cash-change short" role="status"><span>Short by</span><b>{money(new Decimal(c.short))}</b><small>Ask the customer for {money(new Decimal(c.short))} more</small></div>
        ) : (
          <div className="cash-change" role="status"><span>Return to customer</span><b aria-label="Change to return">{money(new Decimal(c?.change ?? '0'))}</b>{!given.trim() && <small>Exact amount (no change)</small>}</div>
        )}
        {err && <div className="alert error" style={{ marginTop: 12 }}>{err}</div>}
        <button className="btn primary block" style={{ marginTop: 16 }} disabled={busy || !ok} onClick={() => place('cash')}>
          ✓ Cash received{c && Number(c.change) > 0 ? ` · give ₹${c.change.replace(/\.00$/, '')} back` : ''}
        </button>
      </div>
    );
  }

  if (step === 'done' && order)
    return (
      <div className="pos-pay">
        <div className="status-icon ok">✓</div>
        <h1>Order placed</h1>
        {order.token && <div className="token-big" aria-label="Order number">#{order.token}</div>}
        <div className="pay-amount" style={{ fontSize: '2rem' }}>{money(new Decimal(order.total))}</div>
        {order.discount && <div className="small" style={{ color: 'var(--down)' }}>{money(new Decimal(order.subtotal ?? order.total))} − {money(new Decimal(order.discount))} discount{order.discountNote ? ` (${order.discountNote})` : ''}</div>}
        <div className="small muted">{order.id} · {order.method === 'cash' ? '💵 Cash' : order.method === 'later' ? '🕐 Pays at pickup' : '📱 UPI'}{order.visitNo ? ` · ${order.visitNo === 1 ? 'new customer' : `visit #${order.visitNo}`}` : ''}</div>
        {order.status === 'awaiting_payment' && order.method === 'later' && (
          <div className="alert warn" style={{ marginTop: 10 }}>Payment pending – collect cash or show the QR when you hand it over (Queue).</div>
        )}
        {order.cashGiven && (
          <div className="cash-change done"><span>Cash received {money(new Decimal(order.cashGiven))} · return</span><b>{money(new Decimal(order.change ?? '0'))}</b></div>
        )}
        <div className="card" style={{ marginTop: 14, width: '100%', textAlign: 'left' }}>
          {order.items.map((l) => <div key={l.id} className="kv"><span>{l.qty} × {receiptItemName(l, menuNames)}</span><span className="v">{money(new Decimal(l.lineTotal))}</span></div>)}
        </div>
        <button className="btn primary block" style={{ marginTop: 16 }} onClick={reset} autoFocus>+ New order</button>
        {order.customer.phone && <a className="btn block" style={{ marginTop: 8 }} href={waReceipt(order, menuNames)} target="_blank" rel="noreferrer">Send receipt on WhatsApp</a>}
      </div>
    );

  if (step === 'customer')
    return (
      <div className="pos-wrap">
        <button className="btn ghost sm" onClick={() => setStep('items')}><Icon name="back" size={14} /> Items</button>
        <div className="card" style={{ marginTop: 8 }}>
          {lines.map((l) => <div key={l.item.id} className="kv"><span>{l.qty} × {l.item.name}</span><span className="v">{money(new Decimal(l.item.price).mul(l.qty))}</span></div>)}
          {!disc.amount && <div className="kv big"><span>Total</span><span className="v">{money(total)}</span></div>}
          <DiscountBox subtotal={subtotal.toFixed(2)} value={disc} onChange={setDisc} />
        </div>
        <div className="card" style={{ marginTop: 12 }}>
          {!walkIn ? (
            <>
              <label className="field">
                <span>Mobile number or name</span>
                <div className="kb-wrap">
                  <input ref={phoneRef} className="pos-phone" value={phone} onChange={(e) => { setPhone(e.target.value); setLookIn('phone'); }} onFocus={() => setLookIn('phone')} type="text" inputMode={kb} autoComplete="off" autoCorrect="off" autoCapitalize="words" spellCheck={false} enterKeyHint="search" placeholder="Number or name" autoFocus={!phone} aria-label="Customer mobile number" />
                  <button type="button" className="kb-switch" onMouseDown={(e) => e.preventDefault()} onClick={switchKb} aria-label={kb === 'text' ? 'Number keypad' : 'Letter keyboard'}>{kb === 'text' ? '123' : 'ABC'}</button>
                </div>
              </label>
              {lookIn === 'phone' && !phone10 && pickList(phone)}
              {phone10 && known && known !== 'new' && <button type="button" className="btn ghost sm" onClick={() => { setPhone(''); setName(''); setLookIn('phone'); }}>Different customer</button>}
              {phone10 && known === 'new' && <div className="cust-chip new">🎉 New customer</div>}
              {phone10 && known && known !== 'new' && (
                <div className="cust-chip">
                  👋 <b>{known.name || 'Returning customer'}</b> · visit #{known.visits + 1} · last came {daysAgo(known.lastVisit)} · {money(new Decimal(known.spent))} spent
                </div>
              )}
              <label className="field" style={{ marginTop: 10 }}>
                <span>Name (optional)</span>
                <input value={name} onChange={(e) => { setName(e.target.value); setLookIn('name'); }} onFocus={() => setLookIn('name')} autoComplete="off" placeholder="Customer name" aria-label="Customer name" />
              </label>
              {lookIn === 'name' && !phone10 && pickList(name)}
              <button className="btn ghost sm" style={{ marginTop: 6 }} onClick={() => { setWalkIn(true); setPhone(''); }}>No number (walk-in)</button>
            </>
          ) : (
            <div className="row">
              <span>🚶 Walk-in customer – not saved to customer data.</span>
              <button className="btn sm" onClick={() => setWalkIn(false)}>Add number</button>
            </div>
          )}
        </div>
        <div className="card" style={{ marginTop: 12 }}>
          <OrderNotes value={note} onChange={setNote} quick={menu?.quickNotes} lastNote={!walkIn && phone10 && known && known !== 'new' ? known.lastNote : undefined} />
        </div>
        {err && <div className="alert error" style={{ marginTop: 12 }}>{err}</div>}
        <div className="pos-paybtns">
          <button className="btn primary" disabled={busy || discBad} onClick={() => place('upi')}>📱 UPI QR</button>
          <button className="btn" disabled={busy || discBad} onClick={() => place('cash')}>💵 Cash</button>
          <button className="btn ghost pay-later" disabled={busy || discBad} onClick={() => place('later')}>🕐 Pay later (at pickup)</button>
        </div>
      </div>
    );

  return (
    <div className="pos-wrap">
      <div className="page-head" style={{ marginBottom: 10 }}>
        <div><h1>Counter</h1><div className="sub">Tap items, then take the customer's number</div></div>
        <div className="actions">
          <a className="btn sm" href="#/queue">📋 Queue{queue.open.length ? ` (${queue.open.length})` : ''}</a>
          <a className={'btn sm online-btn' + (onlineOpen ? ' has' : '')} href="#/queue/online">🌐 Online{onlineOpen ? ` (${onlineOpen})` : ''}</a>
          <button className="btn sm" onClick={() => { loadMenu(); loadPending(); refreshQueue(); }}>↻ Refresh</button>
        </div>
      </div>
      {pendingBar}
      {forPhone && step === 'items' && (
        <div className="alert" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>🧾 New order for <b>{known && known !== 'new' && known.name ? known.name : forPhone}</b>{known && known !== 'new' && known.name ? ` · ${forPhone}` : ''} – tap the items.</span>
          <span className="spacer" />
          <button className="btn ghost sm" onClick={() => { setPhone(''); setName(''); go('counter'); }}>Not them</button>
        </div>
      )}
      {showPending && step === 'items' && pending.map((o) => (
        <div key={o.id} className="order-card" style={{ marginBottom: 8 }}>
          <div className="row"><b>{o.id}</b><span className="badge amber">Waiting for UPI</span><span className="spacer" /><b>{money(new Decimal(o.total))}</b></div>
          <div className="small muted">{o.customer.name || o.customer.phone || 'Walk-in'} · {o.items.map((l) => `${l.qty}× ${l.name}`).join(', ')}</div>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn sm primary" onClick={() => { setOrder(o); setStep('qr'); }}>Show QR</button>
            <button className="btn sm" disabled={busy} onClick={() => markPaid(o)}>✓ Payment received</button>
            <button className="btn sm ghost danger" onClick={() => cancel(o)}>Cancel</button>
          </div>
        </div>
      ))}
      {menuErr && <div className="alert error">{menuErr} <button className="btn sm" onClick={loadMenu}>Try again</button></div>}
      {!menu && !menuErr && <div className="empty">Loading menu…</div>}
      {menu && !items.length && (
        <div className="card empty">
          <h3>No items on the counter menu yet</h3>
          <p>On the owner phone: open a recipe → Edit → turn on <b>“Sell at the counter”</b> and set a selling price.</p>
        </div>
      )}
      {items.length > 0 && (
        <>
          <div className="cat-chips">
            <button className={!cat ? 'on' : ''} onClick={() => setCat('')}>All</button>
            {cats.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}
          </div>
          <div className="pos-grid">
            {items.filter((i) => !cat || i.category === cat).map((i) => (
              <button key={i.id} className={'pos-tile' + (cart[i.id] ? ' on' : '')} onClick={() => setQty(i.id, (cart[i.id] ?? 0) + 1)} aria-label={`Add ${i.name}`}>
                {cart[i.id] ? <span className="pos-qty">{cart[i.id]}</span> : null}
                <b>{i.name}</b>
                {i.variant && <span className="small muted">{i.variant}</span>}
                <span className="pos-price">{money(new Decimal(i.price))}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {count > 0 && (
        <div className="pos-cart">
          <div className="pos-lines">
            {lines.map((l) => (
              <div key={l.item.id} className="pos-line">
                <span>{l.item.name}</span>
                <div className="stepper">
                  <button onClick={() => setQty(l.item.id, l.qty - 1)} aria-label={`Remove one ${l.item.name}`}>−</button>
                  <b>{l.qty}</b>
                  <button onClick={() => setQty(l.item.id, l.qty + 1)} aria-label={`Add one more ${l.item.name}`}>+</button>
                </div>
              </div>
            ))}
          </div>
          <button className="btn primary block" onClick={() => { setErr(''); setStep('customer'); }}>
            {count} item{count === 1 ? '' : 's'} · {money(total)} — Next ›
          </button>
        </div>
      )}
    </div>
  );
}
