import { useMemo, useState } from 'react';
import { Errors, Field, Modal, NumInput } from './ui';
import { Decimal, parseDec } from '../lib/decimal';
import { today } from '../lib/csv';
import { BASE_UNIT, stockLabel, toBaseIng, unitLabel, unitsForIng } from '../lib/units';
import { recipeNeeds } from '../lib/inventory';
import { flowFor } from '../lib/useStock';
import { NegativeStockError, recordCount, recordMove, recordProduction, startInventory, voidMove } from '../db/inventory';
import { ValidationError } from '../db/repo';
import type { AppData } from '../lib/useData';
import type { Ingredient, Unit } from '../types';

const errs = (e: unknown) => (e instanceof ValidationError ? e.errors : [(e as Error).message]);

/** Runs a save; if it would take stock below zero, asks once and retries with the override. */
async function withNegativeCheck(run: (allowNegative: boolean) => Promise<unknown>) {
  try {
    await run(false);
    return true;
  } catch (e) {
    if (!(e instanceof NegativeStockError)) throw e;
    if (!confirm(`Not enough stock:\n\n${e.errors.join('\n')}\n\nStock will go below zero. Record anyway? (Usually it means a purchase hasn't been entered yet.)`)) return false;
    await run(true);
    return true;
  }
}

function QtyUnit({ ing, value, unit, onChange, label = 'Quantity' }: { ing?: Ingredient; value: string; unit: Unit; onChange: (v: string, u: Unit) => void; label?: string }) {
  const units = ing ? unitsForIng(ing) : [];
  return (
    <div className="input-group">
      <NumInput value={value} onChange={(v) => onChange(v, unit)} placeholder="0" aria-label={label} />
      <select value={units.includes(unit) ? unit : units[0]} onChange={(e) => onChange(value, e.target.value as Unit)} aria-label={`${label} unit`} disabled={!ing}>
        {units.map((u) => <option key={u} value={u}>{unitLabel(u, ing)}</option>)}
      </select>
    </div>
  );
}

const baseOf = (ing: Ingredient | undefined, v: string, u: Unit): Decimal | null => {
  const q = parseDec(v);
  if (!ing || !q) return null;
  try { return toBaseIng(q, u, ing); } catch { return null; }
};

/* ---------------- start tracking ---------------- */

export function StartInventoryModal({ data, onClose }: { data: AppData; onClose: () => void }) {
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState<Record<string, { v: string; u: Unit }>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const save = async () => {
    try {
      const openings = data.ingredients.map((i) => {
        const r = rows[i.id];
        if (!r || r.v.trim() === '') return { ingredientId: i.id, qty: '' };
        const b = baseOf(i, r.v, r.u);
        if (!b) throw new ValidationError([`${i.name}: invalid quantity`]);
        return { ingredientId: i.id, qty: b.toString() };
      });
      await startInventory(date, openings);
      onClose();
    } catch (e) { setErrors(errs(e)); }
  };
  return (
    <Modal title="Start stock tracking" onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Start tracking</button></>}>
      <Errors errors={errors} />
      <p className="small" style={{ marginTop: 0 }}>Count what is on your shelf now and enter it below (leave empty for 0). From the start date, <b>purchases add stock</b> and <b>counter sales deduct</b> the recipe quantities automatically.</p>
      <Field label="Start date" help="Purchases dated on or after this day add stock. Enter today's deliveries as purchases only if they are NOT in your count.">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div className="section-title">Opening stock</div>
      {data.ingredients.map((i) => {
        const r = rows[i.id] ?? { v: '', u: BASE_UNIT[i.dimension] as Unit };
        return (
          <div key={i.id} className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap', marginBottom: 6 }}>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.name}</span>
            <div style={{ width: 190, flex: '0 0 auto' }}><QtyUnit ing={i} value={r.v} unit={r.u} label={`${i.name} opening stock`} onChange={(v, u) => setRows({ ...rows, [i.id]: { v, u } })} /></div>
          </div>
        );
      })}
    </Modal>
  );
}

/* ---------------- wastage / adjustment / count ---------------- */

export type MoveMode = 'wastage' | 'adjust' | 'count';
const TITLES: Record<MoveMode, string> = { wastage: 'Record wastage', adjust: 'Adjust stock', count: 'Stock count' };
const WASTE_REASONS = ['Expired', 'Spoiled', 'Spilled / damaged', 'Quality issue'];

export function StockMoveModal({ data, mode: initial, ingredientId, onClose }: { data: AppData; mode: MoveMode; ingredientId?: string; onClose: () => void }) {
  const [mode, setMode] = useState<MoveMode>(initial);
  const [id, setId] = useState(ingredientId ?? '');
  const ing = data.ctx.ingredients.get(id);
  const [v, setV] = useState('');
  const [u, setU] = useState<Unit>(ing ? BASE_UNIT[ing.dimension] : 'g');
  const [dir, setDir] = useState<'add' | 'remove'>('add');
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const onHand = ing ? flowFor(data, ing)?.closing ?? null : null;
  const base = baseOf(ing, v, u);
  const after = onHand && base ? (mode === 'count' ? base : mode === 'adjust' && dir === 'add' ? onHand.add(base) : onHand.sub(base)) : null;

  const save = async () => {
    try {
      if (!ing) throw new ValidationError(['Choose an ingredient']);
      if (!base || (mode !== 'count' && base.lte(0)) || base.isNeg()) throw new ValidationError(['Enter a valid quantity']);
      if (!reason.trim()) throw new ValidationError(['Please enter a reason']);
      if (mode === 'count') await recordCount(ing.id, base, date, reason);
      else {
        const ok = await withNegativeCheck((allowNegative) => recordMove({ ingredientId: ing.id, kind: mode === 'wastage' ? 'wastage' : 'adjustment', qty: mode === 'adjust' && dir === 'add' ? base : base.neg(), date, reason, allowNegative }));
        if (!ok) return;
      }
      onClose();
    } catch (e) { setErrors(errs(e)); }
  };

  return (
    <Modal title={TITLES[mode]} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
      <div className="seg" style={{ marginBottom: 12 }} role="tablist">
        {(['wastage', 'adjust', 'count'] as MoveMode[]).map((m) => <a key={m} role="tab" href="#" className={m === mode ? 'active' : ''} onClick={(e) => { e.preventDefault(); setMode(m); setReason(''); }}>{m === 'wastage' ? 'Wastage' : m === 'adjust' ? 'Adjust' : 'Count'}</a>)}
      </div>
      <Errors errors={errors} />
      <div className="form-grid">
        <Field label="Ingredient" required>
          <select value={id} onChange={(e) => { setId(e.target.value); const n = data.ctx.ingredients.get(e.target.value); if (n) setU(BASE_UNIT[n.dimension]); }} aria-label="Ingredient">
            <option value="">Choose…</option>
            {data.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </Field>
        <Field label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {mode === 'adjust' && (
          <Field label="Change" required>
            <select value={dir} onChange={(e) => setDir(e.target.value as 'add' | 'remove')} aria-label="Direction">
              <option value="add">+ Add to stock</option>
              <option value="remove">− Remove from stock</option>
            </select>
          </Field>
        )}
        <Field label={mode === 'count' ? 'Counted on the shelf' : mode === 'wastage' ? 'Quantity wasted' : 'Quantity'} required>
          <QtyUnit ing={ing} value={v} unit={u} onChange={(nv, nu) => { setV(nv); setU(nu); }} />
        </Field>
        <Field label="Reason" required full>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'wastage' ? 'e.g. Expired' : mode === 'count' ? 'e.g. Weekly count' : 'e.g. Found extra stock'} aria-label="Reason" />
          {mode === 'wastage' && <div className="row" style={{ gap: 6, marginTop: 6 }}>{WASTE_REASONS.map((r) => <button key={r} type="button" className={'chip-opt' + (reason === r ? ' on' : '')} onClick={() => setReason(r)}>{r}</button>)}</div>}
        </Field>
      </div>
      {ing && onHand && (
        <div className="calc-strip" style={{ marginTop: 12 }}>
          <div><span>In stock now</span><b>{stockLabel(onHand, ing.dimension)}</b></div>
          <div><span>{mode === 'count' ? 'Difference' : 'Change'}</span><b>{after ? (after.sub(onHand).gte(0) ? '+' : '−') + stockLabel(after.sub(onHand).abs(), ing.dimension) : '—'}</b></div>
          <div><span>After</span><b style={after?.isNeg() ? { color: 'var(--red)' } : undefined}>{after ? stockLabel(after, ing.dimension) : '—'}</b></div>
        </div>
      )}
    </Modal>
  );
}

/* ---------------- production ---------------- */

export function ProductionModal({ data, onClose }: { data: AppData; onClose: () => void }) {
  const [recipeId, setRecipeId] = useState('');
  const [count, setCount] = useState('1');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const r = data.recipes.find((x) => x.id === recipeId);
  const n = Number(count);
  const need = useMemo(() => (r && n > 0 ? recipeNeeds(r, n, data.ctx.ingredients) : null), [r, n, data.ctx.ingredients]);
  const save = async () => {
    try {
      if (!r) throw new ValidationError(['Choose a recipe']);
      if (!Number.isInteger(n) || n <= 0) throw new ValidationError(['Enter how many were prepared (whole number)']);
      const ok = await withNegativeCheck((allowNegative) => recordProduction({ recipeId: r.id, count: n, date, note, allowNegative }));
      if (ok) onClose();
    } catch (e) { setErrors(errs(e)); }
  };
  return (
    <Modal title="Record production" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Deduct from stock</button></>}>
      <p className="small muted" style={{ marginTop: 0 }}>Paid counter orders are deducted automatically. Use this only for bowls not billed at the counter (staff meals, samples, catering, prepared in advance and not sold).</p>
      <Errors errors={errors} />
      <div className="form-grid">
        <Field label="Recipe" required>
          <select value={recipeId} onChange={(e) => setRecipeId(e.target.value)} aria-label="Recipe">
            <option value="">Choose…</option>
            {data.recipes.map((x) => <option key={x.id} value={x.id}>{x.productName}{x.variant ? ` – ${x.variant}` : ''}</option>)}
          </select>
        </Field>
        <Field label="How many" required><NumInput value={count} onChange={setCount} aria-label="How many" /></Field>
        <Field label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></Field>
      </div>
      {need && (
        <table style={{ marginTop: 12 }}>
          <thead><tr><th>Ingredient</th><th className="num">Uses</th><th className="num">In stock</th></tr></thead>
          <tbody>
            {need.needs.map((x) => {
              const i = data.ctx.ingredients.get(x.ingredientId)!;
              const have = flowFor(data, i)?.closing;
              return <tr key={x.ingredientId}><td>{i.name}</td><td className="num">{stockLabel(x.qty, i.dimension)}</td><td className="num" style={have && have.lt(x.qty) ? { color: 'var(--red)' } : undefined}>{have ? stockLabel(have, i.dimension) : '—'}</td></tr>;
            })}
          </tbody>
        </table>
      )}
      {need?.problems.length ? <div className="alert warn" style={{ marginTop: 8 }}>{need.problems.join(' · ')}</div> : null}
    </Modal>
  );
}

export async function askVoid(id: string) {
  const reason = prompt('Why is this entry wrong? It stays in the history, marked as cancelled.');
  if (reason === null) return;
  try { await voidMove(id, reason || 'Entered by mistake'); } catch (e) { alert(errs(e).join('\n')); }
}
