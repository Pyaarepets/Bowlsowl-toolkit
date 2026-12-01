import type { RecipeCosting } from '../lib/costing';
import { money } from '../lib/decimal';

const COLORS = { ing: '#3a7357', waste: '#c9a35a', pack: '#8fb69b', cons: '#d9c7a6' };

/** Per-serving cost breakdown with a proportion bar. */
export function CostBreakdown({ c, wastageLabel }: { c: RecipeCosting; wastageLabel: string }) {
  const total = c.totalCost.toNumber() || 1;
  const parts = [
    ['ing', 'Ingredients', c.ingredientCost],
    ['waste', 'Wastage', c.wastageCost],
    ['pack', 'Packaging', c.packagingCost],
    ['cons', 'Consumables', c.consumablesCost],
  ] as const;
  return (
    <div>
      {c.servings.gt(1) && (
        <div className="kv"><span>Ingredient cost (whole batch of {c.servings.toString()})</span><span className="v">{money(c.batchIngredientCost)}</span></div>
      )}
      <div className="kv"><span>1. Ingredient cost / serving</span><span className="v">{money(c.ingredientCost)}</span></div>
      <div className="kv"><span>2. Wastage allowance <small className="muted">({wastageLabel})</small></span><span className="v">{money(c.wastageCost)}</span></div>
      <div className="kv"><span className="muted">= Direct food cost</span><span className="v muted">{money(c.foodCost)}</span></div>
      <div className="kv"><span>3. Packaging</span><span className="v">{money(c.packagingCost)}</span></div>
      <div className="kv"><span>4. Direct consumables</span><span className="v">{money(c.consumablesCost)}</span></div>
      <div className="kv big"><span>Total direct cost / serving</span><span className="v">{money(c.totalCost)}</span></div>
      <div className="bar" aria-hidden="true">
        {parts.map(([k, , v]) => <div key={k} style={{ width: `${(v.toNumber() / total) * 100}%`, background: COLORS[k] }} />)}
      </div>
      <div className="legend">
        {parts.map(([k, label, v]) => (
          <span key={k}><i style={{ background: COLORS[k] }} />{label} {((v.toNumber() / total) * 100).toFixed(0)}%</span>
        ))}
      </div>
    </div>
  );
}

export function wastageLabel(type: string, value: string) {
  return type === 'percent' ? `${value || 0}% of ingredients` : `₹${value || 0} per serving`;
}
