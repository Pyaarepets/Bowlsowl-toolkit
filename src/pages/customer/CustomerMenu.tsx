import { useEffect, useMemo, useState } from 'react';
import { CustomerShell, useCart } from './CustomerShell';
import { ApiError, api } from '../../lib/api';
import { Decimal, money } from '../../lib/decimal';
import { go } from '../../lib/route';
import type { MenuItem, PublicMenu } from '../../shared/ordering';
import { MAX_QTY } from '../../shared/ordering';

export function useMenu() {
  const [menu, setMenu] = useState<PublicMenu | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api.menu().then(setMenu).catch((e: ApiError) => setError(e.message));
  };
  useEffect(load, []);
  return { menu, error, reload: load };
}

export function Stepper({ qty, onChange, name }: { qty: number; onChange: (q: number) => void; name: string }) {
  if (!qty) return <button className="btn primary sm add-btn" onClick={() => onChange(1)} aria-label={`Add ${name}`}>Add</button>;
  return (
    <div className="stepper" role="group" aria-label={`${name} quantity`}>
      <button onClick={() => onChange(qty - 1)} aria-label={`Remove one ${name}`}>−</button>
      <b>{qty}</b>
      <button onClick={() => onChange(Math.min(MAX_QTY, qty + 1))} aria-label={`Add one more ${name}`} disabled={qty >= MAX_QTY}>+</button>
    </div>
  );
}

function ItemCard({ item, qty, onQty }: { item: MenuItem; qty: number; onQty: (q: number) => void }) {
  const n = item.nutrition;
  const approx = n && !n.complete ? '≥' : '';
  return (
    <div className="menu-item">
      <div style={{ minWidth: 0 }}>
        <div className="menu-name">{item.name}{item.variant && <span className="muted"> · {item.variant}</span>}</div>
        {item.description && <div className="small" style={{ marginTop: 2 }}>{item.description}</div>}
        {item.ingredients.length > 0 && <div className="small muted" style={{ marginTop: 4 }}>{item.ingredients.join(' · ')}</div>}
        {n && (
          <div className="chips">
            {n.protein && <span className="chip">💪 {approx}{n.protein} g protein</span>}
            {n.fiber && <span className="chip">🌾 {approx}{n.fiber} g fiber</span>}
            {n.energy && <span className="chip">{approx}{n.energy} kcal</span>}
          </div>
        )}
      </div>
      <div className="menu-side">
        <b className="menu-price">{money(new Decimal(item.price))}</b>
        <Stepper qty={qty} onChange={onQty} name={item.name} />
      </div>
    </div>
  );
}

export default function CustomerMenu() {
  const { menu, error, reload } = useMenu();
  const [c, setCart] = useCart();
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');

  const cats = useMemo(() => Array.from(new Set(menu?.items.map((i) => i.category) ?? [])), [menu]);
  const items = (menu?.items ?? []).filter((i) => (!cat || i.category === cat) && (!q || `${i.name} ${i.ingredients.join(' ')}`.toLowerCase().includes(q.toLowerCase())));
  const groups = Array.from(new Set(items.map((i) => i.category))).map((g) => [g, items.filter((i) => i.category === g)] as const);
  const byId = new Map(menu?.items.map((i) => [i.id, i]) ?? []);
  const count = Object.entries(c).reduce((a, [id, n]) => a + (byId.has(id) ? n : 0), 0);
  const total = Object.entries(c).reduce((a, [id, n]) => (byId.has(id) ? a.add(new Decimal(byId.get(id)!.price).mul(n)) : a), new Decimal(0));
  const setQty = (id: string, n: number) => {
    const next = { ...c };
    if (n <= 0) delete next[id];
    else next[id] = n;
    setCart(next);
  };

  return (
    <CustomerShell back={{ href: '#/', label: 'Home' }}>
      {error && (
        <div className="alert error">
          {error} <button className="btn sm" onClick={reload}>Try again</button>
        </div>
      )}
      {!menu && !error && <div className="empty">Loading menu…</div>}
      {menu && (
        <>
          {menu.business.message && <div className="alert info">{menu.business.message}</div>}
          {!menu.business.acceptingOrders && <div className="alert warn">We're not taking orders right now. Please check back soon.</div>}
          {menu.items.length === 0 ? (
            <div className="empty"><h3>Menu coming soon</h3><p>No items are available right now.</p></div>
          ) : (
            <>
              <div className="cat-chips" role="tablist" aria-label="Categories">
                <button className={!cat ? 'on' : ''} onClick={() => setCat('')}>All</button>
                {cats.map((x) => <button key={x} className={cat === x ? 'on' : ''} onClick={() => setCat(x)}>{x}</button>)}
              </div>
              {menu.items.length > 6 && <input type="search" placeholder="Search dishes or ingredients…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 12 }} />}
              {groups.map(([g, list]) => (
                <section key={g} style={{ marginBottom: 18 }}>
                  <h2 className="menu-cat">{g}</h2>
                  <div className="menu-list">
                    {list.map((i) => <ItemCard key={i.id} item={i} qty={c[i.id] ?? 0} onQty={(n) => setQty(i.id, n)} />)}
                  </div>
                </section>
              ))}
              {!items.length && <p className="muted">No dishes match your search.</p>}
              <p className="small muted" style={{ textAlign: 'center' }}>Nutrition values are approximate, calculated from ingredient labels.</p>
            </>
          )}
        </>
      )}
      {count > 0 && menu?.business.acceptingOrders && (
        <button className="cart-bar" onClick={() => go('order/cart')}>
          <span>{count} item{count === 1 ? '' : 's'} · <b>{money(total)}</b></span>
          <span>View cart ›</span>
        </button>
      )}
    </CustomerShell>
  );
}
