import { useMemo, useState } from 'react';
import { Errors, Field, Modal, NumInput, Change } from './ui';
import { ALL_UNITS, BASE_UNIT, DIMENSION_LABEL, STANDARD_UNIT, UNITS, unitsFor } from '../lib/units';
import { batchUnitCost, changePct, fillUsable, needsContents, validateBatch } from '../lib/costing';
import { Decimal, unitMoney } from '../lib/decimal';
import { today } from '../lib/csv';
import { ValidationError, addPurchase, saveIngredient, updatePurchase } from '../db/repo';
import { NUTRIENTS, hasNutrition } from '../lib/nutrition';
import { PaymentPicker } from './PaymentPicker';
import { recordPurchasePayment, syncLinkedPurchase, type PayChoice } from '../lib/purchasePay';
import { db } from '../db/db';
import type { Dimension, Ingredient, Nutrition, PurchaseBatch, Unit } from '../types';
import type { AppData } from '../lib/useData';

export const DEFAULT_CATEGORIES = ['Grains', 'Dairy', 'Fruits', 'Nuts', 'Seeds', 'Spreads', 'Sweeteners', 'Toppings', 'Packaging', 'Consumables', 'Other'];

type BatchDraft = Omit<PurchaseBatch, 'id' | 'ingredientId' | 'createdAt'>;

export function emptyBatch(dimension: Dimension): BatchDraft {
  const u = BASE_UNIT[dimension] === 'g' ? 'kg' : BASE_UNIT[dimension] === 'ml' ? 'l' : BASE_UNIT[dimension];
  return { purchaseDate: today(), price: '', quantity: '', unit: u as Unit, usableQuantity: '', usableUnit: u as Unit, supplier: '', expiryDate: '', notes: '' };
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

function PurchaseFields({ value, onChange, dimension, density, onSwitchDimension }: {
  value: BatchDraft; onChange: (b: BatchDraft) => void; dimension: Dimension; density?: string; onSwitchDimension?: (d: Dimension) => void;
}) {
  const usableUnits = unitsFor(dimension, density);
  const contentsNeeded = needsContents(value.unit, { dimension, density });
  const base = BASE_UNIT[dimension];
  const countDim: Dimension = value.unit === 'packet' ? 'packet' : 'piece';

  const set = (patch: Partial<BatchDraft>) => {
    const next = { ...value, ...patch };
    // While "usable" is empty, keep its unit in step with the purchase unit.
    if (next.usableQuantity === '' && usableUnits.includes(next.unit)) next.usableUnit = next.unit;
    if (!usableUnits.includes(next.usableUnit)) next.usableUnit = BASE_UNIT[dimension];
    onChange(next);
  };

  return (
    <div className="form-grid">
      <Field label="Purchase date" required>
        <input type="date" value={value.purchaseDate} onChange={(e) => set({ purchaseDate: e.target.value })} />
      </Field>
      <Field label="Purchase price (total)" required>
        <div className="input-prefix">
          <b>₹</b>
          <NumInput value={value.price} onChange={(v) => set({ price: v })} placeholder="200" aria-label="Purchase price" />
        </div>
      </Field>
      <Field label="Purchased quantity" required>
        <div className="input-group">
          <NumInput value={value.quantity} onChange={(v) => set({ quantity: v })} placeholder="1" aria-label="Purchased quantity" />
          <select value={value.unit} onChange={(e) => set({ unit: e.target.value as Unit })} aria-label="Purchase unit">
            {ALL_UNITS.map((u) => (
              <option key={u} value={u}>
                {UNITS[u].label}
              </option>
            ))}
          </select>
        </div>
      </Field>
      <Field
        group
        label={contentsNeeded ? `Total ${base} you get` : 'Usable quantity (optional)'}
        required={contentsNeeded}
        help={
          contentsNeeded ? (
            <span>
              You bought {UNITS[value.unit].label}s, but this ingredient is costed per {base}, so the app needs to know how many {base} that gives.
              {onSwitchDimension && (
                <>
                  {' '}Or{' '}
                  <button type="button" className="btn sm" style={{ marginTop: 4 }} onClick={() => onSwitchDimension(countDim)}>
                    cost per {UNITS[value.unit].label} instead
                  </button>
                </>
              )}
            </span>
          ) : (
            'Leave empty if everything is usable. Fill only if some is wasted, e.g. 1 kg banana → 650 g after peeling.'
          )
        }
      >
        <div className="input-group">
          <NumInput
            value={value.usableQuantity}
            onChange={(v) => set({ usableQuantity: v })}
            placeholder={contentsNeeded ? `e.g. 120` : value.quantity ? `Same as purchased (${value.quantity} ${UNITS[value.unit].label})` : 'Same as purchased'}
            aria-label="Usable quantity"
          />
          <select value={value.usableUnit} onChange={(e) => set({ usableUnit: e.target.value as Unit })} aria-label="Usable unit">
            {usableUnits.map((u) => (
              <option key={u} value={u}>
                {UNITS[u].label}
              </option>
            ))}
          </select>
        </div>
      </Field>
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

function liveCost(b: BatchDraft, dim: Dimension, density?: string): { cost: Decimal | null; errors: string[] } {
  const ready = b.price !== '' && b.quantity !== '';
  if (!ready) return { cost: null, errors: [] };
  const errors = validateBatch(b, { dimension: dim, density });
  if (errors.length) return { cost: null, errors };
  const full = fillUsable(b, { dimension: dim, density });
  return { cost: batchUnitCost({ ...full, id: '', ingredientId: '', createdAt: 0 }, { dimension: dim, density }), errors: [] };
}

/* ---------------- Add / edit ingredient ---------------- */

export function IngredientModal({ data, ingredient, onClose, onSaved }: { data: AppData; ingredient?: Ingredient; onClose: () => void; onSaved?: (id: string) => void }) {
  const [form, setForm] = useState({
    name: ingredient?.name ?? '',
    category: ingredient?.category ?? '',
    supplier: ingredient?.supplier ?? '',
    dimension: ingredient?.dimension ?? ('mass' as Dimension),
    density: ingredient?.density ?? '',
    notes: ingredient?.notes ?? '',
  });
  const defaultPer = (d: Dimension) => (d === 'mass' || d === 'volume' ? '100' : '1');
  const [nutrition, setNutrition] = useState<Nutrition>(() => ingredient?.nutrition ?? { per: defaultPer(form.dimension) });
  const [showNutrition, setShowNutrition] = useState(hasNutrition(ingredient?.nutrition));
  const [withPurchase, setWithPurchase] = useState(!ingredient);
  const [batch, setBatch] = useState<BatchDraft>(emptyBatch(form.dimension));
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const cats = useMemo(() => Array.from(new Set([...DEFAULT_CATEGORIES, ...data.ingredients.map((i) => i.category)])).sort(), [data.ingredients]);
  const preview = withPurchase ? liveCost(batch, form.dimension, form.density) : null;

  const setDim = (d: Dimension) => {
    setForm({ ...form, dimension: d });
    if (!hasNutrition(nutrition)) setNutrition((n) => ({ ...n, per: defaultPer(d) }));
    // keep date/price/quantity/unit already typed; reset only the usable part
    setBatch((b) => ({ ...b, usableQuantity: '', usableUnit: unitsFor(d).includes(b.unit) ? b.unit : BASE_UNIT[d] }));
  };

  const [pay, setPay] = useState<PayChoice>(null);
  const save = async () => {
    setSaving(true);
    try {
      const id = await saveIngredient(
        { ...form, id: ingredient?.id, supplier: form.supplier || undefined, notes: form.notes || undefined, nutrition },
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
        <Field label="Measured & costed in" required help={`Cost will be calculated per ${BASE_UNIT[form.dimension]}`}>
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
          {withPurchase && <PurchaseFields value={batch} onChange={setBatch} dimension={form.dimension} density={form.density} onSwitchDimension={setDim} />}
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
      return { supplier: '', expiryDate: '', notes: '', ...rest };
    }
    return { ...emptyBatch(ingredient.dimension), supplier: ingredient.supplier ?? '' };
  });
  const [errors, setErrors] = useState<string[]>([]);
  const preview = liveCost(draft, ingredient.dimension, ingredient.density);

  const [pay, setPay] = useState<PayChoice>(null);
  const save = async () => {
    try {
      const clean = { ...draft, supplier: draft.supplier || undefined, expiryDate: draft.expiryDate || undefined, notes: draft.notes || undefined };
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
      <PurchaseFields value={draft} onChange={setDraft} dimension={ingredient.dimension} density={ingredient.density} />
      <CostPreview cost={preview.cost} errors={preview.errors} dim={ingredient.dimension} previous={!batch && previousCost ? previousCost : undefined} />
      <PaymentPicker current={batch?.payment} editing={!!batch} onChange={setPay} />
    </Modal>
  );
}
