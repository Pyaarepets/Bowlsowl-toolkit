import { useRef, useState } from 'react';
import { Modal } from './ui';
import { Icon } from './Icon';
import { ImportError, buildImportPlan, type ImportPlan } from '../lib/csvImport';
import { applyImportPlan } from '../db/repo';
import { downloadImportTemplate } from '../lib/reports';
import type { AppData } from '../lib/useData';

/** "Import CSV" button: pick a file → preview what will change → confirm. */
export function ImportCsvButton({ data }: { data: AppData }) {
  const input = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const read = async (f: File) => {
    setError(''); setDone(''); setPlan(null); setFileName(f.name); setOpen(true);
    try {
      setPlan(buildImportPlan(await f.text(), data.ingredients, data.purchases));
    } catch (e) {
      setError(e instanceof ImportError ? e.message : 'Could not read this file. Is it a .csv file?');
    }
  };

  const confirm = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const r = await applyImportPlan(plan);
      setDone(`Imported ${r.ingredients} new ingredient${r.ingredients === 1 ? '' : 's'} and ${r.purchases} purchase${r.purchases === 1 ? '' : 's'}.`);
      setPlan(null);
    } catch (e) {
      setError('Import failed: ' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const close = () => { setOpen(false); setPlan(null); setError(''); setDone(''); };
  const nothing = plan && plan.newIngredients === 0 && plan.newPurchases === 0 && !plan.items.some((i) => i.fill);

  return (
    <>
      <button className="btn" onClick={() => input.current?.click()}><Icon name="upload" /> Import CSV</button>
      <input ref={input} type="file" accept=".csv,text/csv,text/comma-separated-values,application/vnd.ms-excel" hidden aria-label="CSV file"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ''; }} />
      {open && (
        <Modal
          title="Import ingredients from CSV"
          onClose={close}
          footer={
            done ? <button className="btn primary" onClick={close}>Done</button> : (
              <>
                <button className="btn" onClick={close}>Cancel</button>
                <button className="btn primary" disabled={!plan || busy || !!nothing} onClick={confirm}>
                  {plan ? `Import ${plan.newPurchases} purchase${plan.newPurchases === 1 ? '' : 's'}` : 'Import'}
                </button>
              </>
            )
          }
        >
          <p className="small muted" style={{ marginTop: 0 }}>File: <b>{fileName}</b></p>
          {error && <div className="alert error">{error}</div>}
          {done && <div className="alert info">✓ {done} Recipes using these ingredients were recalculated.</div>}
          {plan && (
            <>
              <div className="metrics" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                <div className="metric"><div className="label">New ingredients</div><div className="value">{plan.newIngredients}</div></div>
                <div className="metric"><div className="label">New purchases</div><div className="value">{plan.newPurchases}</div></div>
                <div className="metric"><div className="label">Already in app</div><div className="value">{plan.duplicates}</div><div className="hint">skipped</div></div>
              </div>
              {plan.kind === 'inventory' && (
                <div className="alert warn">This is an <b>inventory</b> CSV – it only has the <b>latest</b> purchase of each ingredient. For full price history import the <b>Purchase history</b> CSV (Reports page).</div>
              )}
              {nothing && <div className="alert info">Everything in this file is already in the app. Nothing to import.</div>}
              {plan.errors.length > 0 && (
                <div className="alert error">
                  <b>{plan.errors.length} row{plan.errors.length === 1 ? '' : 's'} will be skipped:</b>
                  <ul>{plan.errors.slice(0, 20).map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>
                  {plan.errors.length > 20 && <div>…and {plan.errors.length - 20} more</div>}
                </div>
              )}
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Ingredient</th><th>Status</th><th className="num">Purchases</th><th className="num">Duplicates</th></tr></thead>
                  <tbody>
                    {plan.items.map((i) => (
                      <tr key={i.key}>
                        <td><b>{i.data.name}</b><div className="small muted">{i.data.category}{i.data.nutrition && ' · nutrition'}</div></td>
                        <td>{i.existingId ? <span className="badge">Existing{i.fill ? ' · fills empty info' : ''}</span> : <span className="badge green">New</span>}</td>
                        <td className="num">{i.purchases.length}</td>
                        <td className="num muted">{i.duplicates || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted">Nothing is deleted or overwritten. Existing ingredients only get new purchases (and empty fields filled). Importing the same file twice adds nothing.</p>
            </>
          )}
          <p className="small muted" style={{ marginBottom: 0 }}>
            Want to type purchases in Excel / Google Sheets? <button className="btn sm ghost" onClick={downloadImportTemplate}><Icon name="download" size={14} /> Download template</button>
            <br />Recipes can't be imported from CSV – use Settings → <b>Restore from backup (.json)</b> for a full restore.
          </p>
        </Modal>
      )}
    </>
  );
}
