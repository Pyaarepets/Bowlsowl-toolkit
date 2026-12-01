import { useRef, useState } from 'react';
import { Modal } from './ui';
import { Icon } from './Icon';
import { EXCEL_HELP, ImportError, buildImportPlan, buildImportPlanFromRows, type ImportPlan } from '../lib/csvImport';
import { readXlsx } from '../lib/xlsx';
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
      if (/\.(xls|numbers|ods)$/i.test(f.name)) throw new ImportError(EXCEL_HELP);
      const bytes = new Uint8Array(await f.arrayBuffer());
      const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // .xlsx files are zip archives
      if (isZip || /\.xlsx$/i.test(f.name)) {
        let rows: string[][];
        try { rows = readXlsx(bytes); } catch (e) { throw new ImportError((e as Error).message); }
        setPlan(buildImportPlanFromRows(rows, data.ingredients, data.purchases));
      } else {
        setPlan(buildImportPlan(new TextDecoder('utf-8').decode(bytes), data.ingredients, data.purchases));
      }
    } catch (e) {
      setError(e instanceof ImportError ? e.message : 'Could not read this file. Use a .csv or .xlsx file.');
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
      <button className="btn" onClick={() => input.current?.click()}><Icon name="upload" /> Import CSV / Excel</button>
      <input ref={input} type="file" accept=".csv,.xlsx,text/csv,text/comma-separated-values,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden aria-label="CSV file"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ''; }} />
      {open && (
        <Modal
          title="Import ingredients"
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
              {plan.examplesIgnored > 0 && <p className="small muted" style={{ marginTop: 0 }}>{plan.examplesIgnored} EXAMPLE row{plan.examplesIgnored === 1 ? '' : 's'} from the template ignored.</p>}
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
            Want to type purchases in Excel / Google Sheets? <button className="btn sm ghost" onClick={() => downloadImportTemplate(data.ingredients)}><Icon name="download" size={14} /> Download template</button>
            <br />Recipes can't be imported from CSV – use Settings → <b>Restore from backup (.json)</b> for a full restore.
          </p>
        </Modal>
      )}
    </>
  );
}

const GUIDE: [string, string, string][] = [
  ['Ingredient', 'Required', 'Name, e.g. Rolled Oats. Same name as in the app = adds a purchase to it.'],
  ['Category', 'New items', 'Grains, Dairy, Fruits, Dry fruits, Packaging… (blank = Other)'],
  ['Measured in', 'New items', 'g, ml, piece or packet – how you use it in recipes'],
  ['Purchase date', 'With price', 'DD-MM-YYYY (01-12-2026) or 2026-12-01'],
  ['Price (₹)', 'With qty', 'Total amount paid, e.g. 250'],
  ['Quantity + Unit', 'With price', '1 + kg, 500 + g, 1 + litre, 500 + ml, 50 + piece, 2 + packet'],
  ['Usable qty + unit', 'Optional', 'Only if some is wasted (1 kg banana → 650 g). Needed if bought in piece/packet but measured in g/ml.'],
  ['Supplier, Expiry, Notes', 'Optional', 'Expiry as a date'],
  ['Nutrition per + values', 'Optional', '"100 g" and label values: Energy, Protein, Carbs, Sugar, Fat, Fiber'],
];

/** "Template" button: explains the columns, then downloads a CSV pre-filled with your ingredients. */
export function TemplateButton({ data }: { data: AppData }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}><Icon name="download" /> Template</button>
      {open && (
        <Modal
          title="Excel / Sheets template"
          onClose={() => setOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setOpen(false)}>Close</button>
              <button className="btn primary" onClick={() => downloadImportTemplate(data.ingredients)}><Icon name="download" /> Download template</button>
            </>
          }
        >
          <ol className="small" style={{ marginTop: 0, paddingLeft: 18 }}>
            <li>Download the template and open it in <b>Excel</b> or <b>Google Sheets</b>.</li>
            <li>
              {data.ingredients.length
                ? <>Your <b>{data.ingredients.length} ingredients are already listed</b> – just fill date, price and quantity on the rows you bought. Add new rows for new ingredients.</>
                : <>Add one row per purchase.</>}
              {' '}Rows starting with <b>EXAMPLE</b> are ignored – keep or delete them.
            </li>
            <li>Save it as normal – <b>.xlsx</b> (Excel) or <b>.csv</b> both work.</li>
            <li>Come back here → <b>Import CSV / Excel</b> → check the preview → Import.</li>
          </ol>
          <div className="section-title">Columns</div>
          <div className="guide">
            {GUIDE.map(([c, n, w]) => (
              <div key={c}>
                <div className="row" style={{ gap: 6 }}><b>{c}</b><span className={'badge' + (n === 'Required' ? ' green' : '')}>{n}</span></div>
                <div className="small muted">{w}</div>
              </div>
            ))}
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>Rows with only the ingredient filled (no price) are fine – they're skipped for existing ingredients. Nothing in the app is deleted or overwritten by an import.</p>
        </Modal>
      )}
    </>
  );
}
