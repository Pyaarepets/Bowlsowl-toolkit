import { useEffect, useState } from 'react';
import { ownerToken } from '../lib/api';
import { deviceId, listCloudBackups, restoreCloudBackup, useCloudBackupState, type DeviceBackups } from '../lib/cloudBackup';
import { fmtDate, fmtDateTime } from '../lib/csv';
import { syncNow, useSyncState } from '../lib/costingSync';
import type { AppData } from '../lib/useData';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const describe = (d: DeviceBackups) => `${plural(d.latest.ingredients, 'ingredient')}, ${plural(d.latest.purchases, 'purchase')}, ${plural(d.latest.recipes, 'recipe')} · saved ${fmtDateTime(d.latest.savedAt)}${d.latest.device ? ` · ${d.latest.device}` : ''}`;

/** Settings card: status of the automatic backup + restore of any phone's copy from any of the last 30 days. */
export function CloudBackupCard({ data }: { data: AppData }) {
  const st = useCloudBackupState();
  const sync = useSyncState();
  const [devices, setDevices] = useState<DeviceBackups[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const me = deviceId();
  const load = () => listCloudBackups().then(setDevices).catch((e) => setMsg({ kind: 'error', text: (e as Error).message }));
  useEffect(() => { if (ownerToken.get()) load(); }, [st.meta?.savedAt, sync.state]); // eslint-disable-line react-hooks/exhaustive-deps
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
      <b>Same data on all your phones</b> <span className="small muted">(ingredients, recipes, purchases, stock – shared online after every change)</span>
      <div className="small" style={{ marginTop: 4 }}>
        {sync.state === 'synced' && sync.meta ? `In step ✓ · last saved ${fmtDateTime(sync.meta.savedAt)}${sync.meta.device ? ` on ${sync.meta.device}` : ''}` : sync.state === 'syncing' ? 'Checking…' : sync.state === 'conflict' || sync.state === 'offer' ? 'Waiting for your choice (see the message at the top)' : sync.state === 'offline' ? <span style={{ color: 'var(--red)' }}>Not in step – {sync.error}</span> : 'Not shared yet'}
        {' '}<button className="btn ghost sm" onClick={() => void syncNow()}>Check now</button>
      </div>
      <div className="small muted" style={{ marginTop: 8 }}>Cloud history – every phone's copy, one per day:</div>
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
