import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { AppData } from '../lib/useData';
import { Icon, Logo } from '../components/Icon';
import { Change, Metric, NumInput, Sparkline, Warnings, MarginBadge } from '../components/ui';
import { CostBreakdown, wastageLabel } from '../components/RecipeCost';
import { MARGIN_OPTIONS, ROUNDING_LABEL, changePct, marginTable, profit, roundPrice, suggestedPrice, type LineResult } from '../lib/costing';
import { Decimal, dec, money, parseDec, pct, qty, unitMoney } from '../lib/decimal';
import { fmtDate, fmtDateTime } from '../lib/csv';
import { go } from '../lib/route';
import { db } from '../db/db';
import { deleteRecipe, duplicateRecipe, takeSnapshot, updateRecipePricing } from '../db/repo';
import { exportRecipeDetailCsv } from '../lib/reports';
import type { RoundingMode } from '../types';

function LinesTable({ title, rows, note, total }: { title: string; rows: LineResult[]; note: string; total: Decimal }) {
  if (!rows.length) return null;
  return (
    <div className="card">
      <div className="card-head"><h2>{title}</h2><span className="small muted">{note}</span></div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Unit cost</th><th className="num">Cost</th><th className="num">Share</th></tr></thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id}>
                <td>{l.name}{l.warning && <div className="small" style={{ color: 'var(--amber)' }}>⚠ {l.warning}</div>}</td>
                <td className="num">{qty(l.quantity)} {l.unit === 'item' ? '' : l.unit}</td>
                <td className="num">{l.unitCost ? `${unitMoney(l.unitCost)}/${l.baseUnit}` : '—'}</td>
                <td className="num"><b>{l.cost ? money(l.cost) : <span className="badge red">Missing</span>}</b></td>
                <td className="num muted">{l.cost && total.gt(0) ? pct(l.cost.div(total).mul(100), 0) : '—'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}>Total</td><td className="num">{money(total)}</td><td /></tr></tfoot>
        </table>
      </div>
    </div>
  );
}

export default function RecipeDetail({ id, data }: { id: string; data: AppData }) {
  const r = data.recipes.find((x) => x.id === id);
  const snapshots = useLiveQuery(() => db.snapshots.where('recipeId').equals(id).sortBy('createdAt'), [id]) ?? [];
  const [tryPrice, setTryPrice] = useState<string | null>(null);
  const [customMargin, setCustomMargin] = useState<string | null>(null);
  const [customQty, setCustomQty] = useState('100');

  if (!r) return <div className="empty"><h3>Recipe not found</h3><a href="#/recipes">Back to recipes</a></div>;
  const c = data.costings.get(id)!;
  const rounding = (r.rounding ?? 'end9') as RoundingMode;
  const priceStr = tryPrice ?? r.sellingPrice ?? '';
  const sp = parseDec(priceStr);
  const p = sp && sp.gt(0) && c.complete ? profit(sp, c.totalCost, c.foodCost) : null;
  const marginStr = customMargin ?? r.targetMargin ?? '55';
  const m = parseDec(marginStr);
  const mValid = m && m.gte(0) && m.lt(100);
  const custom = c.complete && mValid ? suggestedPrice(c.totalCost, m!) : null;
  const customRounded = custom ? roundPrice(custom, rounding) : null;
  const table = c.complete && c.totalCost.gt(0) ? marginTable(c.totalCost, rounding, MARGIN_OPTIONS) : [];
  const savedPrice = parseDec(r.sellingPrice);

  const setPrice = (v: Decimal) => {
    updateRecipePricing(id, { sellingPrice: v.toDecimalPlaces(2).toString() });
    setTryPrice(null);
  };
  const remove = async () => {
    if (!confirm(`Delete recipe "${r.productName}" and its cost history?`)) return;
    await deleteRecipe(id);
    go('recipes');
  };

  const qtyRows = Array.from(new Set([1, Number(c.servings.toString()), 10, 25, 50])).sort((a, b) => a - b);
  const cq = parseDec(customQty);

  return (
    <>
      <div className="print-only" style={{ marginBottom: 12 }}>
        <div className="row"><Logo size={28} /><b style={{ fontFamily: 'var(--serif)', fontSize: '1.2rem' }}>BowlSoul</b><span className="muted">Healthy Bites, Happy Souls. · Recipe cost sheet · {fmtDate(new Date().toISOString().slice(0, 10))}</span></div>
      </div>
      <div className="page-head">
        <div>
          <a href="#/recipes" className="small no-print"><Icon name="back" size={14} /> Recipes</a>
          <h1>{r.productName}</h1>
          <div className="sub">{[r.category, r.variant, r.servingSize && `Serving: ${r.servingSize}`, `Batch yields ${r.servings} serving${r.servings === '1' ? '' : 's'}`].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="actions no-print">
          <button className="btn danger" onClick={remove}><Icon name="trash" /></button>
          <button className="btn" onClick={async () => go('recipes/' + (await duplicateRecipe(id)) + '/edit')}><Icon name="copy" /> Duplicate</button>
          <button className="btn" onClick={() => exportRecipeDetailCsv(data, r)}><Icon name="download" /> CSV</button>
          <button className="btn" onClick={() => window.print()}><Icon name="print" /> Print</button>
          <button className="btn primary" onClick={() => go(`recipes/${id}/edit`)}><Icon name="edit" /> Edit</button>
        </div>
      </div>

      <Warnings items={c.warnings} title="Cost is incomplete – profit figures are hidden until all costs are known" />

      <div className="metrics">
        <Metric accent label="Direct cost / serving" value={money(c.totalCost)} hint={c.complete ? 'Ingredients + wastage + packaging + consumables' : 'Incomplete'} />
        <Metric label="Selling price" value={savedPrice ? money(savedPrice) : '—'} hint="Net of GST" />
        {(() => {
          const sp0 = savedPrice && savedPrice.gt(0) && c.complete ? profit(savedPrice, c.totalCost, c.foodCost) : null;
          return (
            <>
              <Metric label="Gross profit" value={sp0 ? money(sp0.grossProfit) : '—'} hint="per serving" />
              <Metric label="Gross margin" value={sp0 ? pct(sp0.grossMargin) : '—'} hint={sp0 ? `Markup on cost ${pct(sp0.markup)}` : undefined} />
              <Metric label="Food cost %" value={sp0 ? pct(sp0.foodCostPct) : '—'} hint="(ingredients + wastage) ÷ price" />
            </>
          );
        })()}
      </div>

      <div className="split">
        <div className="stack">
          <LinesTable title="Ingredients" rows={c.lines} note={`for ${r.servings} serving${r.servings === '1' ? '' : 's'}`} total={c.batchIngredientCost} />
          <LinesTable title="Packaging" rows={c.packaging} note="per serving" total={c.packagingCost} />
          <LinesTable title="Direct consumables" rows={c.consumables} note="per serving" total={c.consumablesCost} />

          <div className="card">
            <div className="card-head"><h2>Selling price & margin</h2></div>
            {!c.complete ? (
              <p className="muted">Add the missing purchase costs to see profit and suggested prices.</p>
            ) : (
              <>
                <div className="form-grid no-print">
                  <div className="field">
                    <span>Try a selling price</span>
                    <div className="row" style={{ flexWrap: 'nowrap' }}>
                      <div className="input-prefix" style={{ flex: 1 }}><b>₹</b><NumInput value={priceStr} onChange={setTryPrice} aria-label="Try selling price" /></div>
                      {tryPrice !== null && sp && <button className="btn sm primary" onClick={() => setPrice(sp)}>Save</button>}
                    </div>
                  </div>
                  <div className="field">
                    <span>Target gross margin %</span>
                    <NumInput value={marginStr} onChange={setCustomMargin} aria-label="Target margin" />
                  </div>
                  <div className="field">
                    <span>Price rounding</span>
                    <select value={rounding} onChange={(e) => updateRecipePricing(id, { rounding: e.target.value as RoundingMode })}>
                      {Object.entries(ROUNDING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                </div>
                {p && (
                  <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', marginTop: 14, gap: 10 }}>
                    <div><div className="small muted">Gross profit</div><b className={p.grossProfit.isNeg() ? 'up' : ''}>{money(p.grossProfit)}</b></div>
                    <div><div className="small muted">Gross margin</div><b>{pct(p.grossMargin)}</b></div>
                    <div><div className="small muted">Food cost</div><b>{pct(p.foodCostPct)}</b></div>
                    <div><div className="small muted">Markup on cost*</div><b>{pct(p.markup)}</b></div>
                  </div>
                )}
                {!mValid && <div className="alert error" style={{ marginTop: 12 }}>Target margin must be between 0 and 99.99%.</div>}
                {custom && customRounded && (
                  <div className="alert info" style={{ marginTop: 12 }}>
                    For a <b>{pct(m!, 1)}</b> margin: exact price <b>{money(custom)}</b> → rounded <b>{money(customRounded)}</b>, actual margin <b>{pct(customRounded.sub(c.totalCost).div(customRounded).mul(100))}</b>, profit <b>{money(customRounded.sub(c.totalCost))}</b>.{' '}
                    <button className="btn sm no-print" onClick={() => setPrice(customRounded)}>Use {money(customRounded)}</button>
                  </div>
                )}
                <div className="section-title">Suggested selling prices · {ROUNDING_LABEL[rounding]}</div>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Target margin</th><th className="num">Exact price</th><th className="num">Rounded price</th><th className="num">Gross profit</th><th className="num">Actual margin</th><th className="no-print" /></tr></thead>
                    <tbody>
                      {table.map((row) => (
                        <tr key={row.target} className={savedPrice && row.roundedPrice.eq(savedPrice) ? 'hl' : ''}>
                          <td>{row.target}%</td>
                          <td className="num muted">{money(row.exactPrice)}</td>
                          <td className="num"><b>{money(row.roundedPrice)}</b></td>
                          <td className="num">{money(row.grossProfit)}</td>
                          <td className="num"><MarginBadge margin={row.actualMargin} /></td>
                          <td className="no-print num"><button className="btn sm ghost" onClick={() => setPrice(row.roundedPrice)}>Use</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="small muted" style={{ marginTop: 8 }}>
                  Suggested price = cost ÷ (1 − margin). Prices are rounded <b>up</b>, so the actual margin is never below target.
                  *Markup is profit ÷ cost and is not the same as gross margin (profit ÷ price). Rent, salaries and electricity are excluded – this is gross profit on direct costs only.
                </p>
              </>
            )}
          </div>
        </div>

        <div className="stack sticky">
          <div className="card">
            <h2 style={{ marginBottom: 8 }}>Cost breakdown / serving</h2>
            <CostBreakdown c={c} wastageLabel={wastageLabel(r.wastageType, r.wastageValue)} />
          </div>

          <div className="card">
            <h2 style={{ marginBottom: 8 }}>Multiple servings</h2>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Servings</th><th className="num">Total cost</th><th className="num">Revenue</th><th className="num">Gross profit</th></tr></thead>
                <tbody>
                  {[...qtyRows.map(String), customQty].map((n, i) => {
                    const nq = i === qtyRows.length ? cq : dec(n);
                    const valid = nq && nq.gt(0);
                    return (
                      <tr key={i}>
                        <td>{i === qtyRows.length ? <span className="no-print" style={{ display: 'inline-block', width: 80 }}><NumInput value={customQty} onChange={setCustomQty} aria-label="Custom servings" /></span> : n}</td>
                        <td className="num">{valid ? money(c.totalCost.mul(nq!)) : '—'}</td>
                        <td className="num">{valid && savedPrice ? money(savedPrice.mul(nq!)) : '—'}</td>
                        <td className="num">{valid && savedPrice && c.complete ? money(savedPrice.sub(c.totalCost).mul(nq!)) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Cost history</h2>
              <div className="actions no-print"><button className="btn sm" onClick={() => takeSnapshot(r, 'manual', data.ctx)}>Save snapshot</button></div>
            </div>
            <Sparkline values={snapshots.map((s) => Number(s.totalCost))} width={300} height={50} />
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table>
                <thead><tr><th>When</th><th>Why</th><th className="num">Cost / serving</th><th className="num">Change</th></tr></thead>
                <tbody>
                  {[...snapshots].reverse().slice(0, 12).map((s, i, arr) => {
                    const prev = arr[i + 1];
                    return (
                      <tr key={s.id}>
                        <td className="small nowrap">{fmtDateTime(s.createdAt)}</td>
                        <td className="small">{s.reason === 'price-change' ? 'Price change' : s.reason === 'saved' ? 'Recipe saved' : 'Manual'}{!s.complete && <span className="badge amber">incomplete</span>}</td>
                        <td className="num">{money(dec(s.totalCost))}</td>
                        <td className="num">{prev ? <Change pct={changePct(dec(prev.totalCost), dec(s.totalCost))} /> : <span className="muted">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {snapshots.length > 0 && !dec(snapshots[snapshots.length - 1].totalCost).eq(c.totalCost) && (
              <p className="small muted">Live cost differs from last snapshot (settings changed). <button className="btn sm ghost" onClick={() => takeSnapshot(r, 'manual', data.ctx)}>Record now</button></p>
            )}
          </div>
          {r.notes && <div className="card"><h3 style={{ marginBottom: 6 }}>Notes</h3><p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{r.notes}</p></div>}
        </div>
      </div>
    </>
  );
}
