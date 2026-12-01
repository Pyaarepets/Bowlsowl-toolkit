import { useMemo, useState } from 'react';
import type { AppData } from '../lib/useData';
import { Icon } from '../components/Icon';
import { MarginBadge } from '../components/ui';
import { profit } from '../lib/costing';
import { money, parseDec } from '../lib/decimal';
import { go } from '../lib/route';
import { exportRecipesCsv } from '../lib/reports';
import { fmtNutrient, recipeNutrition } from '../lib/nutrition';

export function recipeProfit(data: AppData, id: string) {
  const r = data.recipes.find((x) => x.id === id)!;
  const c = data.costings.get(id)!;
  const sp = parseDec(r.sellingPrice);
  return { r, c, p: sp && sp.gt(0) && c.complete ? profit(sp, c.totalCost, c.foodCost) : null };
}

export default function Recipes({ data }: { data: AppData }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [sort, setSort] = useState('name');
  const cats = useMemo(() => Array.from(new Set(data.recipes.map((r) => r.category))).sort(), [data.recipes]);

  let list = data.recipes
    .filter((r) => (!cat || r.category === cat) && (!q || `${r.productName} ${r.variant ?? ''} ${r.category}`.toLowerCase().includes(q.toLowerCase())))
    .map((r) => recipeProfit(data, r.id));
  if (sort === 'cost') list = list.sort((a, b) => b.c.totalCost.cmp(a.c.totalCost));
  if (sort === 'margin') list = list.sort((a, b) => (b.p?.grossMargin?.toNumber() ?? -1e9) - (a.p?.grossMargin?.toNumber() ?? -1e9));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Recipes</h1>
          <div className="sub">{data.recipes.length} recipe{data.recipes.length === 1 ? '' : 's'} · costs update automatically when prices change</div>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => exportRecipesCsv(data)} disabled={!data.recipes.length}><Icon name="download" /> CSV</button>
          <button className="btn primary" onClick={() => go('recipes/new')}><Icon name="plus" /> New recipe</button>
        </div>
      </div>
      <div className="toolbar">
        <input type="search" placeholder="Search recipes…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category filter">
          <option value="">All categories</option>
          {cats.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          <option value="name">Sort: name</option>
          <option value="cost">Sort: highest cost</option>
          <option value="margin">Sort: highest margin</option>
        </select>
      </div>
      {list.length === 0 ? (
        <div className="card empty">
          <h3>{data.recipes.length ? 'No matches' : 'No recipes yet'}</h3>
          <p>{data.ingredients.length ? 'Create a recipe from your saved ingredients.' : 'Add ingredients first, then build recipes from them.'}</p>
          <button className="btn primary" onClick={() => go(data.ingredients.length ? 'recipes/new' : 'ingredients')}>{data.ingredients.length ? 'New recipe' : 'Add ingredients'}</button>
        </div>
      ) : (
        <div className="cards">
          {list.map(({ r, c, p }) => (
            <button key={r.id} className="rcard" onClick={() => go('recipes/' + r.id)}>
              <div className="row">
                <span className="badge">{r.category}</span>
                {!c.complete && <span className="badge amber">⚠ Incomplete</span>}
                {r.onMenu && <span className="badge green">At counter</span>}
                <span className="spacer" />
                <MarginBadge margin={p?.grossMargin ?? null} />
              </div>
              <div>
                <div className="title">{r.productName}</div>
                {r.variant && <div className="small muted">{r.variant}</div>}
              </div>
              {(() => {
                const n = recipeNutrition(r, data.ctx);
                if (!n.anyData) return null;
                const pm = n.missing.protein.length ? '≥' : '';
                const fm = n.missing.fiber.length ? '≥' : '';
                return <div className="small muted">💪 {pm}{fmtNutrient(n.totals.protein, 'g')} protein · 🌾 {fm}{fmtNutrient(n.totals.fiber, 'g')} fiber · {n.missing.energy.length ? '≥' : ''}{fmtNutrient(n.totals.energy, 'kcal')}</div>;
              })()}
              <div className="stats">
                <div><span>Cost</span><b>{money(c.totalCost)}</b></div>
                <div><span>Price</span><b>{r.sellingPrice ? money(parseDec(r.sellingPrice)) : '—'}</b></div>
                <div><span>Profit</span><b>{p ? money(p.grossProfit) : '—'}</b></div>
              </div>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
