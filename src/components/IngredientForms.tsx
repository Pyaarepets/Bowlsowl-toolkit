import { useMemo, useState } from 'react';
import { Errors, Field, Modal, NumInput, Change } from './ui';
import { ALL_UNITS, BASE_UNIT, DIMENSION_LABEL, STANDARD_UNIT, UNITS, customUnitKey, unitDef, isCustom, packableUnits, stockLabel, unitLabel, unitsFor } from '../lib/units';
import { batchUnitCost, changePct, directUnit, measureMismatch, fillUsable, usableBaseQty, validateBatch } from '../lib/costing';
import { Decimal, parseDec, qty, unitMoney } from '../lib/decimal';
import { today } from '../lib/csv';
import { ValidationError, addPurchase, saveIngredient, updatePurchase } from '../db/repo';
import { NUTRIENTS, hasNutrition } from '../lib/nutrition';
import { PaymentPicker } from './PaymentPicker';
import { recordPurchasePayment, syncLinkedPurchase, type PayChoice } from '../lib/purchasePay';
import { db } from '../db/db';
import type { BuiltinUnit, Dimension, Ingredient, Nutrition, PackSize, PurchaseBatch, Unit } from '../types';
import type { AppData } from '../lib/useData';

export const DEFAULT_CATEGORIES = ['Grains', 'Dairy', 'Fruits', 'Nuts', 'Seeds', 'Spreads', 'Sweeteners', 'Toppings', 'Packaging', 'Consumables', 'Other'];

type BatchDraft = Omit<PurchaseBatch, 'id' | 'ingredientId' | 'createdAt'>;

export function emptyBatch(dimension: Dimension): BatchDraft {
  const u = BASE_UNIT[dimension] === 'g' ? 'kg' : BASE_UNIT[dimension] === 'ml' ? 'l' : BASE_UNIT[dimension];
  return { purchaseDate: today(), price: '', quantity: '', unit: u as Unit, usableQuantity: '', usableUnit: u as Unit, contains: '', containsUnit: BASE_UNIT[dimension], supplier: '', expiryDate: '', notes: '' };
}

/** Per-base and per-standard-unit labels for a cost per base unit. */
export function costLabels(cost: Decimal | null, dim: Dimension) {
  if (!cost) return { base: '—', std: '—' };
  const std = STANDARD_UNIT[dim];
  return {
    base: `${unitMoney(cost)}/${BASE_UNIT[dim]}`,
    std: std === BASE_UNIT[dim] ? `${unitMoney(cost)}/${UNITS[std].label}` : `${unitMoney(cost.mul(UNITS[std].factor))}/${UNITS[std].label}`,
  };
}

type IngUnits = { dimension: Dimension; density?: string; packs?: PackSize[] };

function PurchaseFields({ value, onChange, ing, onSwitchDimension }: { value: BatchDraft; onChange: (b: BatchDraft) => void; ing: IngUnits; onSwitchDimension?: (d: Dimension) => void }) {
  const own = unitsFor(ing.dimension, ing.density);
  const packs = (ing.packs ?? []).filter((p) => !own.includes(p.unit as BuiltinUnit));
  const others = ALL_UNITS.filter((u) => !own.includes(u) && !packs.some((p) => p.unit === u));
  const base = BASE_UNIT[ing.dimension];
  const direct = directUnit(value.unit, ing);
  const auto = fillUsable({ ...value, usableQuantity: '' }, ing);
  const s = summary(value, ing);

  const set = (patch: Partial<BatchDraft>) => {
    const next = { ...value, ...patch };
    if (patch.unit && patch.unit !== value.unit) {
      // Fill "1 packet contains …" from the ingredient's remembered pack size.
      const p = (ing.packs ?? []).find((x) => x.unit === patch.unit);
      next.contains = p?.contains ?? '';
      next.containsUnit = p?.containsUnit ?? (ing.dimension === 'mass' ? 'g' : base);
      next.usableQuantity = '';
    }
    if (!own.includes(next.usableUnit as BuiltinUnit)) next.usableUnit = base;
    onChange(next);
  };

  return (
    <div className="form-grid">
      <Field label="Purchase date" required>
        <input type="date" value={value.purchaseDate} onChange={(e) => set({ purchaseDate: e.target.value })} />
      </Field>
      <Field label="Total purchase amount" required>
        <div className="input-prefix">
          <b>₹</b>
          <NumInput value={value.price} onChange={(v) => set({ price: v })} placeholder="50" aria-label="Purchase price" />
        </div>
      </Field>
      <Field label="Quantity bought" required>
        <div className="input-group">
          <NumInput value={value.quantity} onChange={(v) => set({ quantity: v })} placeholder="1" aria-label="Purchased quantity" />
          <select value={value.unit} onChange={(e) => set({ unit: e.target.value as Unit })} aria-label="Purchase unit">
            <optgroup label={`Measures ${base}`}>{own.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}</optgroup>
            {packs.length > 0 && <optgroup label="Pack sizes">{packs.map((p) => <option key={p.unit} value={p.unit}>{unitLabel(p.unit, ing)} ({qty(p.contains)} {unitLabel(p.containsUnit)})</option>)}</optgroup>}
            <optgroup label="Other units">{others.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}</optgroup>
          </select>
        </div>
      </Field>
      {!direct && !measureMismatch(value.unit, ing) && (
        <Field
          label={`1 ${unitLabel(value.unit, ing)} contains`}
          required
          help={
            <span>
              Remembered for this ingredient, so next time it fills in by itself.
              {onSwitchDimension && unitDef(value.unit) && (unitDef(value.unit)!.dimension === 'piece' || value.unit === 'packet') && (
                <>
                  {' '}Or{' '}
                  <button type="button" className="btn sm" style={{ marginTop: 4 }} onClick={() => onSwitchDimension(unitDef(value.unit)!.dimension)}>
                    cost per {unitLabel(value.unit)} instead
                  </button>
                </>
              )}
            </span>
          }
        >
          <div className="input-group">
            <NumInput value={value.contains ?? ''} onChange={(v) => set({ contains: v, usableQuantity: '' })} placeholder="e.g. 25" aria-label="Pack contains" />
            <select value={value.containsUnit ?? base} onChange={(e) => set({ containsUnit: e.target.value as BuiltinUnit, usableQuantity: '' })} aria-label="Pack contains unit">
              {own.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
            </select>
          </div>
        </Field>
      )}
      <Field
        group
        label="Usable quantity (optional)"
        help="Leave empty if everything is usable. Fill only if some is wasted, e.g. 1 kg banana → 650 g after peeling."
      >
        <div className="input-group">
          <NumInput
            value={value.usableQuantity}
            onChange={(v) => set({ usableQuantity: v })}
            placeholder={auto.usableQuantity ? `All: ${qty(auto.usableQuantity)} ${unitLabel(auto.usableUnit)}` : 'Same as purchased'}
            aria-label="Usable quantity"
          />
          <select value={value.usableUnit} onChange={(e) => set({ usableUnit: e.target.value as Unit })} aria-label="Usable unit">
            {own.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
          </select>
        </div>
      </Field>
      {s && (
        <div className="field full">
          <div className="calc-strip" aria-label="Purchase calculation">
            <div><span>Cost per {unitLabel(value.unit, ing)}</span><b>{unitMoney(s.perPurchaseUnit)}</b></div>
            <div><span>Cost per {base}</span><b>{unitMoney(s.perBase)}</b></div>
            <div><span>Stock added</span><b>{stockLabel(s.added, ing.dimension)}</b></div>
          </div>
        </div>
      )}
      <Field label="Supplier (this purchase)">
        <input value={value.supplier ?? ''} onChange={(e) => set({ supplier: e.target.value })} placeholder="Optional" />
      </Field>
      <Field label="Expiry date">
        <input type="date" value={value.expiryDate ?? ''} onChange={(e) => set({ expiryDate: e.target.value })} />
      </Field>
      <Field label="Purchase notes" full>
        <input value={value.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} placeholder="Optional" />
      </Field>
    </div>
  );
}

/** Live numbers for the purchase form: ₹ per purchase unit, ₹ per base unit, stock added. */
function summary(b: BatchDraft, ing: IngUnits) {
  const price = parseDec(b.price);
  const q = parseDec(b.quantity);
  if (!price || !q || q.lte(0) || validateBatch(b, ing).length) return null;
  const full = fillUsable(b, ing);
  const added = usableBaseQty({ ...full, id: '', ingredientId: '', createdAt: 0 } as PurchaseBatch, ing);
  if (added.lte(0)) return null;
  return { perPurchaseUnit: price.div(q), perBase: price.div(added), added };
}

function liveCost(b: BatchDraft, ing: IngUnits): { cost: Decimal | null; errors: string[] } {
  const ready = b.price !== '' && b.quantity !== '';
  if (!ready) return { cost: null, errors: [] };
  const errors = validateBatch(b, ing);
  if (errors.length) return { cost: null, errors };
  const full = fillUsable(b, ing);
  return { cost: batchUnitCost({ ...full, id: '', ingredientId: '', createdAt: 0 }, ing), errors: [] };
}

/** "1 packet = 25 piece", "1 scoop = 30 g" – pack sizes and custom units of one ingredient. */
type PackRow = { unit: Unit | ''; label: string; contains: string; containsUnit: BuiltinUnit; custom: boolean };

function PackEditor({ rows, onChange, dimension, density }: { rows: PackRow[]; onChange: (r: PackRow[]) => void; dimension: Dimension; density?: string }) {
  const own = unitsFor(dimension, density);
  const choices = packableUnits({ dimension, density });
  const upd = (i: number, p: Partial<PackRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="field full">
      <span className="label-text"><b>Pack sizes &amp; custom units</b> <span className="small muted">(optional)</span></span>
      {rows.map((r, i) => (
        <div key={i} className="pack-row">
          <span className="muted">1</span>
          {r.custom ? (
            <input value={r.label} onChange={(e) => upd(i, { label: e.target.value })} placeholder="unit name, e.g. scoop" aria-label="Custom unit name" disabled={!!r.unit} />
          ) : (
            <select value={r.unit} onChange={(e) => (e.target.value === '__custom' ? upd(i, { custom: true, unit: '', label: '' }) : upd(i, { unit: e.target.value as Unit }))} aria-label="Pack unit">
              {choices.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
              <option value="__custom">Custom unit…</option>
            </select>
          )}
          <span className="muted">=</span>
          <NumInput value={r.contains} onChange={(v) => upd(i, { contains: v })} placeholder="25" aria-label="Contains" />
          <select value={r.containsUnit} onChange={(e) => upd(i, { containsUnit: e.target.value as BuiltinUnit })} aria-label="Contains unit">
            {own.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
          </select>
          <button type="button" className="btn ghost icon danger" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove pack size">×</button>
        </div>
      ))}
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="btn sm" onClick={() => onChange([...rows, { unit: choices.includes('packet') ? 'packet' : choices[0], label: '', contains: '', containsUnit: BASE_UNIT[dimension], custom: false }])}>+ Pack size</button>
        <button type="button" className="btn sm" onClick={() => onChange([...rows, { unit: '', label: '', contains: '', containsUnit: BASE_UNIT[dimension], custom: true }])}>+ Custom unit</button>
      </div>
      <small className="help">E.g. 1 packet = 25 piece (bread), 1 packet = 1 kg (oats), 1 scoop = 30 g. Buy in one unit, use another in recipes – the app converts.</small>
    </div>
  );
}

const toRows = (packs?: PackSize[]): PackRow[] => (packs ?? []).map((p) => ({ unit: p.unit, label: p.label ?? unitLabel(p.unit), contains: p.contains, containsUnit: p.containsUnit, custom: isCustom(p.unit) }));
const fromRows = (rows: PackRow[]): PackSize[] =>
  rows
    .filter((r) => r.contains.trim() !== '' || (r.custom ? r.label.trim() : r.unit))
    .map((r) => {
      const unit = r.unit || customUnitKey(r.label);
      return { unit, ...(r.custom ? { label: r.label.trim() } : {}), contains: r.contains.trim(), containsUnit: r.containsUnit };
    });

/* ---------------- Add / edit ingredient ---------------- */

export function IngredientModal({ data, ingredient, onClose, onSaved }: { data: AppData; ingredient?: Ingredient; onClose: () => void; onSaved?: (id: string) => void }) {
  const [form, setForm] = useState({
    name: ingredient?.name ?? '',
    category: ingredient?.category ?? '',
    supplier: ingredient?.supplier ?? '',
    dimension: ingredient?.dimension ?? ('mass' as Dimension),
    density: ingredient?.density ?? '',
    notes: ingredient?.notes ?? '',
    minStock: ingredient?.minStock ?? '',
  });
  const [packRows, setPackRows] = useState<PackRow[]>(() => toRows(ingredient?.packs));
  const packs = fromRows(packRows);
  const defaultPer = (d: Dimension) => (d === 'mass' || d === 'volume' ? '100' : '1');
  const [nutrition, setNutrition] = useState<Nutrition>(() => ingredient?.nutrition ?? { per: defaultPer(form.dimension) });
  const [showNutrition, setShowNutrition] = useState(hasNutrition(ingredient?.nutrition));
  const [withPurchase, setWithPurchase] = useState(!ingredient);
  const [batch, setBatch] = useState<BatchDraft>(emptyBatch(form.dimension));
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const cats = useMemo(() => Array.from(new Set([...DEFAULT_CATEGORIES, ...data.ingredients.map((i) => i.category)])).sort(), [data.ingredients]);
  const preview = withPurchase ? liveCost(batch, { ...form, packs }) : null;

  const setDim = (d: Dimension) => {
    setForm({ ...form, dimension: d });
    if (!hasNutrition(nutrition)) setNutrition((n) => ({ ...n, per: defaultPer(d) }));
    // keep date/price/quantity/unit already typed; reset only the usable part
    setBatch((b) => ({ ...b, usableQuantity: '', usableUnit: unitsFor(d).includes(b.unit as BuiltinUnit) ? b.unit : BASE_UNIT[d], containsUnit: BASE_UNIT[d] }));
    setPackRows((rows) => rows.map((r) => ({ ...r, containsUnit: BASE_UNIT[d] })));
  };

  const [pay, setPay] = useState<PayChoice>(null);
  const save = async () => {
    setSaving(true);
    try {
      const id = await saveIngredient(
        { ...form, id: ingredient?.id, supplier: form.supplier || undefined, notes: form.notes || undefined, minStock: form.minStock.trim() || undefined, nutrition, packs: packs.length ? packs : undefined },
        withPurchase ? { ...batch, supplier: batch.supplier || form.supplier || undefined } : undefined,
      );
      if (withPurchase && pay) {
        const p = await db.purchases.where('ingredientId').equals(id).first();
        if (p) await recordPurchasePayment(p, { name: form.name.trim(), category: form.category.trim() }, pay).catch((e) => alert(`Saved – but the payment couldn't be recorded in Finance (${(e as Error).message}). It is listed under Finance → Expenses.`));
      }
      onSaved?.(id);
      onClose();
    } catch (e) {
      setErrors(e instanceof ValidationError ? e.errors : [(e as Error).message]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={ingredient ? 'Edit ingredient' : 'Add ingredient'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={saving}>Save ingredient</button>
        </>
      }
    >
      <Errors errors={errors} />
      <div className="form-grid">
        <Field label="Ingredient name" required>
          <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Rolled Oats" />
        </Field>
        <Field label="Category" required>
          <input list="cat-list" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Grains" />
          <datalist id="cat-list">{cats.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="Default supplier">
          <input value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} placeholder="Optional" />
        </Field>
        <Field label="Base unit (recipes & stock)" required help={`Cost and stock are kept per ${BASE_UNIT[form.dimension]}`}>
          <select value={form.dimension} onChange={(e) => setDim(e.target.value as Dimension)}>
            {(Object.keys(DIMENSION_LABEL) as Dimension[]).map((d) => (
              <option key={d} value={d}>{DIMENSION_LABEL[d]}</option>
            ))}
          </select>
        </Field>
        {(form.dimension === 'mass' || form.dimension === 'volume') && (
          <Field label="Density (g per ml)" help="Optional. Only needed to use ml for a weighed item (or g for a liquid). Milk ≈ 1.03, honey ≈ 1.42.">
            <NumInput value={form.density} onChange={(v) => setForm({ ...form, density: v })} placeholder="not set" />
          </Field>
        )}
        <Field label="Minimum stock alert" help={`Warn when stock falls to this level (in ${BASE_UNIT[form.dimension]})`}>
          <div className="input-group">
            <NumInput value={form.minStock} onChange={(v) => setForm({ ...form, minStock: v })} placeholder="Optional" aria-label="Minimum stock" />
            <span className="input-suffix">{BASE_UNIT[form.dimension]}</span>
          </div>
        </Field>
        <PackEditor rows={packRows} onChange={setPackRows} dimension={form.dimension} density={form.density} />
        <div className="field full">
          <button type="button" className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowNutrition((v) => !v)}>
            {showNutrition ? '− Hide nutrition' : '+ Add nutrition (protein, fiber…) from pack label'}
          </button>
        </div>
        {showNutrition && (
          <div className="field full nutri-box">
            <div className="row" style={{ gap: 6 }}>
              <span className="small"><b>Nutrition</b> – values per</span>
              <div style={{ width: 90 }}>
                <NumInput value={nutrition.per} onChange={(v) => setNutrition({ ...nutrition, per: v })} aria-label="Nutrition per quantity" />
              </div>
              <span className="small"><b>{BASE_UNIT[form.dimension]}</b> (copy from the label, e.g. per 100 g)</span>
            </div>
            <div className="nutri-grid">
              {NUTRIENTS.map((n) => (
                <label key={n.key} className="field">
                  <span>{n.label} ({n.unit})</span>
                  <NumInput value={nutrition[n.key] ?? ''} onChange={(v) => setNutrition({ ...nutrition, [n.key]: v })} placeholder="—" aria-label={`${n.label} per`} />
                </label>
              ))}
            </div>
            <small className="help">Fill only what you know. Recipes will calculate nutrition per bowl from the grams/ml you use.</small>
          </div>
        )}
        <Field label="Notes" full>
          <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Optional" />
        </Field>
      </div>

      {!ingredient && (
        <>
          <div className="section-title row">
            <label className="row" style={{ gap: 6, textTransform: 'none', letterSpacing: 0, fontSize: '0.9rem', color: 'var(--ink)' }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={withPurchase} onChange={(e) => setWithPurchase(e.target.checked)} />
              Record the first purchase now
            </label>
          </div>
          {withPurchase && <PurchaseFields value={batch} onChange={setBatch} ing={{ ...form, packs }} onSwitchDimension={setDim} />}
          {withPurchase && <PaymentPicker onChange={setPay} />}
          {preview && <CostPreview cost={preview.cost} errors={preview.errors} dim={form.dimension} />}
        </>
      )}
      {ingredient && <p className="small muted">Prices are recorded as purchases. Use “Add purchase” on the ingredient page to record a new price.</p>}
    </Modal>
  );
}

function CostPreview({ cost, errors, dim, previous }: { cost: Decimal | null; errors: string[]; dim: Dimension; previous?: Decimal | null }) {
  if (errors.length) return <div className="alert warn" style={{ marginTop: 12 }}>{errors.join(' · ')}</div>;
  if (!cost) return null;
  const l = costLabels(cost, dim);
  if (previous !== undefined) {
    const p = costLabels(previous, dim);
    return (
      <div className="compare">
        <div className="side"><span className="small muted">Previous purchase</span><b>{p.base}</b><span className="small muted">{p.std}</span></div>
        <div><Change pct={changePct(previous, cost)} /></div>
        <div className="side"><span className="small muted">This purchase</span><b>{l.base}</b><span className="small muted">{l.std}</span></div>
      </div>
    );
  }
  return (
    <div className="alert info" style={{ marginTop: 12 }}>
      Cost: <b>{l.base}</b> · <b>{l.std}</b>
    </div>
  );
}

/* ---------------- Add / edit purchase ---------------- */

export function PurchaseModal({ ingredient, batch, previousCost, onClose }: { ingredient: Ingredient; batch?: PurchaseBatch; previousCost: Decimal | null; onClose: () => void }) {
  const [draft, setDraft] = useState<BatchDraft>(() => {
    if (batch) {
      const { id: _i, ingredientId: _g, createdAt: _c, ...rest } = batch;
      const p = ingredient.packs?.find((x) => x.unit === rest.unit);
      return { supplier: '', expiryDate: '', notes: '', ...rest, contains: rest.contains ?? p?.contains ?? '', containsUnit: rest.containsUnit ?? p?.containsUnit ?? BASE_UNIT[ingredient.dimension] };
    }
    return { ...emptyBatch(ingredient.dimension), supplier: ingredient.supplier ?? '' };
  });
  const [errors, setErrors] = useState<string[]>([]);
  const preview = liveCost(draft, ingredient);

  const [pay, setPay] = useState<PayChoice>(null);
  const save = async () => {
    try {
      const clean = { ...draft, supplier: draft.supplier || undefined, expiryDate: draft.expiryDate || undefined, notes: draft.notes || undefined, contains: draft.contains || undefined };
      const id = batch ? (await updatePurchase({ ...batch, ...clean }), batch.id) : await addPurchase({ ...clean, ingredientId: ingredient.id });
      const saved = await db.purchases.get(id);
      if (saved) {
        const changed = JSON.stringify(pay) !== JSON.stringify(batch?.payment ? (batch.payment.status === 'skipped' ? { status: 'skipped' } : { status: batch.payment.status, accountId: batch.payment.accountId }) : null);
        const job = pay && (!batch || changed) ? recordPurchasePayment(saved, ingredient, pay) : syncLinkedPurchase(saved, ingredient);
        await job.catch((e) => alert(`Saved – but the payment couldn't be recorded in Finance (${(e as Error).message}). It is listed under Finance → Expenses.`));
      }
      onClose();
    } catch (e) {
      setErrors(e instanceof ValidationError ? e.errors : [(e as Error).message]);
    }
  };

  return (
    <Modal
      title={batch ? `Correct purchase – ${ingredient.name}` : `New purchase – ${ingredient.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save}>{batch ? 'Save correction' : 'Add purchase'}</button>
        </>
      }
    >
      {batch && <div className="alert warn">You are correcting an existing purchase record. If you bought this ingredient again at a new price, add a <b>new purchase</b> instead so price history is kept.</div>}
      <Errors errors={errors} />
      <PurchaseFields value={draft} onChange={setDraft} ing={ingredient} />
      <CostPreview cost={preview.cost} errors={preview.errors} dim={ingredient.dimension} previous={!batch && previousCost ? previousCost : undefined} />
      <PaymentPicker current={batch?.payment} editing={!!batch} onChange={setPay} />
    </Modal>
  );
}
