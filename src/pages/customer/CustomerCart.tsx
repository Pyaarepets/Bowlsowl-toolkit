import { useState } from 'react';
import { CustomerShell, useCart } from './CustomerShell';
import { Stepper, useMenu } from './CustomerMenu';
import { ApiError, api, myOrders } from '../../lib/api';
import { Decimal, money } from '../../lib/decimal';
import { go } from '../../lib/route';
import { Field } from '../../components/ui';
import { normalizePhone } from '../../shared/ordering';

const ME_KEY = 'bs-customer';
function loadMe() {
  try { return JSON.parse(localStorage.getItem(ME_KEY) ?? '{}') as { name?: string; phone?: string }; } catch { return {}; }
}

export default function CustomerCart() {
  const { menu, error } = useMenu();
  const [c, setCart] = useCart();
  const me = loadMe();
  const [name, setName] = useState(me.name ?? '');
  const [phone, setPhone] = useState(me.phone ?? '');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const byId = new Map(menu?.items.map((i) => [i.id, i]) ?? []);
  const lines = Object.entries(c).filter(([id]) => byId.has(id)).map(([id, qty]) => ({ item: byId.get(id)!, qty }));
  const gone = menu ? Object.keys(c).filter((id) => !byId.has(id)) : [];
  const total = lines.reduce((a, l) => a.add(new Decimal(l.item.price).mul(l.qty)), new Decimal(0));
  const setQty = (id: string, n: number) => {
    const next = { ...c };
    if (n <= 0) delete next[id];
    else next[id] = n;
    setCart(next);
  };

  const place = async () => {
    setErr('');
    if (name.trim().length < 2) return setErr('Please enter your name');
    if (!normalizePhone(phone)) return setErr('Please enter a valid 10-digit mobile number');
    setBusy(true);
    try {
      const r = await api.createOrder({ items: lines.map((l) => ({ id: l.item.id, qty: l.qty })), name: name.trim(), phone, note: note.trim() || undefined });
      try { localStorage.setItem(ME_KEY, JSON.stringify({ name: name.trim(), phone })); } catch { /* ignore */ }
      myOrders.add({ id: r.order.id, token: r.token, createdAt: r.order.createdAt, total: r.order.total });
      setCart({});
      go('order/pay/' + r.order.id);
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <CustomerShell back={{ href: '#/order', label: 'Menu' }}>
      <h1 style={{ marginBottom: 12 }}>Your cart</h1>
      {error && <div className="alert error">{error}</div>}
      {gone.length > 0 && (
        <div className="alert warn">
          {gone.length} item{gone.length === 1 ? ' is' : 's are'} no longer available and {gone.length === 1 ? 'was' : 'were'} removed.{' '}
          <button className="btn sm" onClick={() => { const n = { ...c }; gone.forEach((g) => delete n[g]); setCart(n); }}>OK</button>
        </div>
      )}
      {menu && !lines.length ? (
        <div className="empty"><h3>Your cart is empty</h3><a className="btn primary" href="#/order">Browse the menu</a></div>
      ) : (
        menu && (
          <>
            <div className="card" style={{ padding: 12 }}>
              {lines.map(({ item, qty }) => (
                <div key={item.id} className="cart-line">
                  <div style={{ minWidth: 0 }}>
                    <b>{item.name}</b>{item.variant && <span className="muted"> · {item.variant}</span>}
                    <div className="small muted">{money(new Decimal(item.price))} each</div>
                  </div>
                  <Stepper qty={qty} onChange={(n) => setQty(item.id, n)} name={item.name} />
                  <b className="num" style={{ minWidth: 72 }}>{money(new Decimal(item.price).mul(qty))}</b>
                </div>
              ))}
              <div className="kv big" style={{ paddingTop: 12 }}><span>Total</span><span className="v">{money(total)}</span></div>
            </div>

            <div className="card" style={{ marginTop: 12 }}>
              <h2 style={{ marginBottom: 10 }}>Your details</h2>
              <div className="form-grid">
                <Field label="Name" required><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Your name" /></Field>
                <Field label="Mobile number" required help="We'll contact you about this order">
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="98765 43210" />
                </Field>
                <Field label="Note (optional)" full><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Less sweet, pickup time, address…" maxLength={300} /></Field>
              </div>
            </div>
            {err && <div className="alert error" style={{ marginTop: 12 }}>{err}</div>}
            <button className="btn primary block" style={{ marginTop: 14 }} onClick={place} disabled={busy || !menu.business.acceptingOrders}>
              {busy ? 'Placing order…' : `Place order & pay ${money(total)}`}
            </button>
            <p className="small muted" style={{ textAlign: 'center' }}>You'll pay by UPI (PhonePe, GPay, Paytm…) on the next screen.</p>
          </>
        )
      )}
    </CustomerShell>
  );
}
