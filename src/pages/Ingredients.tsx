import { useMemo, useState } from 'react';
import type { AppData } from '../lib/useData';
import { IngredientModal, costLabels } from '../components/IngredientForms';
import { Change } from '../components/ui';
import { Icon } from '../components/Icon';
import { changePct } from '../lib/costing';
import { dec, money, qty } from '../lib/decimal';
import { unitLabel } from '../lib/units';
import { fmtDate } from '../lib/csv';
import { go } from '../lib/route';
import { exportInventoryCsv } from '../lib/reports';
import { ImportCsvButton, TemplateButton } from '../components/ImportCsv';
import { StatusBadge, StockTabs } from './Inventory';
import { useStock } from '../lib/useStock';
import { stockLabel } from '../lib/units';

export default function Ingredients({ data }: { data: AppData }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [adding, setAdding] = useState(false);
  const cats = useMemo(() => Array.from(new Set(data.ingredients.map((i) => i.category))).sort(), [data.ingredients]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of data.purchases) m.set(p.ingredientId, (m.get(p.ingredientId) ?? 0) + 1);
    return m;
  }, [data.purchases]);
  const list = data.ingredients.filter(
    (i) => (!cat || i.category === cat) && (!q || `${i.name} ${i.category} ${i.supplier ?? ''}`.toLowerCase().includes(q.toLowerCase())),
  );
  const missing = data.ingredients.filter((i) => !data.ctx.unitCosts.get(i.id)?.cost);
  const stock = useStock(data);
  const stockOf = new Map(stock.rows.map((r) => [r.ing.id, r]));

  return (
    <>
      <StockTabs active="ingredients" />
      <div className="page-head">
        <div>
          <h1>Ingredients</h1>
          <div className="sub">Purchase prices → automatic cost per g, ml or piece</div>
        </div>
        <div className="actions">
          <TemplateButton data={data} />
          <ImportCsvButton data={data} />
          <button className="btn" onClick={() => exportInventoryCsv(data)} disabled={!data.ingredients.length}><Icon name="download" /> Export CSV</button>
          <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" /> Add ingredient</button>
        </div>
      </div>

      {missing.length > 0 && (
        <div className="alert warn">
          ⚠ {missing.length} ingredient{missing.length > 1 ? 's have' : ' has'} no purchase cost: {missing.map((m) => m.name).join(', ')}. Recipes using them will show as incomplete.
        </div>
      )}

      <div className="card">
        <div className="toolbar">
          <input type="search" placeholder="Search ingredients or suppliers…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category filter">
            <option value="">All categories</option>
            {cats.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        {list.length === 0 ? (
          <div className="empty">
            <h3>{data.ingredients.length ? 'No matches' : 'No ingredients yet'}</h3>
            <p>{data.ingredients.length ? 'Try another search.' : 'Add your first ingredient, or load the Bowl Sowl sample data in Settings.'}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ingredient</th>
                  <th>Category</th>
                  <th>Last purchase</th>
                  {stock.started && <th className="num">In stock</th>}
                  <th className="num">Current cost</th>
                  <th className="num">Per std. unit</th>
                  <th className="num">Price change</th>
                  <th className="num">Purchases</th>
                </tr>
              </thead>
              <tbody>
                {list.map((i) => {
                  const uc = data.ctx.unitCosts.get(i.id)!;
                  const l = costLabels(uc.cost, i.dimension);
                  const last = uc.latest;
                  return (
                    <tr key={i.id} className="click" onClick={() => go('ingredients/' + i.id)}>
                      <td>
                        <b>{i.name}</b>
                        {i.supplier && <div className="small muted">{i.supplier}</div>}
                      </td>
                      <td><span className="badge">{i.category}</span></td>
                      <td className="nowrap">
                        {last ? (
                          <>
                            {money(dec(last.price))} / {qty(last.quantity)} {unitLabel(last.unit, i)}
                            <div className="small muted">{fmtDate(last.purchaseDate)}</div>
                          </>
                        ) : (
                          <span className="badge amber">No purchase</span>
                        )}
                      </td>
                      {stock.started && <td className="num nowrap">{stockOf.get(i.id) ? <>{stockLabel(stockOf.get(i.id)!.onHand, i.dimension)}{stockOf.get(i.id)!.status !== 'ok' && <div><StatusBadge row={stockOf.get(i.id)!} /></div>}</> : '—'}</td>}
                      <td className="num">{uc.cost ? <b>{l.base}</b> : <span className="badge red">Missing</span>}</td>
                      <td className="num">{l.std}</td>
                      <td className="num"><Change pct={changePct(uc.previousCost, uc.latestCost)} /></td>
                      <td className="num">{counts.get(i.id) ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {adding && <IngredientModal data={data} onClose={() => setAdding(false)} onSaved={(id) => go('ingredients/' + id)} />}
    </>
  );
}
