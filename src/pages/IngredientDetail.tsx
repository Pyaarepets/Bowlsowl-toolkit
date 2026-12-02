import { useState } from 'react';
import type { AppData } from '../lib/useData';
import { IngredientModal, PurchaseModal, costLabels } from '../components/IngredientForms';
import { Change, Metric, Sparkline } from '../components/ui';
import { Icon } from '../components/Icon';
import { batchUnitCost, changePct, sortBatches } from '../lib/costing';
import { Decimal, dec, money, qty, unitMoney } from '../lib/decimal';
import { BASE_UNIT, DIMENSION_LABEL, STANDARD_UNIT, UNITS, unitLabel } from '../lib/units';
import { fmtDate, today } from '../lib/csv';
import { go } from '../lib/route';
import { ValidationError, deleteIngredient, deletePurchase } from '../db/repo';
import type { PurchaseBatch } from '../types';
import { removeLinkedPurchase } from '../lib/purchasePay';
import { NUTRIENTS, hasNutrition, nutritionBasisLabel } from '../lib/nutrition';
import { StockCard } from '../components/StockCard';

export default function IngredientDetail({ id, data }: { id: string; data: AppData }) {
  const ing = data.ctx.ingredients.get(id);
  const [editing, setEditing] = useState(false);
  const [purchase, setPurchase] = useState<PurchaseBatch | 'new' | null>(null);
  const [error, setError] = useState('');

  if (!ing) return <div className="empty"><h3>Ingredient not found</h3><a href="#/ingredients">Back to ingredients</a></div>;

  const uc = data.ctx.unitCosts.get(id)!;
  const batches = sortBatches(data.purchases.filter((p) => p.ingredientId === id));
  const withCost = batches.map((b, i) => {
    let cost: Decimal | null = null;
    try { cost = batchUnitCost(b, ing); } catch { /* invalid batch */ }
    return { b, cost, idx: i };
  });
  const usedIn = data.recipes.filter((r) => [...r.lines, ...r.packaging, ...r.consumables].some((l) => l.ingredientId === id));
  const l = costLabels(uc.cost, ing.dimension);
  const std = STANDARD_UNIT[ing.dimension];
  const stdFactor = UNITS[std].factor;
  const t = today();

  const remove = async () => {
    if (!confirm(`Delete "${ing.name}" and all ${batches.length} purchase records? This cannot be undone.`)) return;
    try {
      await deleteIngredient(id);
      go('ingredients');
    } catch (e) {
      setError(e instanceof ValidationError ? e.errors.join(' ') : String(e));
    }
  };

  const removeBatch = async (b: PurchaseBatch) => {
    if (!confirm(`Delete the purchase of ${fmtDate(b.purchaseDate)} (₹${b.price})? Historical records are normally kept – only delete entries made by mistake.`)) return;
    if (b.payment?.txnId) {
      if (confirm('This purchase is recorded in the Finance cashbook. Remove that cashbook entry too?\n\nOK = remove it as well · Cancel = keep the cashbook entry')) {
        try { await removeLinkedPurchase(b); } catch (e) { alert(`Couldn't remove the cashbook entry (${(e as Error).message}). Remove it in Finance → Expenses.`); }
      }
    }
    await deletePurchase(b.id);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <a href="#/ingredients" className="small"><Icon name="back" size={14} /> Ingredients</a>
          <h1>{ing.name}</h1>
          <div className="sub">
            {ing.category} · {DIMENSION_LABEL[ing.dimension]}
            {ing.supplier && ` · ${ing.supplier}`}
            {ing.density && ` · density ${ing.density} g/ml`}
            {ing.packs?.map((p) => ` · 1 ${unitLabel(p.unit, ing)} = ${qty(p.contains)} ${unitLabel(p.containsUnit)}`)}
          </div>
        </div>
        <div className="actions">
          <button className="btn danger" onClick={remove}><Icon name="trash" /> Delete</button>
          <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" /> Edit</button>
          <button className="btn primary" onClick={() => setPurchase('new')}><Icon name="plus" /> Add purchase</button>
        </div>
      </div>
      {error && <div className="alert error">{error}</div>}
      {!uc.cost && <div className="alert warn">⚠ No purchase cost recorded{uc.error ? ` (${uc.error})` : ''}. Add a purchase so recipes can be costed.</div>}

      <div className="metrics">
        <Metric accent label={`Current cost per ${BASE_UNIT[ing.dimension]}`} value={uc.cost ? unitMoney(uc.cost) : '—'} hint={uc.method === 'wac' ? `Weighted avg of ${uc.batchesUsed} purchase${uc.batchesUsed === 1 ? '' : 's'}` : 'Latest purchase price'} />
        <Metric label={`Per ${UNITS[std].label}`} value={l.std.split('/')[0]} hint="Standard unit" />
        {(ing.dimension === 'mass' || ing.dimension === 'volume') && (
          <Metric label={`Per 100 ${BASE_UNIT[ing.dimension]}`} value={uc.cost ? money(uc.cost.mul(100)) : '—'} />
        )}
        <Metric label="Latest purchase" value={uc.latestCost ? unitMoney(uc.latestCost) : '—'} hint={uc.latest ? fmtDate(uc.latest.purchaseDate) : 'none'} />
        <Metric label="vs previous purchase" value={<Change pct={changePct(uc.previousCost, uc.latestCost)} />} hint={uc.previousCost ? `was ${unitMoney(uc.previousCost)}/${BASE_UNIT[ing.dimension]}` : 'no earlier purchase'} />
      </div>

      <div className="grid">
        <StockCard data={data} ing={ing} />
        <div className="card">
          <div className="card-head">
            <h2>Purchase history</h2>
            <span className="badge">{batches.length} batch{batches.length === 1 ? '' : 'es'}</span>
            <div className="actions">
              <Sparkline values={withCost.filter((x) => x.cost).map((x) => Number(x.cost!.mul(stdFactor).toFixed(4)))} width={160} height={36} />
            </div>
          </div>
          {batches.length === 0 ? (
            <div className="empty">No purchases yet.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Supplier</th>
                    <th className="num">Price</th>
                    <th className="num">Purchased</th>
                    <th className="num">Usable</th>
                    <th className="num">Cost / {BASE_UNIT[ing.dimension]}</th>
                    <th className="num">Cost / {UNITS[std].label}</th>
                    <th className="num">Change</th>
                    <th>Expiry</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {[...withCost].reverse().map(({ b, cost, idx }) => {
                    const prev = idx > 0 ? withCost[idx - 1].cost : null;
                    const expired = b.expiryDate && b.expiryDate < t;
                    return (
                      <tr key={b.id} className={idx === withCost.length - 1 ? 'hl' : ''}>
                        <td className="nowrap">{fmtDate(b.purchaseDate)}{idx === withCost.length - 1 && <div className="small muted">latest</div>}</td>
                        <td>{b.supplier || <span className="muted">—</span>}{b.notes && <div className="small muted">{b.notes}</div>}</td>
                        <td className="num">{money(dec(b.price))}</td>
                        <td className="num">{qty(b.quantity)} {unitLabel(b.unit, ing)}{b.contains && b.containsUnit ? <div className="small muted">1 {unitLabel(b.unit, ing)} = {qty(b.contains)} {unitLabel(b.containsUnit)}</div> : null}</td>
                        <td className="num">{qty(b.usableQuantity)} {unitLabel(b.usableUnit, ing)}</td>
                        <td className="num"><b>{unitMoney(cost)}</b></td>
                        <td className="num">{cost ? unitMoney(cost.mul(stdFactor)) : '—'}</td>
                        <td className="num"><Change pct={changePct(prev, cost)} /></td>
                        <td className="nowrap">{b.expiryDate ? <span className={expired ? 'badge red' : ''}>{fmtDate(b.expiryDate)}{expired ? ' · expired' : ''}</span> : <span className="muted">—</span>}</td>
                        <td className="nowrap">
                          <button className="btn ghost sm" onClick={() => setPurchase(b)} title="Correct this record"><Icon name="edit" size={15} /></button>
                          <button className="btn ghost sm danger" onClick={() => removeBatch(b)} title="Delete record"><Icon name="trash" size={15} /></button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="small muted" style={{ marginTop: 10 }}>
            Costing method: <b>{data.settings.costingMethod === 'wac' ? `Weighted average purchase cost${data.settings.wacWindow ? ` (last ${data.settings.wacWindow} purchases)` : ' (all purchases)'}` : 'Latest purchase price'}</b> = total ₹ paid ÷ total usable quantity. Change in Settings.
          </p>
        </div>

        <div className="grid grid-2">
          <div className="card">
            <h3 style={{ marginBottom: 8 }}>Used in recipes</h3>
            {usedIn.length === 0 ? <p className="muted small">Not used in any recipe yet.</p> : (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {usedIn.map((r) => <li key={r.id}><a href={'#/recipes/' + r.id}>{r.productName}</a>{r.variant && <span className="muted"> – {r.variant}</span>}</li>)}
              </ul>
            )}
          </div>
          <div className="card">
            <div className="card-head">
              <h3>Nutrition</h3>
              {hasNutrition(ing.nutrition) && <span className="small muted">{nutritionBasisLabel(ing)}</span>}
              <div className="actions"><button className="btn sm" onClick={() => setEditing(true)}>{hasNutrition(ing.nutrition) ? 'Edit' : '+ Add'}</button></div>
            </div>
            {hasNutrition(ing.nutrition) ? (
              <div className="nutri-tiles">
                {NUTRIENTS.map((n) => (
                  <div key={n.key} className={n.key === 'protein' || n.key === 'fiber' ? 'key' : ''}>
                    <span>{n.label}</span>
                    <b>{ing.nutrition![n.key] ? `${ing.nutrition![n.key]} ${n.unit}` : '—'}</b>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted small" style={{ margin: 0 }}>Add protein, fiber etc. from the pack label so recipes can show nutrition per bowl.</p>
            )}
          </div>
          {ing.notes && <div className="card"><h3 style={{ marginBottom: 8 }}>Notes</h3><p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{ing.notes}</p></div>}
        </div>
      </div>

      {editing && <IngredientModal data={data} ingredient={ing} onClose={() => setEditing(false)} />}
      {purchase && (
        <PurchaseModal
          ingredient={ing}
          batch={purchase === 'new' ? undefined : purchase}
          previousCost={uc.latestCost}
          onClose={() => setPurchase(null)}
        />
      )}
    </>
  );
}
