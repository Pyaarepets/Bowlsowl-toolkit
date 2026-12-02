import { useEffect, useState } from 'react';
import { ownerToken } from '../lib/api';
import { deviceId, listCloudBackups, restoreCloudBackup, useCloudBackupState, type DeviceBackups } from '../lib/cloudBackup';
import { fmtDate, fmtDateTime } from '../lib/csv';
import type { AppData } from '../lib/useData';

const DISMISS = 'bs-cloud-restore-dismissed';
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const describe = (d: DeviceBackups) => `${plural(d.latest.ingredients, 'ingredient')}, ${plural(d.latest.purchases, 'purchase')}, ${plural(d.latest.recipes, 'recipe')} · saved ${fmtDateTime(d.latest.savedAt)}${d.latest.device ? ` · ${d.latest.device}` : ''}`;

/** Shown when this phone's costing data is empty but a cloud copy exists. */
export function CloudRestoreBanner({ data }: { data: AppData }) {
  const empty = !data.loading && data.ingredients.length === 0 && data.recipes.length === 0;
  const [found, setFound] = useState<DeviceBackups | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [hidden, setHidden] = useState(() => { try { return !!sessionStorage.getItem(DISMISS); } catch { return false; } });
  useEffect(() => {
    if (!empty || !ownerToken.get() || hidden) return;
    listCloudBackups().then((ds) => setFound(ds.find((d) => d.latest.ingredients || d.latest.recipes) ?? null)).catch(() => undefined);
  }, [empty, hidden]);
  if (!empty || !found || hidden) return null;
  const restore = async () => {
    setBusy(true); setErr('');
    try { await restoreCloudBackup(found.deviceId, 'latest'); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="alert info" role="status">
      <b>Your data is safe in the cloud backup.</b> This phone has no ingredients or recipes, but a backup was found:
      <div style={{ margin: '6px 0' }}>{describe(found)}</div>
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={restore}>{busy ? 'Restoring…' : 'Restore my data'}</button>
        <a className="btn" href="#/settings">Choose another backup</a>
        <button className="btn ghost" onClick={() => { try { sessionStorage.setItem(DISMISS, '1'); } catch { /* ignore */ } setHidden(true); }}>Not now</button>
      </div>
      {err && <div className="small" style={{ marginTop: 6, color: 'var(--red)' }}>{err}</div>}
    </div>
  );
}

/** Settings card: status of the automatic backup + restore of any phone's copy from any of the last 30 days. */
export function CloudBackupCard({ data }: { data: AppData }) {
  const st = useCloudBackupState();
  const [devices, setDevices] = useState<DeviceBackups[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const me = deviceId();
  const load = () => listCloudBackups().then(setDevices).catch((e) => setMsg({ kind: 'error', text: (e as Error).message }));
  useEffect(() => { if (ownerToken.get()) load(); }, [st.meta?.savedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ownerToken.get()) return null;

  const restore = async (d: DeviceBackups, slot: string) => {
    const hasData = data.ingredients.length + data.recipes.length > 0;
    const when = slot === 'latest' ? `the latest copy (${fmtDateTime(d.latest.savedAt)})` : `the copy of ${fmtDate(slot)}`;
    if (!confirm(`Restore ${when}${d.latest.device ? ` from ${d.latest.device}` : ''}?` + (hasData ? `\n\nThis phone's current data (${plural(data.ingredients.length, 'ingredient')}, ${plural(data.recipes.length, 'recipe')}) will be replaced. It is saved to the cloud backup first, so you can switch back.` : ''))) return;
    setBusy(true); setMsg(null);
    try {
      await restoreCloudBackup(d.deviceId, slot);
      setMsg({ kind: 'info', text: 'Restored.' });
      load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
    setBusy(false);
  };

  return (
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px dashed var(--line)' }}>
      <b>Automatic cloud backup</b> <span className="small muted">(costing data, saved online after every change)</span>
      <div className="small" style={{ marginTop: 4 }}>
        This phone: {st.state === 'saving' ? 'saving…' : st.state === 'error' ? <span style={{ color: 'var(--red)' }}>not saved – {st.error}</span> : st.meta ? `saved ${fmtDateTime(st.meta.savedAt)} ✓` : data.ingredients.length + data.recipes.length ? 'waiting to save…' : 'nothing to save yet'}
      </div>
      {devices && devices.length > 0 && (
        <div style={{ marginTop: 8 }}>
          {devices.map((d) => (
            <div key={d.deviceId} className="small" style={{ padding: '6px 0', borderTop: '1px solid var(--line)' }}>
              <div><b>{d.deviceId === me ? 'This phone' : d.latest.device || 'Other phone'}</b> – {describe(d)}</div>
              <div className="row" style={{ marginTop: 4 }}>
                <button className="btn sm" disabled={busy} onClick={() => restore(d, 'latest')}>Restore latest</button>
                {d.days.length > 0 && (
                  <select disabled={busy} value="" onChange={(e) => e.target.value && restore(d, e.target.value)} aria-label="Restore an older day">
                    <option value="">Older day…</option>
                    {d.days.map((day) => <option key={day} value={day}>{fmtDate(day)}</option>)}
                  </select>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {msg && <div className={'alert ' + msg.kind} style={{ marginTop: 8, marginBottom: 0 }}>{msg.text}</div>}
    </div>
  );
}
