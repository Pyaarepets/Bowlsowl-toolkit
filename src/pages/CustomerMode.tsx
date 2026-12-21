import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Qr } from '../components/Qr';
import { Wordmark } from '../components/Icon';
import { OrderNotes } from '../components/OrderNotes';
import { ApiError, api, ownerToken, type OrderWithUpi } from '../lib/api';
import { customerMode } from '../lib/customerMode';
import { Decimal, money } from '../lib/decimal';
import { go } from '../lib/route';
import { MAX_QTY, normalizePhone, type Menu, type PaymentMethod } from '../shared/ordering';

type Step = 'menu' | 'details' | 'pay' | 'upi' | 'thanks';
const IDLE_MS = 90_000; // an unfinished order is cleared after 1½ minutes without a tap
const THANKS_MS = 15_000; // the thank-you screen returns to the menu by itself

/**
 * Customer Mode – the self-order screen. Customers see only the menu, their order and the payment.
 * Nothing else in the app (sales, costs, customers, settings) can be reached without the owner PIN.
 * Payment is never marked as received here: staff check UPI / take the cash in the Queue.
 */
export default function CustomerMode() {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [menuErr, setMenuErr] = useState('');
  const [cat, setCat] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [step, setStep] = useState<Step>('menu');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [order, setOrder] = useState<OrderWithUpi | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [exit, setExit] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  const loadMenu = useCallback(() => {
    setMenuErr('');
    api.menu().then(setMenu).catch((e: ApiError) => setMenuErr(e.message));
  }, []);
  useEffect(() => { loadMenu(); const t = setInterval(loadMenu, 5 * 60_000); return () => clearInterval(t); }, [loadMenu]);

  const reset = useCallback(() => {
    setCart({}); setPhone(''); setName(''); setNote(''); setOrder(null); setErr(''); setCat(''); setStep('menu');
  }, []);
  const show = (s: Step) => { setErr(''); setStep(s); top.current?.scrollIntoView(); document.getElementById('root')?.scrollTo?.({ top: 0 }); };

  // Clear a half-finished order when the customer walks away; the thank-you screen resets by itself.
  const [lastTouch, setLastTouch] = useState(Date.now());
  useEffect(() => {
    const touch = () => setLastTouch(Date.now());
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => { window.removeEventListener('pointerdown', touch); window.removeEventListener('keydown', touch); };
  }, []);
  useEffect(() => {
    if (exit) return;
    const busyOrder = step !== 'menu' || Object.keys(cart).length > 0;
    if (!busyOrder) return;
    const wait = step === 'thanks' ? (menu?.instagram ? 2 * THANKS_MS : THANKS_MS) : step === 'upi' ? 3 * IDLE_MS : IDLE_MS;
    const t = setTimeout(reset, Math.max(0, lastTouch + wait - Date.now()));
    return () => clearTimeout(t);
  }, [step, cart, lastTouch, reset, exit]);

  const items = menu?.items.filter((i) => i.available) ?? [];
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
  const phoneBad = phone.trim() !== '' && !phone10;

  const place = async (method: PaymentMethod) => {
    setBusy(true);
    setErr('');
    try {
      const r = await api.createOrder({ items: lines.map((l) => ({ id: l.item.id, qty: l.qty })), phone: phone10 ?? undefined, name: name.trim() || undefined, note: note.trim() || undefined, method, source: 'kiosk' });
      setOrder(r.order);
      show(method === 'upi' ? 'upi' : 'thanks');
    } catch (e) {
      const x = e as ApiError;
      setErr(x.code === 'AUTH' ? 'This screen needs the staff to log in again. Please ask at the counter.' : x.message);
      if (x.code === 'MENU_CHANGED') loadMenu();
    } finally {
      setBusy(false);
    }
  };
  const cancelUpi = async () => {
    if (!order) return;
    try { await api.cancel(order.id); } catch { /* staff can cancel it in the queue */ }
    setOrder(null);
    show('pay');
  };

  const lockBtn = <button type="button" className="kiosk-lock" onClick={() => setExit(true)} aria-label="Staff: leave Customer Mode">🔒</button>;
  const head = (
    <div className="kiosk-head" ref={top}>
      <Wordmark />
      {lockBtn}
    </div>
  );
  const summary = (
    <div className="card">
      {lines.map((l) => (
        <div key={l.item.id} className="kv">
          <span>{l.item.name}</span>
          {step === 'details' ? (
            <div className="stepper">
              <button onClick={() => setQty(l.item.id, l.qty - 1)} aria-label={`Remove one ${l.item.name}`}>−</button>
              <b>{l.qty}</b>
              <button onClick={() => setQty(l.item.id, l.qty + 1)} aria-label={`Add one more ${l.item.name}`}>+</button>
            </div>
          ) : <span>× {l.qty}</span>}
          <span className="v">{money(new Decimal(l.item.price).mul(l.qty))}</span>
        </div>
      ))}
      <div className="kv big"><span>Total</span><span className="v">{money(total)}</span></div>
    </div>
  );

  let body;
  if (step === 'thanks' && order) {
    body = (
      <div className="kiosk-thanks">
        <div className="status-icon ok">✓</div>
        <h1>Thank you{order.customer.name ? `, ${order.customer.name}` : ''}!</h1>
        <div className="small muted">Your order number</div>
        <div className="token-big" aria-label="Your order number">#{order.token}</div>
        {order.method === 'cash'
          ? <div className="alert warn">💵 Please pay <b>{money(new Decimal(order.total))}</b> in cash at the counter.</div>
          : order.method === 'later'
            ? <div className="alert warn">🕐 Pay <b>{money(new Decimal(order.total))}</b> when you collect your order – cash or UPI.</div>
            : <div className="alert">📱 Please show your UPI payment screen at the counter.</div>}
        <p>We'll call <b>#{order.token}</b> when your order is ready. 🥣</p>
        {menu?.instagram && (
          <div className="insta-card">
            <Qr text={menu.instagram} size={132} label="QR code to open our Instagram page" />
            <div>
              <b>📸 Follow us on Instagram</b>
              <span className="small">Scan with your phone camera</span>
              <span className="small muted">{menu.instagram.replace(/^https:\/\//, '')}</span>
            </div>
          </div>
        )}
        <button className="btn primary block" onClick={reset} autoFocus>Start a new order</button>
      </div>
    );
  } else if (step === 'upi' && order?.upiUri) {
    body = (
      <div className="kiosk-pay">
        <div className="small muted">Order #{order.token}</div>
        <div className="pay-amount">{money(new Decimal(order.total))}</div>
        <div className="small" style={{ marginBottom: 10 }}><b>Scan with any UPI app</b> – PhonePe, GPay, Paytm, BHIM…</div>
        <Qr text={order.upiUri} size={280} label={`UPI QR to pay ${order.total} rupees`} />
        <div className="small muted" style={{ marginTop: 8 }}>{order.payeeName} · {order.upiId}</div>
        <button className="btn primary block" style={{ marginTop: 16 }} onClick={() => show('thanks')}>I have paid ✓</button>
        <button className="btn ghost block" style={{ marginTop: 6 }} onClick={cancelUpi}>‹ Pay another way</button>
      </div>
    );
  } else if (step === 'pay') {
    body = (
      <>
        <button className="btn ghost sm" onClick={() => show('details')}>‹ Back</button>
        <h1 style={{ margin: '8px 0 12px' }}>How would you like to pay?</h1>
        {summary}
        {err && <div className="alert error" style={{ marginTop: 12 }}>{err}</div>}
        <div className="kiosk-paybtns">
          <button className="btn primary" disabled={busy} onClick={() => place('upi')}>📱 Pay online now · {money(total)}<small>Scan a QR with your phone</small></button>
          <button className="btn" disabled={busy} onClick={() => place('cash')}>💵 Pay cash<small>at the counter</small></button>
          <button className="btn ghost pay-later" disabled={busy} onClick={() => place('later')}>🕐 Pay later<small>when you collect your order</small></button>
        </div>
      </>
    );
  } else if (step === 'details') {
    body = (
      <>
        <button className="btn ghost sm" onClick={() => show('menu')}>‹ Add more items</button>
        <h1 style={{ margin: '8px 0 12px' }}>Your order</h1>
        {summary}
        <div className="card" style={{ marginTop: 12 }}>
          <label className="field">
            <span>Mobile number (optional)</span>
            <input className="pos-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="off" placeholder="98765 43210" aria-label="Your mobile number" />
          </label>
          {phoneBad && <div className="small" style={{ color: 'var(--red)' }}>Please enter a 10-digit mobile number, or leave it empty.</div>}
          <label className="field" style={{ marginTop: 10 }}>
            <span>Your name (optional)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoCapitalize="words" placeholder="So we can call you" aria-label="Your name" />
          </label>
        </div>
        <div className="card" style={{ marginTop: 12 }}>
          <OrderNotes value={note} onChange={setNote} quick={menu?.quickNotes} big />
        </div>
        <button className="btn primary block" style={{ marginTop: 14, padding: 16, fontSize: '1.1rem' }} disabled={!count || phoneBad} onClick={() => show('pay')}>
          Continue to payment · {money(total)}
        </button>
      </>
    );
  } else {
    body = (
      <>
        <h1 style={{ marginBottom: 4 }}>What would you like today?</h1>
        <p className="muted" style={{ marginTop: 0 }}>Tap to add, then review and pay.</p>
        {menuErr && <div className="alert error">{menuErr} <button className="btn sm" onClick={loadMenu}>Try again</button></div>}
        {!menu && !menuErr && <div className="empty">Loading menu…</div>}
        {menu && !items.length && <div className="card empty"><h3>Ordering is closed right now</h3><p>Please order at the counter.</p></div>}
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
            <button className="btn primary block" onClick={() => show('details')}>{count} item{count === 1 ? '' : 's'} · {money(total)} — Review order ›</button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="kiosk">
      {head}
      <div className="kiosk-body">{body}</div>
      {exit && <ExitCustomerMode onClose={() => setExit(false)} />}
    </div>
  );
}

/** Staff only: owner PIN to leave Customer Mode (checked by the server, with the usual lock-out). */
function ExitCustomerMode({ onClose }: { onClose: () => void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await api.login(pin);
      ownerToken.set(r.token);
      customerMode.stop();
      go('queue');
    } catch (x) {
      setErr((x as ApiError).message);
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal kiosk-exit" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Staff only</h2>
        <p className="small muted">Enter the owner PIN to leave Customer Mode.</p>
        <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))} aria-label="Owner PIN" autoFocus />
        {err && <div className="alert error" style={{ marginTop: 10 }}>{err}</div>}
        <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || pin.length < 4}>Unlock</button>
        </div>
      </form>
    </div>
  );
}
