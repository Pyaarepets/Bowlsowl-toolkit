import { useMemo, useState } from 'react';
import type { AppData } from '../lib/useData';
import { Icon } from '../components/Icon';
import { Errors, Field, NumInput, Warnings } from '../components/ui';
import { CostBreakdown, wastageLabel } from '../components/RecipeCost';
import { NutritionCard } from '../components/NutritionCard';
import { recipeNutrition } from '../lib/nutrition';
import { costRecipe, profit, ROUNDING_LABEL, toPerBowl, type LineResult } from '../lib/costing';
import { money, parseDec, pct, unitMoney } from '../lib/decimal';
import { BASE_UNIT, UNITS, unitsFor } from '../lib/units';
import { go } from '../lib/route';
import { uid } from '../db/db';
import { ValidationError, saveRecipe } from '../db/repo';
import type { CostLine, Ingredient, Recipe, RecipeLine, RoundingMode, Unit } from '../types';

type Draft = Omit<Recipe, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };

const PACKAGING_PRESETS = ['Bowl', 'Lid', 'Spoon', 'Tissue', 'Carry Bag', 'Sticker'];

function blank(data: AppData): Draft {
  return {
    productName: '', category: '', variant: '', servingSize: '', servings: '1', sellingPrice: '', targetMargin: '55',
    rounding: data.settings.defaultRounding, wastageType: 'percent', wastageValue: '0', lines: [], packaging: [], consumables: [], notes: '',
  };
}

function IngredientSelect({ value, onChange, ingredients, placeholder }: { value: string; onChange: (id: string) => void; ingredients: Ingredient[]; placeholder: string }) {
  const groups = useMemo(() => {
    const m = new Map<string, Ingredient[]>();
    for (const i of ingredients) m.set(i.category, [...(m.get(i.category) ?? []), i]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [ingredients]);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={placeholder}>
      <option value="">{placeholder}</option>
      {groups.map(([cat, items]) => (
        <optgroup key={cat} label={cat}>
          {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

function LineCost({ r }: { r?: LineResult }) {
  if (!r) return <span className="cost">—</span>;
  return <span className="cost" title={r.unitCost ? `${unitMoney(r.unitCost)} per ${r.baseUnit}` : ''}>{r.cost ? money(r.cost) : <span className="badge amber">?</span>}</span>;
}

function CostLines({ title, help, lines, results, onChange, data, presets }: {
  title: string; help: string; lines: CostLine[]; results: LineResult[]; onChange: (l: CostLine[]) => void; data: AppData; presets?: string[];
}) {
  const upd = (i: number, patch: Partial<CostLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const packagingFirst = useMemo(() => [...data.ingredients].sort((a, b) => Number(b.category === 'Packaging' || b.category === 'Consumables') - Number(a.category === 'Packaging' || a.category === 'Consumables')), [data.ingredients]);
  const add = (name = '') => {
    const match = name ? data.ingredients.find((i) => i.name.toLowerCase().includes(name.toLowerCase())) : undefined;
    onChange([...lines, match ? { id: uid(), name: match.name, ingredientId: match.id, quantity: '1', unit: BASE_UNIT[match.dimension] } : { id: uid(), name, quantity: '1', manualUnitCost: '' }]);
  };
  return (
    <div className="card">
      <div className="card-head">
        <h2>{title}</h2>
        <span className="small muted">{help}</span>
      </div>
      <div className="lines">
        {lines.map((l, i) => {
          const ing = l.ingredientId ? data.ctx.ingredients.get(l.ingredientId) : undefined;
          return (
            <div className="line pk" key={l.id}>
              <input value={l.name} onChange={(e) => upd(i, { name: e.target.value })} placeholder="Item name" aria-label="Item name" />
              <select
                value={l.ingredientId ?? ''}
                aria-label="Cost source"
                onChange={(e) => {
                  const ni = data.ctx.ingredients.get(e.target.value);
                  upd(i, ni ? { ingredientId: ni.id, unit: BASE_UNIT[ni.dimension], name: l.name || ni.name, manualUnitCost: undefined } : { ingredientId: undefined, unit: undefined, manualUnitCost: '' });
                }}
              >
                <option value="">Manual cost per item</option>
                {packagingFirst.map((x) => <option key={x.id} value={x.id}>From inventory: {x.name}</option>)}
              </select>
              {ing ? (
                <div className="input-group">
                  <NumInput value={l.quantity} onChange={(v) => upd(i, { quantity: v })} aria-label="Quantity" />
                  <select value={l.unit} onChange={(e) => upd(i, { unit: e.target.value as Unit })} aria-label="Unit">
                    {unitsFor(ing.dimension, ing.density).map((u) => <option key={u} value={u}>{UNITS[u].label}</option>)}
                  </select>
                </div>
              ) : (
                <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                  <NumInput value={l.quantity} onChange={(v) => upd(i, { quantity: v })} aria-label="Quantity" />
                  <span className="muted">×₹</span>
                  <NumInput value={l.manualUnitCost ?? ''} onChange={(v) => upd(i, { manualUnitCost: v })} placeholder="cost" aria-label="Cost per item" />
                </div>
              )}
              <LineCost r={results[i]} />
              <button className="btn ghost icon danger" onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label="Remove"><Icon name="trash" size={16} /></button>
              {results[i]?.warning && <div className="warn">⚠ {results[i].warning}</div>}
            </div>
          );
        })}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn sm" onClick={() => add()}><Icon name="plus" size={15} /> Add item</button>
        {presets?.map((p) => <button key={p} className="btn sm ghost" onClick={() => add(p)}>+ {p}</button>)}
      </div>
    </div>
  );
}

export default function RecipeEditor({ id, data }: { id?: string; data: AppData }) {
  const existing = id ? data.recipes.find((r) => r.id === id) : undefined;
  const [d, setD] = useState<Draft>(() => (existing ? toPerBowl(structuredClone(existing)) : blank(data)));
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const cats = useMemo(() => Array.from(new Set(['Overnight Oats', 'Smoothie Bowls', 'Chia Pudding', 'Fruit Bowls', 'Beverages', ...data.recipes.map((r) => r.category)])).sort(), [data.recipes]);
  const foodIngredients = data.ingredients;

  if (id && !existing) return <div className="empty"><h3>Recipe not found</h3><a href="#/recipes">Back</a></div>;

  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const c = costRecipe({ ...d, id: '', createdAt: 0, updatedAt: 0 }, data.ctx);
  const nut = recipeNutrition(d, data.ctx);
  const sp = parseDec(d.sellingPrice);
  const p = sp && sp.gt(0) ? profit(sp, c.totalCost, c.foodCost) : null;

  const updLine = (i: number, patch: Partial<RecipeLine>) => set({ lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const addLine = (ingredientId = '') => {
    const ing = data.ctx.ingredients.get(ingredientId);
    set({ lines: [...d.lines, { id: uid(), ingredientId, quantity: '', unit: ing ? BASE_UNIT[ing.dimension] : 'g' }] });
    setTimeout(() => {
      const inputs = document.querySelectorAll<HTMLInputElement>('.ing-lines input[aria-label="Recipe quantity"]');
      inputs[inputs.length - 1]?.focus();
    }, 30);
  };

  const save = async () => {
    setSaving(true);
    try {
      const newId = await saveRecipe(d);
      go('recipes/' + newId);
    } catch (e) {
      setErrors(e instanceof ValidationError ? e.errors : [(e as Error).message]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <a href={existing ? '#/recipes/' + existing.id : '#/recipes'} className="small"><Icon name="back" size={14} /> {existing ? existing.productName : 'Recipes'}</a>
          <h1>{existing ? 'Edit recipe' : 'New recipe'}</h1>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => history.back()}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={saving}>Save recipe</button>
        </div>
      </div>
      <Errors errors={errors} />
      {data.ingredients.length === 0 && <div className="alert warn">You have no saved ingredients yet. <a href="#/ingredients">Add ingredients</a> first.</div>}

      <div className="split">
        <div className="stack">
          <div className="card">
            <h2 style={{ marginBottom: 12 }}>Product</h2>
            <div className="form-grid">
              <Field label="Product name" required><input value={d.productName} onChange={(e) => set({ productName: e.target.value })} placeholder="Classic PB Overnight Oats" autoFocus={!existing} /></Field>
              <Field label="Product category" required>
                <input list="rcat" value={d.category} onChange={(e) => set({ category: e.target.value })} placeholder="Overnight Oats" />
                <datalist id="rcat">{cats.map((x) => <option key={x} value={x} />)}</datalist>
              </Field>
              <Field label="Recipe name / variant"><input value={d.variant ?? ''} onChange={(e) => set({ variant: e.target.value })} placeholder="Regular, Large, Vegan…" /></Field>
              <Field label="Bowl size"><input value={d.servingSize ?? ''} onChange={(e) => set({ servingSize: e.target.value })} placeholder="e.g. 320 g bowl" /></Field>
              <Field label="Selling price per bowl" help="Net of GST">
                <div className="input-prefix"><b>₹</b><NumInput value={d.sellingPrice ?? ''} onChange={(v) => set({ sellingPrice: v })} placeholder="99" /></div>
              </Field>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Ingredients</h2>
              <span className="small muted">How much goes into ONE bowl (g / ml / pieces)</span>
            </div>
            <div className="lines ing-lines">
              {d.lines.map((l, i) => {
                const ing = data.ctx.ingredients.get(l.ingredientId);
                const r = c.lines[i];
                const units = ing ? unitsFor(ing.dimension, ing.density) : (['g'] as Unit[]);
                return (
                  <div className="line" key={l.id}>
                    <IngredientSelect value={l.ingredientId} ingredients={foodIngredients} placeholder="Choose ingredient…" onChange={(v) => { const ni = data.ctx.ingredients.get(v); updLine(i, { ingredientId: v, unit: ni ? BASE_UNIT[ni.dimension] : l.unit }); }} />
                    <div className="input-group">
                      <NumInput value={l.quantity} onChange={(v) => updLine(i, { quantity: v })} placeholder="per bowl" aria-label="Recipe quantity" />
                      <select value={units.includes(l.unit) ? l.unit : units[0]} onChange={(e) => updLine(i, { unit: e.target.value as Unit })} aria-label="Unit">
                        {units.map((u) => <option key={u} value={u}>{UNITS[u].label}</option>)}
                      </select>
                    </div>
                    <LineCost r={r} />
                    <button className="btn ghost icon danger" onClick={() => set({ lines: d.lines.filter((_, j) => j !== i) })} aria-label="Remove ingredient"><Icon name="trash" size={16} /></button>
                    {l.ingredientId && l.quantity && r?.warning && <div className="warn">⚠ {r.warning}</div>}
                    {r?.unitCost && <div className="small muted" style={{ gridColumn: '1 / -1', marginTop: -4 }}>{unitMoney(r.unitCost)} per {r.baseUnit}</div>}
                  </div>
                );
              })}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <div style={{ flex: '1 1 220px' }}>
                <IngredientSelect value="" ingredients={foodIngredients} placeholder="+ Quick add ingredient…" onChange={(v) => v && addLine(v)} />
              </div>
              <button className="btn sm" onClick={() => addLine()}><Icon name="plus" size={15} /> Empty row</button>
            </div>
          </div>

          <CostLines title="Packaging" help="Per bowl – bowl, lid, spoon, sticker…" lines={d.packaging} results={c.packaging} onChange={(packaging) => set({ packaging })} data={data} presets={PACKAGING_PRESETS} />
          <CostLines title="Direct consumables" help="Per bowl – gloves, cling film, napkins…" lines={d.consumables} results={c.consumables} onChange={(consumables) => set({ consumables })} data={data} />

          <div className="card">
            <div className="card-head">
              <h2>Customer menu</h2>
              <span className="small muted">What customers see when ordering</span>
            </div>
            <label className="row" style={{ gap: 8, marginBottom: 10 }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={!!d.onMenu} onChange={(e) => set({ onMenu: e.target.checked })} aria-label="Show on customer menu" />
              <b>Show on customer menu</b>
            </label>
            {d.onMenu && (
              <>
                {!(parseDec(d.sellingPrice)?.gt(0)) && <div className="alert warn">Set a <b>selling price</b> above – items without a price are not shown to customers.</div>}
                <Field label="Short description for customers (optional)" full>
                  <input value={d.menuDescription ?? ''} onChange={(e) => set({ menuDescription: e.target.value })} placeholder="Creamy oats soaked overnight with peanut butter & banana" maxLength={300} />
                </Field>
                <p className="small muted" style={{ marginBottom: 0 }}>Customers see the name, price, ingredient names and nutrition – never your costs or margins.</p>
              </>
            )}
          </div>

          <div className="card">
            <h2 style={{ marginBottom: 12 }}>Wastage & pricing defaults</h2>
            <div className="form-grid">
              <Field group label="Wastage allowance" help={d.wastageType === 'percent' ? 'Percentage of ingredient cost per bowl' : 'Fixed ₹ amount per bowl'}>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <div className="seg">
                    <button type="button" className={d.wastageType === 'percent' ? 'on' : ''} onClick={() => set({ wastageType: 'percent' })}>%</button>
                    <button type="button" className={d.wastageType === 'amount' ? 'on' : ''} onClick={() => set({ wastageType: 'amount' })}>₹</button>
                  </div>
                  <NumInput value={d.wastageValue} onChange={(v) => set({ wastageValue: v })} aria-label="Wastage value" />
                </div>
              </Field>
              <Field label="Target gross margin %"><NumInput value={d.targetMargin ?? ''} onChange={(v) => set({ targetMargin: v })} /></Field>
              <Field label="Price rounding">
                <select value={d.rounding ?? 'end9'} onChange={(e) => set({ rounding: e.target.value as RoundingMode })}>
                  {Object.entries(ROUNDING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Notes" full><textarea value={d.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} placeholder="Method, prep notes…" /></Field>
            </div>
          </div>
        </div>

        <div className="stack sticky">
          <div className="card">
            <h2 style={{ marginBottom: 8 }}>Live cost</h2>
            <Warnings items={c.warnings} />
            <CostBreakdown c={c} wastageLabel={wastageLabel(d.wastageType, d.wastageValue)} />
            {p && c.complete && (
              <>
                <div className="section-title">At {money(p.sellingPrice)}</div>
                <div className="kv"><span>Gross profit</span><span className="v">{money(p.grossProfit)}</span></div>
                <div className="kv"><span>Gross margin</span><span className="v">{pct(p.grossMargin)}</span></div>
                <div className="kv"><span>Food cost</span><span className="v">{pct(p.foodCostPct)}</span></div>
              </>
            )}
            <button className="btn primary" style={{ width: '100%', justifyContent: 'center', marginTop: 14 }} onClick={save} disabled={saving}>Save recipe</button>
          </div>
          {d.lines.length > 0 && <NutritionCard n={nut} />}
        </div>
      </div>
    </>
  );
}
