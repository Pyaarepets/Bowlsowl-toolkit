import type { RecipeNutrition } from '../lib/nutrition';
import { NUTRIENTS, fmtNutrient } from '../lib/nutrition';
import { qty } from '../lib/decimal';

/** Nutrition per bowl, calculated from recipe quantities and each ingredient's label values. */
export function NutritionCard({ n, detailed }: { n: RecipeNutrition; detailed?: boolean }) {
  const missingAll = Array.from(new Set(Object.values(n.missing).flat()));
  return (
    <div className="card">
      <div className="card-head">
        <h2>Nutrition per bowl</h2>
        <span className="small muted">approx., from label values</span>
      </div>
      {!n.anyData ? (
        <p className="small muted" style={{ margin: 0 }}>
          No nutrition entered yet. Open an ingredient → Edit → <b>+ Add nutrition</b> and type the label values (e.g. protein per 100 g).
        </p>
      ) : (
        <>
          <div className="nutri-tiles">
            {NUTRIENTS.map(({ key, label, unit }) => (
              <div key={key} className={key === 'protein' || key === 'fiber' ? 'key' : ''}>
                <span>{label}</span>
                <b>
                  {n.missing[key].length ? '≥ ' : ''}
                  {fmtNutrient(n.totals[key], unit)}
                </b>
              </div>
            ))}
          </div>
          {missingAll.length > 0 && (
            <p className="small" style={{ color: 'var(--amber)', marginBottom: 0 }}>
              ⚠ No nutrition data for: {missingAll.join(', ')}. Totals marked “≥” are minimums – add label values to those ingredients.
            </p>
          )}
          {detailed && (
            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table>
                <thead>
                  <tr>
                    <th>Ingredient</th>
                    <th className="num">Qty</th>
                    {NUTRIENTS.map((x) => <th key={x.key} className="num">{x.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {n.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.name}{l.warning && <div className="small" style={{ color: 'var(--amber)' }}>⚠ {l.warning}</div>}</td>
                      <td className="num">{qty(l.quantity)} {l.unit}</td>
                      {NUTRIENTS.map(({ key, unit }) => (
                        <td key={key} className="num">{l.values[key] ? fmtNutrient(l.values[key]!, unit).replace(' kcal', '').replace(' g', '') : <span className="muted">—</span>}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>Per bowl</td>
                    {NUTRIENTS.map(({ key, unit }) => <td key={key} className="num">{fmtNutrient(n.totals[key], unit)}</td>)}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
