import { useMemo, useState } from 'react';
import type { AppData } from '../lib/useData';
import { Change, MarginBadge, Metric } from '../components/ui';
import { Icon, Wordmark } from '../components/Icon';
import { batchUnitCost, changePct, sortBatches } from '../lib/costing';
import { Decimal, ZERO, money, unitMoney } from '../lib/decimal';
import { STANDARD_UNIT, UNITS } from '../lib/units';
import { fmtDate } from '../lib/csv';
import { go } from '../lib/route';
import { recipeProfit } from './Recipes';
import { loadSampleData } from '../db/sample';
import { RemoveSampleData } from '../components/SampleData';
import { useStock } from '../lib/useStock';
import { stockLabel } from '../lib/units';

export default function Dashboard({ data }: { data: AppData }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const all = useMemo(() => data.recipes.map((r) => recipeProfit(data, r.id)), [data]);
  const complete = all.filter((x) => x.c.complete);
  const avg = complete.length ? complete.reduce((a, x) => a.add(x.c.totalCost), ZERO).div(complete.length) : null;
  const byCost = [...complete].sort((a, b) => b.c.totalCost.cmp(a.c.totalCost));
  const byMargin = all.filter((x) => x.p?.grossMargin).sort((a, b) => b.p!.grossMargin!.cmp(a.p!.grossMargin!));
  const missing = data.ingredients.filter((i) => !data.ctx.unitCosts.get(i.id)?.cost);
  const stock = useStock(data);
  const lowStock = stock.rows.filter((r) => r.status !== 'ok');

  const topIngredient = useMemo(() => {
    let best: { name: string; id: string; std: Decimal; unit: string } | null = null;
    for (const i of data.ingredients) {
      if (i.dimension !== 'mass' && i.dimension !== 'volume') continue;
      const c = data.ctx.unitCosts.get(i.id)?.cost;
      if (!c) continue;
      const std = c.mul(UNITS[STANDARD_UNIT[i.dimension]].factor);
      if (!best || std.gt(best.std)) best = { name: i.name, id: i.id, std, unit: UNITS[STANDARD_UNIT[i.dimension]].label };
    }
    return best;
  }, [data]);

  const recentChanges = useMemo(() => {
    const out: { name: string; id: string; date: string; pct: Decimal | null; cost: Decimal; unit: string }[] = [];
    for (const i of data.ingredients) {
      const b = sortBatches(data.purchases.filter((p) => p.ingredientId === i.id));
      if (b.length < 2) continue;
      try {
        const last = batchUnitCost(b[b.length - 1], i);
        const prev = batchUnitCost(b[b.length - 2], i);
        const std = UNITS[STANDARD_UNIT[i.dimension]];
        out.push({ name: i.name, id: i.id, date: b[b.length - 1].purchaseDate, pct: changePct(prev, last), cost: last.mul(std.factor), unit: std.label });
      } catch { /* skip invalid */ }
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 6);
  }, [data]);

  const cats = Array.from(new Set(data.recipes.map((r) => r.category))).sort();
  const filtered = all.filter(({ r }) => (!cat || r.category === cat) && (!q || `${r.productName} ${r.variant ?? ''}`.toLowerCase().includes(q.toLowerCase())));

  if (!data.ingredients.length && !data.recipes.length) {
    return (
      <div className="card empty" style={{ maxWidth: 620, margin: '40px auto' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}><Wordmark height={110} /></div>
        <h1 style={{ marginBottom: 8 }}>Welcome to Bowl Sowl Costing</h1>
        <p>Record what you pay suppliers, build recipes from your ingredients, and see the exact cost, profit and margin of every bowl.</p>
        <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
          <button className="btn primary" onClick={() => go('ingredients')}><Icon name="plus" /> Add first ingredient</button>
          <button className="btn" onClick={() => loadSampleData().catch((e) => alert(e.message))}>Load Bowl Sowl sample data</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <div className="sub">Direct costs & gross margins across your menu</div>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => go('reports')}><Icon name="reports" /> Reports</button>
          <button className="btn" onClick={() => go('ingredients')}><Icon name="plus" /> Purchase</button>
          <button className="btn primary" onClick={() => go('recipes/new')}><Icon name="plus" /> Recipe</button>
        </div>
      </div>
      <RemoveSampleData data={data} banner />
      {lowStock.length > 0 && <div className="alert warn">Low / out of stock: {lowStock.slice(0, 6).map((r) => `${r.ing.name} (${stockLabel(r.onHand, r.ing.dimension)})`).join(', ')}{lowStock.length > 6 ? ` +${lowStock.length - 6} more` : ''} · <a href="#/inventory">Stock</a></div>}
      {missing.length > 0 && <div className="alert warn">⚠ Missing purchase cost: {missing.map((m) => m.name).join(', ')}</div>}

      <div className="metrics">
        <Metric accent label="Average recipe cost" value={avg ? money(avg) : '—'} hint={`per bowl · ${complete.length} complete recipe${complete.length === 1 ? '' : 's'}`} />
        <Metric label="Ingredients" value={data.ingredients.length} hint={missing.length ? `${missing.length} without price` : 'all priced'} />
        <Metric label="Recipes" value={data.recipes.length} hint={all.length - complete.length ? `${all.length - complete.length} incomplete` : 'all costed'} />
        <Metric label="Most expensive recipe" value={byCost[0] ? money(byCost[0].c.totalCost) : '—'} hint={byCost[0]?.r.productName} />
        <Metric label="Lowest cost recipe" value={byCost.length ? money(byCost[byCost.length - 1].c.totalCost) : '—'} hint={byCost[byCost.length - 1]?.r.productName} />
        <Metric label="Highest cost ingredient" value={topIngredient ? unitMoney(topIngredient.std) : '—'} hint={topIngredient ? `${topIngredient.name} / ${topIngredient.unit}` : undefined} />
      </div>

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2 style={{ marginBottom: 8 }}>Highest gross margin</h2>
          {byMargin.length === 0 ? <p className="muted small">Set selling prices on recipes to see margins.</p> : (
            <table>
              <tbody>
                {byMargin.slice(0, 5).map(({ r, p }) => (
                  <tr key={r.id} className="click" onClick={() => go('recipes/' + r.id)}>
                    <td><b>{r.productName}</b>{r.variant && <div className="small muted">{r.variant}</div>}</td>
                    <td className="num">{money(p!.grossProfit)}</td>
                    <td className="num"><MarginBadge margin={p!.grossMargin} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="card">
          <h2 style={{ marginBottom: 8 }}>Recent price changes</h2>
          {recentChanges.length === 0 ? <p className="muted small">Price changes appear once an ingredient has 2+ purchases.</p> : (
            <table>
              <tbody>
                {recentChanges.map((x) => (
                  <tr key={x.id} className="click" onClick={() => go('ingredients/' + x.id)}>
                    <td><b>{x.name}</b><div className="small muted">{fmtDate(x.date)}</div></td>
                    <td className="num">{unitMoney(x.cost)}/{x.unit}</td>
                    <td className="num"><Change pct={x.pct} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h2>All recipes</h2></div>
        <div className="toolbar">
          <input type="search" placeholder="Search recipes…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category filter">
            <option value="">All categories</option>
            {cats.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Recipe</th><th>Category</th><th className="num">Cost / bowl</th><th className="num">Price</th><th className="num">Profit</th><th className="num">Margin</th><th className="num">Food cost</th></tr></thead>
            <tbody>
              {filtered.map(({ r, c, p }) => (
                <tr key={r.id} className="click" onClick={() => go('recipes/' + r.id)}>
                  <td><b>{r.productName}</b>{r.variant && <span className="muted"> · {r.variant}</span>}{!c.complete && <> <span className="badge amber">incomplete</span></>}</td>
                  <td><span className="badge">{r.category}</span></td>
                  <td className="num">{money(c.totalCost)}</td>
                  <td className="num">{r.sellingPrice ? money(new Decimal(r.sellingPrice)) : '—'}</td>
                  <td className="num">{p ? money(p.grossProfit) : '—'}</td>
                  <td className="num"><MarginBadge margin={p?.grossMargin ?? null} /></td>
                  <td className="num">{p?.foodCostPct ? p.foodCostPct.toFixed(1) + '%' : '—'}</td>
                </tr>
              ))}
              {!filtered.length && <tr><td colSpan={7} className="muted">No recipes match.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
