import { useEffect, useRef, useState } from 'react';
import type { AppData } from '../lib/useData';
import { Field } from '../components/ui';
import { Icon } from '../components/Icon';
import { ROUNDING_LABEL } from '../lib/costing';
import { download, today } from '../lib/csv';
import { clearAll, exportBackup, importBackup, saveSettings } from '../db/repo';
import { loadSampleData } from '../db/sample';
import { RemoveSampleData } from '../components/SampleData';
import { FinanceBackup } from '../components/FinanceBackup';
import { CloudBackupCard } from '../components/CloudBackup';
import { backupNow } from '../lib/cloudBackup';
import { InstallCard } from '../components/PwaPrompts';
import { OnlineOrderingCard } from '../components/OnlineOrdering';
import { ScanToOrderCard } from '../components/ScanToOrder';
import type { ServerState } from '../lib/ownerSync';
import type { CostingMethod, RoundingMode } from '../types';

export default function SettingsPage({ data, server }: { data: AppData; server: ServerState }) {
  const s = data.settings;
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [usage, setUsage] = useState('');

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
    navigator.storage?.estimate?.().then((e) => setUsage(e.usage ? `${(e.usage / 1024).toFixed(0)} KB used` : '')).catch(() => {});
  }, []);

  const backup = async () => {
    const b = await exportBackup();
    download(`bowl-sowl-backup-${today()}.json`, JSON.stringify(b, null, 2), 'application/json');
    setMsg({ kind: 'info', text: 'Backup downloaded. Keep it somewhere safe (Google Drive, email to yourself…).' });
  };

  const restore = async (f: File) => {
    try {
      const json = JSON.parse(await f.text());
      if (!confirm('Restoring will REPLACE all current data with the backup. Continue?')) return;
      await backupNow(true).catch(() => undefined); // keep a cloud copy of what is being replaced
      await importBackup(json);
      setMsg({ kind: 'info', text: `Restored backup: ${json.ingredients.length} ingredients, ${json.recipes.length} recipes.` });
    } catch (e) {
      setMsg({ kind: 'error', text: 'Could not restore: ' + ((e as Error).message || 'invalid file') });
    }
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Settings & Backup</h1><div className="sub">Your phones share the same ingredients, recipes, purchases and stock (saved online, PIN-protected). Each phone also keeps a copy so it works offline.</div></div>
      </div>
      {msg && <div className={'alert ' + msg.kind}>{msg.text}</div>}
      <div className="grid grid-2">
        <OnlineOrderingCard data={data} server={server} />
        <ScanToOrderCard />
        <InstallCard />
        <div className="card">
          <h2 style={{ marginBottom: 12 }}>Costing method</h2>
          <div className="form-grid">
            <Field label="Inventory cost method" full help={s.costingMethod === 'wac' ? 'Weighted average purchase cost = total ₹ paid ÷ total usable quantity across purchases. Smooths out price swings.' : 'Uses only the most recent purchase price. Reacts immediately to price changes.'}>
              <select value={s.costingMethod} onChange={(e) => saveSettings({ costingMethod: e.target.value as CostingMethod })}>
                <option value="wac">Weighted average purchase cost (recommended)</option>
                <option value="latest">Latest purchase price</option>
              </select>
            </Field>
            {s.costingMethod === 'wac' && (
              <Field label="Weighted average over" full help="Limit to recent purchases so very old prices stop affecting today's cost.">
                <select value={s.wacWindow} onChange={(e) => saveSettings({ wacWindow: Number(e.target.value) })}>
                  <option value={0}>All purchases</option>
                  {[2, 3, 4, 5, 6, 10].map((n) => <option key={n} value={n}>Last {n} purchases</option>)}
                </select>
              </Field>
            )}
            <Field label="Default price rounding for new recipes" full>
              <select value={s.defaultRounding} onChange={(e) => saveSettings({ defaultRounding: e.target.value as RoundingMode })}>
                {Object.entries(ROUNDING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
          </div>
          <p className="small muted">Changing the method recalculates every recipe and records a cost-history snapshot where the cost changed.</p>
        </div>

        <div className="card">
          <h2 style={{ marginBottom: 12 }}>Backup & restore</h2>
          <p className="small muted" style={{ marginTop: 0 }}>Download a full backup regularly. Clearing your browser data would erase the app's data.</p>
          <div className="row">
            <button className="btn primary" onClick={backup}><Icon name="download" /> Download backup (.json)</button>
            <button className="btn" onClick={() => file.current?.click()}>Restore from backup…</button>
            <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = ''; }} />
          </div>
          <CloudBackupCard data={data} />
          <FinanceBackup />
          <p className="small muted">
            Storage: {persisted === null ? 'unknown' : persisted ? 'persistent ✓' : 'best-effort (browser may clear under low disk space)'}{usage && ` · ${usage}`}
            {' · '}{data.ingredients.length} ingredients, {data.purchases.length} purchases, {data.recipes.length} recipes
          </p>
        </div>

        <div className="card">
          <h2 style={{ marginBottom: 12 }}>Data</h2>
          <div className="row">
            <button className="btn" disabled={data.ingredients.length > 0} onClick={() => loadSampleData().then(() => setMsg({ kind: 'info', text: 'Sample Bowl Sowl data loaded.' })).catch((e) => setMsg({ kind: 'error', text: e.message }))}>
              Load sample data
            </button>
            <RemoveSampleData data={data} />
            <button
              className="btn danger"
              onClick={async () => {
                if (!confirm('Delete ALL ingredients, purchases, recipes and history? Download a backup first!')) return;
                if (prompt('Type DELETE to confirm') !== 'DELETE') return;
                await clearAll();
                setMsg({ kind: 'info', text: 'All data deleted.' });
              }}
            >
              <Icon name="trash" /> Delete all data
            </button>
          </div>
          <p className="small muted">Sample data can only be loaded into an empty app. “Remove sample data” deletes only the sample recipes and ingredients – never your own.</p>
        </div>

        <div className="card">
          <h2 style={{ marginBottom: 8 }}>How costs are calculated</h2>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Cost per g/ml/piece = purchase price ÷ <b>usable</b> quantity (1 kg = 1000 g, 1 litre = 1000 ml).</li>
            <li>g and ml are never mixed unless you set a density on the ingredient.</li>
            <li>Recipes are per bowl: ingredient cost = cost per g/ml/piece × quantity in one bowl.</li>
            <li>Wastage = % of ingredient cost, or a fixed ₹ per bowl.</li>
            <li>Direct cost per bowl = ingredients + wastage + packaging + consumables. Rent, salaries, electricity are excluded.</li>
            <li>Gross margin = (price − cost) ÷ price. Markup = (price − cost) ÷ cost – different numbers!</li>
            <li>Suggested price = cost ÷ (1 − target margin), rounded <b>up</b> to a price point.</li>
            <li>All maths uses exact decimal arithmetic; results are rounded only for display.</li>
          </ul>
        </div>
      </div>
    </>
  );
}
