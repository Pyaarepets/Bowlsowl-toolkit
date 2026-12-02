import { useMemo, useState } from 'react';
import type { AppData } from '../lib/useData';
import { MarginBadge, Metric } from '../components/ui';
import { Decimal, money, qty } from '../lib/decimal';
import { fmtDate, fmtDateTime } from '../lib/csv';
import { go } from '../lib/route';
import { stockLabel, toBaseIng, unitLabel } from '../lib/units';
import { KIND_LABEL, purchaseQty } from '../lib/inventory';
import { runSalesSync, useSalesSyncState, useStock, type StockRow } from '../lib/useStock';
import { ProductionModal, StartInventoryModal, StockMoveModal, askVoid, type MoveMode } from '../components/StockForms';
import { saveSettings } from '../db/repo';
import { ownerToken } from '../lib/api';
import { recipeProfit } from './Recipes';

const STATUS: Record<StockRow['status'], [string, string]> = { ok: ['In stock', 'green'], low: ['Low', 'amber'], out: ['Out', 'red'] };

export function StockTabs({ active }: { active: 'ingredients' | 'inventory' }) {
  return (
    <div className="seg" style={{ marginBottom: 12 }}>
      <a href="#/ingredients" className={active === 'ingredients' ? 'active' : ''}>Ingredients</a>
      <a href="#/inventory" className={active === 'inventory' ? 'active' : ''}>Stock</a>
    </div>
  );
}

export function StatusBadge({ row }: { row: Pick<StockRow, 'status'> }) {
  const [label, color] = STATUS[row.status];
  return <span className={`badge ${color}`}>{label}</span>;
}

export default function Inventory({ data }: { data: AppData }) {
  const stock = useStock(data);
  const sync = useSalesSyncState();
  const [modal, setModal] = useState<null | 'start' | 'production' | MoveMode>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'' | 'low' | 'out'>('');

  const low = stock.rows.filter((r) => r.status === 'low');
  const out = stock.rows.filter((r) => r.status === 'out');
  const list = stock.rows
    .filter((r) => (!filter || r.status === filter) && (!q || r.ing.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => ({ out: 0, low: 1, ok: 2 }[a.status] - { out: 0, low: 1, ok: 2 }[b.status]) || a.ing.name.localeCompare(b.ing.name));

  const recentPurchases = useMemo(() => [...data.purchases].sort((a, b) => (a.purchaseDate === b.purchaseDate ? b.createdAt - a.createdAt : a.purchaseDate < b.purchaseDate ? 1 : -1)).slice(0, 6), [data.purchases]);
  const recentUse = useMemo(() => {
    // one row per event (an order or production batch can touch many ingredients)
    const groups = new Map<string, { key: string; date: string; kind: string; reason?: string; lines: string[]; createdAt: number; id: string; voided: boolean }>();
    for (const m of [...data.stock].filter((x) => x.kind !== 'opening').sort((a, b) => b.createdAt - a.createdAt)) {
      const key = m.ref ?? m.id;
      const i = data.ctx.ingredients.get(m.ingredientId);
      const g = groups.get(key) ?? { key, date: m.date, kind: KIND_LABEL[m.kind], reason: m.reason, lines: [], createdAt: m.createdAt, id: m.id, voided: !!m.voidedAt };
      if (i) g.lines.push(`${i.name} ${Number(m.qty) > 0 ? '+' : '−'}${stockLabel(new Decimal(m.qty).abs(), i.dimension)}`);
      groups.set(key, g);
    }
    return [...groups.values()].slice(0, 8);
  }, [data.stock, data.ctx.ingredients]);
  const products = useMemo(() => data.recipes.map((r) => recipeProfit(data, r.id)), [data]);

  if (!stock.started) {
    return (
      <>
        <Head data={data} />
        <div className="card empty" style={{ maxWidth: 620, margin: '20px auto' }}>
          <h2 style={{ marginBottom: 8 }}>Track your stock</h2>
          <p>Count what's on your shelf once. After that, every purchase adds stock and every paid counter order deducts the recipe quantities automatically – 2 sandwiches × 2 bread slices = 4 slices less.</p>
          <p className="small muted">Your existing purchases, prices and recipes are not changed.</p>
          <button className="btn primary" onClick={() => setModal('start')} disabled={!data.ingredients.length}>Start stock tracking</button>
          {!data.ingredients.length && <p className="small muted">Add ingredients first.</p>}
        </div>
        {modal === 'start' && <StartInventoryModal data={data} onClose={() => setModal(null)} />}
      </>
    );
  }

  return (
    <>
      <Head data={data}>
        <button className="btn" onClick={() => setModal('production')}>Record production</button>
        <button className="btn" onClick={() => setModal('wastage')}>Wastage</button>
        <button className="btn primary" onClick={() => setModal('adjust')}>Adjust / count</button>
      </Head>
      <SyncLine data={data} sync={sync} />
      {out.length > 0 && <div className="alert error">Out of stock: {out.map((r) => r.ing.name).join(', ')}</div>}
      {low.length > 0 && <div className="alert warn">Low stock: {low.map((r) => `${r.ing.name} (${stockLabel(r.onHand, r.ing.dimension)})`).join(', ')}</div>}

      <div className="metrics">
        <Metric label="Ingredients" value={data.ingredients.length} hint={`tracked since ${fmtDate(stock.start)}`} />
        <Metric accent label="Inventory value" value={money(stock.value)} hint={stock.unvalued ? `${stock.unvalued} without price or stock` : 'at current cost'} />
        <Metric label="Low stock" value={low.length} hint={low.length ? 'at or below minimum' : 'none'} />
        <Metric label="Out of stock" value={out.length} hint={out.length ? 'zero or below' : 'none'} />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><h2>Stock levels</h2></div>
        <div className="toolbar">
          <input type="search" placeholder="Search stock…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={filter} onChange={(e) => setFilter(e.target.value as '' | 'low' | 'out')} aria-label="Stock filter">
            <option value="">All items</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Ingredient</th><th className="num">Available</th><th className="num">Value</th><th>Status</th></tr></thead>
            <tbody>
              {list.map((r) => {
                const pct = r.min && r.min.gt(0) ? Math.max(0, Math.min(100, Number(r.onHand.div(r.min.mul(3)).mul(100).toFixed(0)))) : null;
                return (
                  <tr key={r.ing.id} className="click" onClick={() => go('ingredients/' + r.ing.id)}>
                    <td><b>{r.ing.name}</b>{r.min && <div className="small muted">min {stockLabel(r.min, r.ing.dimension)}</div>}{pct !== null && <div className={`stock-bar ${r.status}`}><i style={{ width: pct + '%' }} /></div>}</td>
                    <td className="num nowrap"><b style={r.onHand.isNeg() ? { color: 'var(--red)' } : undefined}>{stockLabel(r.onHand, r.ing.dimension)}</b>{packHint(r)}</td>
                    <td className="num">{r.value ? money(r.value) : '—'}</td>
                    <td><StatusBadge row={r} /></td>
                  </tr>
                );
              })}
              {!list.length && <tr><td colSpan={4} className="muted">Nothing matches.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><h2>Recent purchases</h2><div className="actions"><a className="btn sm" href="#/ingredients">+ Purchase</a></div></div>
          {recentPurchases.length === 0 ? <p className="muted small">No purchases yet.</p> : (
            <table><tbody>
              {recentPurchases.map((b) => {
                const i = data.ctx.ingredients.get(b.ingredientId);
                if (!i) return null;
                const added = purchaseQty(b, i);
                return (
                  <tr key={b.id} className="click" onClick={() => go('ingredients/' + i.id)}>
                    <td><b>{i.name}</b><div className="small muted">{fmtDate(b.purchaseDate)} · {qty(b.quantity)} {unitLabel(b.unit, i)}{b.purchaseDate < stock.start ? ' · before tracking' : ''}</div></td>
                    <td className="num">{money(new Decimal(b.price))}<div className="small muted">{added ? '+' + stockLabel(added, i.dimension) : ''}</div></td>
                  </tr>
                );
              })}
            </tbody></table>
          )}
        </div>
        <div className="card">
          <h2 style={{ marginBottom: 8 }}>Recent consumption &amp; changes</h2>
          {recentUse.length === 0 ? <p className="muted small">Counter sales, production, wastage and adjustments appear here.</p> : (
            <table><tbody>
              {recentUse.map((g) => (
                <tr key={g.key} className={'move-row' + (g.voided ? ' voided' : '')}>
                  <td><b>{g.kind}</b> <span className="small muted">{fmtDate(g.date)}</span>{g.reason && <div className="small muted">{g.reason}</div>}<div className="small">{g.lines.join(' · ')}</div></td>
                  <td className="num">{!g.voided && <button className="btn ghost sm" onClick={() => askVoid(g.id)} title="Cancel this entry">Undo</button>}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h2>Products – cost &amp; gross profit</h2></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product</th><th className="num">Recipe cost</th><th className="num">Price</th><th className="num">Gross profit</th><th className="num">Margin</th></tr></thead>
            <tbody>
              {products.map(({ r, c, p }) => (
                <tr key={r.id} className="click" onClick={() => go('recipes/' + r.id)}>
                  <td><b>{r.productName}</b>{r.variant && <span className="muted"> · {r.variant}</span>}{!c.complete && <> <span className="badge amber">incomplete</span></>}</td>
                  <td className="num">{money(c.totalCost)}</td>
                  <td className="num">{r.sellingPrice ? money(new Decimal(r.sellingPrice)) : '—'}</td>
                  <td className="num">{p ? money(p.grossProfit) : '—'}</td>
                  <td className="num"><MarginBadge margin={p?.grossMargin ?? null} /></td>
                </tr>
              ))}
              {!products.length && <tr><td colSpan={5} className="muted">No recipes yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {modal === 'production' && <ProductionModal data={data} onClose={() => setModal(null)} />}
      {(modal === 'wastage' || modal === 'adjust' || modal === 'count') && <StockMoveModal data={data} mode={modal} onClose={() => setModal(null)} />}
    </>
  );
}

function packHint(r: StockRow) {
  const p = r.ing.packs?.[0];
  if (!p || r.onHand.lte(0)) return null;
  try {
    const per = toBaseIng(new Decimal(1), p.unit, r.ing);
    return <div className="small muted">≈ {r.onHand.div(per).toDecimalPlaces(1).toString()} {unitLabel(p.unit, r.ing)}</div>;
  } catch { return null; }
}

function Head({ children }: { data?: AppData; children?: React.ReactNode }) {
  return (
    <>
      <StockTabs active="inventory" />
      <div className="page-head">
        <div>
          <h1>Stock</h1>
          <div className="sub">Purchases add stock · counter sales and production deduct it</div>
        </div>
        {children && <div className="actions">{children}</div>}
      </div>
    </>
  );
}

function SyncLine({ data, sync }: { data: AppData; sync: ReturnType<typeof useSalesSyncState> }) {
  if (!ownerToken.get()) return <p className="small muted">Log in with the owner PIN so counter sales can be deducted from stock.</p>;
  const on = data.settings.deductSales !== false;
  return (
    <p className="small muted" style={{ marginTop: 0 }}>
      Counter sales → stock: {on ? (sync.state === 'syncing' ? 'checking…' : sync.state === 'error' ? <span style={{ color: 'var(--red)' }}>couldn't check ({sync.error})</span> : data.settings.salesSyncedAt ? `up to date (${fmtDateTime(data.settings.salesSyncedAt)})` : 'not checked yet') : 'off'}
      {sync.result?.problems.length ? <span style={{ color: 'var(--amber)' }}> · {sync.result.problems.length} item(s) not deducted: {sync.result.problems.slice(0, 3).join('; ')}</span> : null}
      {' '}{on && <button className="btn ghost sm" onClick={runSalesSync}>Check now</button>}
      <button className="btn ghost sm" onClick={() => saveSettings({ deductSales: !on })}>{on ? 'Turn off' : 'Turn on'}</button>
    </p>
  );
}
