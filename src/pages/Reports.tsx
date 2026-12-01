import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { AppData } from '../lib/useData';
import { Icon } from '../components/Icon';
import { Change, Sparkline } from '../components/ui';
import { batchUnitCost, changePct, sortBatches } from '../lib/costing';
import { Decimal, dec, money, pct, unitMoney } from '../lib/decimal';
import { STANDARD_UNIT, UNITS } from '../lib/units';
import { fmtDate } from '../lib/csv';
import { go } from '../lib/route';
import { db } from '../db/db';
import { exportInventoryCsv, exportPurchasesCsv, exportRecipesCsv, exportSnapshotsCsv } from '../lib/reports';
import { recipeProfit } from './Recipes';

export default function Reports({ data }: { data: AppData }) {
  const snapshots = useLiveQuery(() => db.snapshots.orderBy('createdAt').toArray(), []) ?? [];

  const priceHistory = useMemo(
    () =>
      data.ingredients.map((i) => {
        const std = UNITS[STANDARD_UNIT[i.dimension]];
        const pts: { date: string; cost: Decimal }[] = [];
        for (const b of sortBatches(data.purchases.filter((p) => p.ingredientId === i.id))) {
          try { pts.push({ date: b.purchaseDate, cost: batchUnitCost(b, i).mul(std.factor) }); } catch { /* skip */ }
        }
        return { i, std, pts };
      }),
    [data],
  );

  const recipeHistory = useMemo(
    () =>
      data.recipes.map((r) => {
        const s = snapshots.filter((x) => x.recipeId === r.id && x.complete);
        return { r, s, live: data.costings.get(r.id)! };
      }),
    [data, snapshots],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Reports & Export</h1>
          <div className="sub">CSV files open in Excel / Google Sheets. Full backups are in Settings.</div>
        </div>
      </div>

      <div className="metrics">
        {[
          ['Ingredient inventory', 'Current cost of every ingredient', () => exportInventoryCsv(data)],
          ['Recipe costing', 'Cost, price & margin of all recipes', () => exportRecipesCsv(data)],
          ['Purchase history', 'Every purchase batch ever recorded', () => exportPurchasesCsv(data)],
          ['Recipe cost history', 'All saved costing snapshots', () => exportSnapshotsCsv(data, snapshots)],
        ].map(([t, d, fn]) => (
          <button key={t as string} className="metric" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={fn as () => void}>
            <div className="label">Export CSV</div>
            <div className="value" style={{ fontSize: '1.1rem' }}><Icon name="download" /> {t as string}</div>
            <div className="hint">{d as string}</div>
          </button>
        ))}
      </div>

      <div className="stack">
        <div className="card">
          <div className="card-head"><h2>Recipe costing report</h2><span className="small muted">per serving · tap a row for the full cost sheet (printable)</span></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Recipe</th><th className="num">Ingredients</th><th className="num">Wastage</th><th className="num">Packaging</th><th className="num">Consumables</th><th className="num">Total cost</th><th className="num">Price</th><th className="num">Gross profit</th><th className="num">Margin</th><th className="num">Food cost</th></tr></thead>
              <tbody>
                {data.recipes.map((r0) => {
                  const { r, c, p } = recipeProfit(data, r0.id);
                  return (
                    <tr key={r.id} className="click" onClick={() => go('recipes/' + r.id)}>
                      <td><b>{r.productName}</b>{r.variant && <div className="small muted">{r.variant}</div>}{!c.complete && <span className="badge amber">incomplete</span>}</td>
                      <td className="num">{money(c.ingredientCost)}</td>
                      <td className="num">{money(c.wastageCost)}</td>
                      <td className="num">{money(c.packagingCost)}</td>
                      <td className="num">{money(c.consumablesCost)}</td>
                      <td className="num"><b>{money(c.totalCost)}</b></td>
                      <td className="num">{r.sellingPrice ? money(dec(r.sellingPrice)) : '—'}</td>
                      <td className="num">{p ? money(p.grossProfit) : '—'}</td>
                      <td className="num">{p ? pct(p.grossMargin) : '—'}</td>
                      <td className="num">{p ? pct(p.foodCostPct) : '—'}</td>
                    </tr>
                  );
                })}
                {!data.recipes.length && <tr><td colSpan={10} className="muted">No recipes yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-2">
          <div className="card">
            <div className="card-head"><h2>Ingredient price history</h2><span className="small muted">per standard unit</span></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Ingredient</th><th>Trend</th><th className="num">First</th><th className="num">Latest</th><th className="num">Change</th></tr></thead>
                <tbody>
                  {priceHistory.map(({ i, std, pts }) => (
                    <tr key={i.id} className="click" onClick={() => go('ingredients/' + i.id)}>
                      <td><b>{i.name}</b><div className="small muted">{pts.length} purchase{pts.length === 1 ? '' : 's'}{pts.length ? ` · since ${fmtDate(pts[0].date)}` : ''}</div></td>
                      <td><Sparkline values={pts.map((p) => p.cost.toNumber())} width={90} height={28} /></td>
                      <td className="num">{pts[0] ? `${unitMoney(pts[0].cost)}/${std.label}` : '—'}</td>
                      <td className="num">{pts.length ? `${unitMoney(pts[pts.length - 1].cost)}/${std.label}` : '—'}</td>
                      <td className="num"><Change pct={pts.length > 1 ? changePct(pts[0].cost, pts[pts.length - 1].cost) : null} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h2>Recipe cost over time</h2><span className="small muted">from saved snapshots</span></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Recipe</th><th>Trend</th><th className="num">First</th><th className="num">Now</th><th className="num">Change</th></tr></thead>
                <tbody>
                  {recipeHistory.map(({ r, s, live }) => {
                    const first = s[0] ? dec(s[0].totalCost) : null;
                    return (
                      <tr key={r.id} className="click" onClick={() => go('recipes/' + r.id)}>
                        <td><b>{r.productName}</b><div className="small muted">{s.length} snapshot{s.length === 1 ? '' : 's'}{s[0] ? ` · since ${fmtDate(s[0].createdAt)}` : ''}</div></td>
                        <td><Sparkline values={[...s.map((x) => Number(x.totalCost)), live.totalCost.toNumber()]} width={90} height={28} /></td>
                        <td className="num">{first ? money(first) : '—'}</td>
                        <td className="num">{live.complete ? money(live.totalCost) : '—'}</td>
                        <td className="num"><Change pct={live.complete ? changePct(first, live.totalCost) : null} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
