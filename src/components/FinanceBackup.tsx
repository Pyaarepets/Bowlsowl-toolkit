import { useRef, useState } from 'react';
import { Icon } from './Icon';
import { ownerToken, type ApiError } from '../lib/api';
import { fin } from '../lib/financeApi';
import { download, today } from '../lib/csv';

/** Finance data lives online (shared by both phones) – its own download / restore. Restore only adds. */
export function FinanceBackup() {
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  if (!ownerToken.get()) return null;
  const get = async () => {
    try {
      const b = await fin.exportAll();
      download(`bowl-sowl-finance-backup-${today()}.json`, JSON.stringify(b, null, 2), 'application/json');
      setMsg({ kind: 'info', text: `Finance backup downloaded (${Object.keys(b.entries).length} records).` });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as ApiError).message });
    }
  };
  const put = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      if (!confirm('Restore finance data from this file?\n\nOnly entries that are missing are added. Nothing existing is changed or deleted.')) return;
      const r = await fin.importAll(data);
      setMsg({ kind: 'info', text: `Restored: ${r.added} records added, ${r.skipped} already present.` });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as ApiError).message || 'This file could not be read.' });
    }
  };
  return (
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px dashed var(--line)' }}>
      <b>Finance data</b> <span className="small muted">(shared by both phones, stored online)</span>
      <div className="row" style={{ marginTop: 6 }}>
        <button className="btn" onClick={get}><Icon name="download" /> Download finance backup</button>
        <button className="btn" onClick={() => input.current?.click()}>Restore finance backup…</button>
        <input ref={input} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) put(f); e.target.value = ''; }} />
      </div>
      {msg && <div className={'alert ' + msg.kind} style={{ marginTop: 8, marginBottom: 0 }}>{msg.text}</div>}
    </div>
  );
}
