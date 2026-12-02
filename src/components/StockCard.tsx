import { useState } from 'react';
import type { AppData } from '../lib/useData';
import type { Ingredient } from '../types';
import { Decimal, money } from '../lib/decimal';
import { fmtDate, today } from '../lib/csv';
import { stockLabel } from '../lib/units';
import { KIND_LABEL, purchaseQty, stockStatus } from '../lib/inventory';
import { flowFor } from '../lib/useStock';
import { StockMoveModal, askVoid, type MoveMode } from './StockForms';
import { StatusBadge } from '../pages/Inventory';

const monthBounds = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` };
};
const shift = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/** Ingredient page: stock now, the month's movement summary and the full stock history (audit trail). */
export function StockCard({ data, ing }: { data: AppData; ing: Ingredient }) {
  const start = data.settings.inventoryStart;
  const [month, setMonth] = useState(today().slice(0, 7));
  const [modal, setModal] = useState<MoveMode | null>(null);
  if (!start) return <div className="card"><h3 style={{ marginBottom: 6 }}>Stock</h3><p className="small muted" style={{ margin: 0 }}>Stock tracking hasn't started. <a href="#/inventory">Start it on the Stock page.</a></p></div>;

  const now = flowFor(data, ing)!;
  const { from, to } = monthBounds(month);
  const f = flowFor(data, ing, from, to)!;
  const cost = data.ctx.unitCosts.get(ing.id)?.cost;
  const d = ing.dimension;
  const L = (x: Decimal) => stockLabel(x, d);

  const history = [
    ...data.purchases.filter((b) => b.ingredientId === ing.id && b.purchaseDate >= start).map((b) => ({ key: b.id, date: b.purchaseDate, at: b.createdAt, label: 'Purchase', note: b.supplier, qty: purchaseQty(b, ing), voided: false, moveId: null as string | null, voidReason: undefined as string | undefined })),
    ...data.stock.filter((m) => m.ingredientId === ing.id).map((m) => ({ key: m.id, date: m.date, at: m.createdAt, label: KIND_LABEL[m.kind], note: m.reason, qty: new Decimal(m.qty), voided: !!m.voidedAt, moveId: m.id, voidReason: m.voidReason })),
  ].sort((a, b) => (a.date === b.date ? b.at - a.at : a.date < b.date ? 1 : -1));

  return (
    <div className="card">
      <div className="card-head">
        <h2>Stock</h2>
        <StatusBadge row={{ status: stockStatus(now.closing, ing.minStock) }} />
        <div className="actions">
          <button className="btn sm" onClick={() => setModal('wastage')}>Wastage</button>
          <button className="btn sm" onClick={() => setModal('adjust')}>Adjust / count</button>
        </div>
      </div>
      <div className="calc-strip" style={{ marginBottom: 12 }}>
        <div><span>Available</span><b style={now.closing.isNeg() ? { color: 'var(--red)' } : undefined}>{L(now.closing)}</b></div>
        <div><span>Minimum</span><b>{ing.minStock ? L(new Decimal(ing.minStock)) : '—'}</b></div>
        <div><span>Value</span><b>{cost && now.closing.gt(0) ? money(cost.mul(now.closing)) : '—'}</b></div>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <button className="btn ghost sm" onClick={() => setMonth(shift(month, -1))} aria-label="Previous month">‹</button>
        <b>{new Date(month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</b>
        <button className="btn ghost sm" onClick={() => setMonth(shift(month, 1))} disabled={month >= today().slice(0, 7)} aria-label="Next month">›</button>
      </div>
      <table className="flow">
        <tbody>
          <tr><td>Opening stock</td><td className="num">{L(f.opening)}</td></tr>
          <tr><td>+ Purchased</td><td className="num">{L(f.purchased)}</td></tr>
          <tr><td>− Consumed (sales &amp; production)</td><td className="num">{L(f.consumed)}</td></tr>
          <tr><td>− Wastage</td><td className="num">{L(f.wastage)}</td></tr>
          <tr><td>± Adjustments</td><td className="num">{f.adjusted.gte(0) ? '+' : '−'}{L(f.adjusted.abs())}</td></tr>
          <tr><td><b>Closing stock</b></td><td className="num"><b>{L(f.closing)}</b></td></tr>
        </tbody>
      </table>
      <div className="section-title">History</div>
      {history.length === 0 ? <p className="small muted">No stock movements yet.</p> : (
        <div className="table-wrap">
          <table>
            <tbody>
              {history.slice(0, 60).map((h) => (
                <tr key={h.key} className={'move-row' + (h.voided ? ' voided' : '')}>
                  <td className="nowrap">{fmtDate(h.date)}</td>
                  <td>{h.label}{h.note && <div className="small muted">{h.note}</div>}{h.voided && <div className="small muted">Cancelled: {h.voidReason}</div>}</td>
                  <td className="num nowrap">{h.qty ? `${h.qty.gte(0) ? '+' : '−'}${L(h.qty.abs())}` : '—'}</td>
                  <td>{h.moveId && !h.voided && <button className="btn ghost sm" onClick={() => askVoid(h.moveId!)} title="Cancel this entry">Undo</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && <StockMoveModal data={data} mode={modal} ingredientId={ing.id} onClose={() => setModal(null)} />}
    </div>
  );
}
