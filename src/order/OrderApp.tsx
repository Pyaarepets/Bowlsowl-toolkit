import { useCallback, useEffect, useMemo, useState } from 'react';
import { Qr } from '../components/Qr';
import { Wordmark } from '../components/Icon';
import { OrderNotes } from '../components/OrderNotes';
import { Decimal, money } from '../lib/decimal';
import { MAX_QTY, SHOP_CODE_RE, normalizePhone, type PaymentMethod, type PublicMenu, type PublicOrder } from '../shared/ordering';
import { ShopError, myOrders, shopApi } from './shopApi';
import { isAndroid, upiApps } from './upiApps';

/**
 * Scan to order – the page customers open on their own phone from the QR at the shop (/o/<shop code>).
 * It only shows the menu, their order and its progress. Payment is never marked as received here:
 * staff check the UPI app or take the cash, exactly as for counter orders.
 */
type Step = 'menu' | 'details' | 'pay' | 'upi' | 'status';
const POLL_MS = 10_000;

const codeFromUrl = () => {
  const c = (location.pathname.match(/^\/o\/([^/?#]+)/)?.[1] ?? '').toUpperCase();
  return SHOP_CODE_RE.test(c) ? c : '';
};
const refFromHash = () => {
  const m = location.hash.match(/^#t=(BS-\d{6}-[A-Z0-9]{4})\.([\w-]+)$/);
  return m ? { id: m[1], k: m[2] } : null;
};
const toTop = () => { window.scrollTo(0, 0); document.getElementById('root')?.scrollTo?.({ top: 0 }); };

export default function OrderApp() {
  const code = useMemo(codeFromUrl, []);
  const [menu, setMenu] = useState<PublicMenu | null>(null);
  const [menuErr, setMenuErr] = useState<ShopError | null>(null);
  const [cat, setCat] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [step, setStep] = useState<Step>(() => (refFromHash() ? 'status' : 'menu'));
  const [phone, setPhone] = useState(() => localStorage.getItem('bs-my-phone') ?? '');
  const [name, setName] = useState(() => localStorage.getItem('bs-my-name') ?? '');
  const [note, setNote] = useState('');
  const [ref, setRef] = useState(refFromHash);
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [showQr, setShowQr] = useState(false);
  const [mine, setMine] = useState(myOrders.list);

  const loadMenu = useCallback(() => {
    if (!code) return;
    setMenuErr(null);
    shopApi.menu(code).then(setMenu).catch((e: ShopError) => setMenuErr(e));
  }, [code]);
  useEffect(() => { loadMenu(); }, [loadMenu]);

  const show = (s: Step) => { setErr(''); setStep(s); toTop(); };
  const open = (id: string, k: string, o?: PublicOrder) => {
    setRef({ id, k });
    if (o) setOrder(o);
    history.replaceState(null, '', `#t=${id}.${k}`);
  };
  const leaveStatus = () => {
    setRef(null);
    setOrder(null);
    setMine(myOrders.list());
    history.replaceState(null, '', location.pathname);
    show('menu');
  };

  // Status page: follow the order (Received → Making → Ready) while the page is open.
  useEffect(() => {
    if (!ref) return;
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const r = await shopApi.status(ref.id, ref.k);
          if (stop) return;
          setOrder(r.order);
          if (r.order.prep === 'done' || r.order.status === 'cancelled') return; // finished: no more checking
        } catch (e) {
          if ((e as ShopError).status === 404) { myOrders.remove(ref.id); setErr('This order could not be found.'); return; }
        }
      }
      if (!stop) t = setTimeout(tick, POLL_MS);
    };
    tick();
    const wake = () => { if (document.visibilityState === 'visible') { clearTimeout(t); tick(); } };
    document.addEventListener('visibilitychange', wake);
    return () => { stop = true; clearTimeout(t); document.removeEventListener('visibilitychange', wake); };
  }, [ref]);
  const ready = order?.prep === 'ready';
  useEffect(() => { if (ready) navigator.vibrate?.([200, 100, 200]); }, [ready]);

  const items = menu?.items ?? [];
  const cats = useMemo(() => Array.from(new Set(items.map((i) => i.category))), [items]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const lines = Object.entries(cart).filter(([id]) => byId.has(id)).map(([id, qty]) => ({ item: byId.get(id)!, qty }));
  const count = lines.reduce((a, l) => a + l.qty, 0);
  const total = lines.reduce((a, l) => a.add(new Decimal(l.item.price).mul(l.qty)), new Decimal(0));
  const setQty = (id: string, q: number) => setCart((c) => {
    const n = { ...c };
    if (q <= 0) delete n[id];
    else n[id] = Math.min(MAX_QTY, q);
    return n;
  });
  const phone10 = normalizePhone(phone);

  const place = async (method: PaymentMethod) => {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      const r = await shopApi.order(code, { items: lines.map((l) => ({ id: l.item.id, qty: l.qty })), phone: phone10!, name: name.trim() || undefined, note: note.trim() || undefined, method });
      try { localStorage.setItem('bs-my-phone', phone10!); if (name.trim()) localStorage.setItem('bs-my-name', name.trim()); } catch { /* private mode */ }
      myOrders.add({ id: r.order.id, k: r.key, at: Date.now(), token: r.order.token });
      setCart({});
      setNote('');
      open(r.order.id, r.key, r.order);
      setShowQr(false);
      show(method === 'upi' ? 'upi' : 'status');
    } catch (e) {
      const x = e as ShopError;
      setErr(x.message);
      if (x.code === 'MENU_CHANGED' || x.code === 'CLOSED') loadMenu();
    } finally {
      setBusy(false);
    }
  };
  const act = async (what: 'saysPaid' | 'payAtCounter') => {
    if (!ref || busy) return;
    setBusy(true);
    try {
      const r = await shopApi[what](ref.id, ref.k);
      setOrder(r.order);
      show('status');
    } catch (e) {
      setErr((e as ShopError).message);
    } finally {
      setBusy(false);
    }
  };

  const head = <div className="kiosk-head"><Wordmark /></div>;
  const wrap = (body: React.ReactNode) => <div className="kiosk shop">{head}<div className="kiosk-body">{body}</div></div>;

  /* ---------- the customer's order: status and payment ---------- */
  if (ref && (step === 'status' || step === 'upi')) {
    if (!order) return wrap(err ? <div className="card empty"><h3>{err}</h3><button className="btn primary" onClick={leaveStatus}>Back to the menu</button></div> : <div className="empty">Loading your order…</div>);
    if (step === 'upi' && order.status === 'awaiting_payment' && order.upiUri) {
      const apps = upiApps(order.upiUri, order.id, isAndroid());
      return wrap(
        <div className="kiosk-pay">
          <div className="small muted">Order #{order.token}</div>
          <div className="pay-amount">{money(new Decimal(order.total))}</div>
          <div className="small" style={{ marginBottom: 12 }}>Pay {order.payeeName} with</div>
          <div className="upi-apps">
            {apps.map((a) => <a key={a.id} className={'btn' + (a.id === 'other' ? ' ghost' : ' primary')} href={a.href}>{a.name}</a>)}
          </div>
          <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={() => setShowQr((v) => !v)} aria-expanded={showQr}>{showQr ? 'Hide QR' : 'Show QR instead'}</button>
          {showQr && (
            <div style={{ marginTop: 8 }}>
              <Qr text={order.upiUri} size={240} label={`UPI QR to pay ${order.total} rupees`} />
              <div className="small muted">Scan with any UPI app · {order.upiId}</div>
            </div>
          )}
          {err && <div className="alert error" style={{ marginTop: 12 }}>{err}</div>}
          <div className="alert" style={{ marginTop: 16, textAlign: 'left' }}>After paying, come back here and tap <b>I have paid</b>.</div>
          <button className="btn primary block" style={{ marginTop: 10, padding: 16 }} disabled={busy} onClick={() => act('saysPaid')}>I have paid ✓</button>
          <button className="btn ghost block" style={{ marginTop: 6 }} disabled={busy} onClick={() => act('payAtCounter')}>Pay at the counter instead</button>
        </div>,
      );
    }
    const steps = [['new', 'Received'], ['making', 'Making'], ['ready', 'Ready']] as const;
    const at = order.prep === 'done' ? 3 : steps.findIndex(([p]) => p === order.prep);
    const amount = <b>{money(new Decimal(order.total))}</b>;
    const pay = order.status === 'paid' ? <div className="alert info">✓ Paid {amount}</div>
      : order.status === 'cancelled' ? null
      : order.method === 'cash' ? <div className="alert warn">💵 Please pay {amount} in cash at the counter.</div>
      : order.method === 'later' ? <div className="alert warn">🕐 Pay {amount} when you collect your order – cash or UPI.</div>
      : order.saysPaidAt ? <div className="alert">📱 Thanks! We're checking your payment of {amount}.</div>
      : <div className="alert warn">📱 {amount} not paid yet. <button className="btn sm primary" onClick={() => show('upi')}>Pay now</button></div>;
    return wrap(
      <div className="kiosk-thanks" data-testid="order-status">
        {order.status === 'cancelled' ? (
          <div className="card empty" style={{ width: '100%' }}><h3>This order was cancelled</h3><p>Please ask at the counter.</p></div>
        ) : (
          <>
            <h1>{ready ? '🎉 Your order is ready!' : order.prep === 'done' ? 'Enjoy your meal! 🥣' : `Thank you${order.name ? `, ${order.name}` : ''}!`}</h1>
            <div className="small muted">Your order number</div>
            <div className="token-big" aria-label="Your order number">#{order.token}</div>
            {ready && <div className="alert info ready-banner">Please collect it at the counter.</div>}
            <ol className="prep-track" aria-label="Order progress">
              {steps.map(([p, label], i) => <li key={p} className={i < at ? 'done' : i === at ? 'now' : ''}>{label}</li>)}
            </ol>
            {pay}
            <div className="card" style={{ width: '100%', boxSizing: 'border-box', textAlign: 'left' }}>
              {order.items.map((l, i) => <div key={i} className="kv"><span>{l.qty} × {l.name}</span><span className="v">{money(new Decimal(l.lineTotal))}</span></div>)}
              {order.discount && <div className="kv discount-line"><span>Discount{order.discountNote ? ` (${order.discountNote})` : ''}</span><span className="v">− {money(new Decimal(order.discount))}</span></div>}
              {order.discount && <div className="kv big"><span>Total</span><span className="v">{money(new Decimal(order.total))}</span></div>}
              {order.note && <div className="small muted">📝 {order.note}</div>}
            </div>
            {order.prep !== 'done' && <p className="small muted">This page updates by itself – keep it open.</p>}
          </>
        )}
        {order.instagram && <a className="btn insta-btn block" href={order.instagram} target="_blank" rel="noopener">📸 Follow us on Instagram</a>}
        <button className="btn ghost block" style={{ marginTop: 8 }} onClick={leaveStatus}>Order something else</button>
      </div>,
    );
  }

  /* ---------- ordering ---------- */
  if (!code || menuErr?.code === 'BAD_CODE') return wrap(<div className="card empty"><h3>This QR code is no longer in use</h3><p>Please ask at the counter for the new one.</p></div>);
  if (menuErr) return wrap(<div className="alert error">{menuErr.message} <button className="btn sm" onClick={loadMenu}>Try again</button></div>);
  if (!menu) return wrap(<div className="empty">Loading menu…</div>);
  if (!menu.open) return wrap(<div className="card empty"><h3>Ordering from your phone is closed right now</h3><p>Please order at the counter.</p>{mine.length > 0 && <MyOrders list={mine} open={(o) => { open(o.id, o.k); show('status'); }} />}</div>);

  const summary = (
    <div className="card">
      {lines.map((l) => (
        <div key={l.item.id} className="kv">
          <span>{l.item.name}</span>
          <div className="stepper">
            <button onClick={() => setQty(l.item.id, l.qty - 1)} aria-label={`Remove one ${l.item.name}`}>−</button>
            <b>{l.qty}</b>
            <button onClick={() => setQty(l.item.id, l.qty + 1)} aria-label={`Add one more ${l.item.name}`}>+</button>
          </div>
          <span className="v">{money(new Decimal(l.item.price).mul(l.qty))}</span>
        </div>
      ))}
      <div className="kv big"><span>Total</span><span className="v">{money(total)}</span></div>
    </div>
  );

  if (step === 'pay' && count) return wrap(
    <>
      <button className="btn ghost sm" onClick={() => show('details')}>‹ Back</button>
      <h1 style={{ margin: '8px 0 12px' }}>How would you like to pay?</h1>
      <div className="card"><div className="kv big"><span>{count} item{count === 1 ? '' : 's'}</span><span className="v">{money(total)}</span></div></div>
      {err && <div className="alert error" style={{ marginTop: 12 }}>{err}</div>}
      <div className="kiosk-paybtns">
        <button className="btn primary" disabled={busy} onClick={() => place('upi')}>📱 Pay online now · {money(total)}<small>PhonePe, Google Pay, Paytm…</small></button>
        <button className="btn" disabled={busy} onClick={() => place('cash')}>💵 Cash at the counter</button>
        <button className="btn ghost pay-later" disabled={busy} onClick={() => place('later')}>🕐 Pay later<small>when you collect your order</small></button>
      </div>
    </>,
  );

  if (step === 'details' && count) return wrap(
    <>
      <button className="btn ghost sm" onClick={() => show('menu')}>‹ Add more items</button>
      <h1 style={{ margin: '8px 0 12px' }}>Your order</h1>
      {summary}
      <div className="card" style={{ marginTop: 12 }}>
        <label className="field">
          <span>Mobile number</span>
          <input className="pos-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="98765 43210" aria-label="Your mobile number" />
        </label>
        {phone.trim() !== '' && !phone10 && <div className="small" style={{ color: 'var(--red)' }}>Please enter a 10-digit mobile number.</div>}
        <label className="field" style={{ marginTop: 10 }}>
          <span>Your name (optional)</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" autoCapitalize="words" placeholder="So we can call you" aria-label="Your name" />
        </label>
      </div>
      <div className="card" style={{ marginTop: 12 }}>
        <OrderNotes value={note} onChange={setNote} quick={menu.quickNotes} big />
      </div>
      <button className="btn primary block" style={{ marginTop: 14, padding: 16, fontSize: '1.1rem' }} disabled={!phone10} onClick={() => show('pay')}>
        Continue to payment · {money(total)}
      </button>
      {!phone10 && <p className="small muted" style={{ textAlign: 'center' }}>Your mobile number is needed to place the order.</p>}
    </>,
  );

  return wrap(
    <>
      {mine.length > 0 && <MyOrders list={mine} open={(o) => { open(o.id, o.k); show('status'); }} />}
      <h1 style={{ marginBottom: 4 }}>What would you like today?</h1>
      <p className="muted" style={{ marginTop: 0 }}>Tap to add, then review and pay.</p>
      {cats.length > 1 && (
        <div className="cat-chips">
          <button className={!cat ? 'on' : ''} onClick={() => setCat('')}>All</button>
          {cats.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}
        </div>
      )}
      <div className="pos-grid kiosk-grid">
        {items.filter((i) => !cat || i.category === cat).map((i) => (
          <button key={i.id} className={'pos-tile' + (cart[i.id] ? ' on' : '')} onClick={() => setQty(i.id, (cart[i.id] ?? 0) + 1)} aria-label={`Add ${i.name}`}>
            {cart[i.id] ? <span className="pos-qty">{cart[i.id]}</span> : null}
            <b>{i.name}</b>
            <span className="pos-price">{money(new Decimal(i.price))}</span>
          </button>
        ))}
      </div>
      {count > 0 && (
        <div className="pos-cart kiosk-cart">
          <button className="btn primary block" onClick={() => show('details')}>{count} item{count === 1 ? '' : 's'} · {money(total)} — Review order ›</button>
        </div>
      )}
    </>,
  );
}

function MyOrders({ list, open }: { list: { id: string; k: string; token?: number }[]; open: (o: { id: string; k: string }) => void }) {
  return (
    <div className="my-orders">
      {list.slice(0, 2).map((o) => (
        <button key={o.id} className="btn block" onClick={() => open(o)}>Your order {o.token ? `#${o.token}` : ''} – see status ›</button>
      ))}
    </div>
  );
}
