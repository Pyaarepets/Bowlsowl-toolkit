import { useEffect, useState } from 'react';
import { keepThisPhonesData, loadFromDevice, chooseSharedData, useSyncState } from '../lib/costingSync';
import { fmtDateTime } from '../lib/csv';

const n = (x: number, w: string) => `${x} ${w}${x === 1 ? '' : 's'}`;

/** Shown when this phone and the shared data disagree – the owner decides, nothing is replaced silently. */
export function SyncBanner() {
  const s = useSyncState();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const run = (f: () => Promise<unknown>) => async () => {
    setBusy(true); setErr('');
    try { await f(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  useEffect(() => {
    if (s.state === 'synced' && s.note) {
      setNote(s.note);
      const t = setTimeout(() => setNote(''), 6000);
      return () => clearTimeout(t);
    }
  }, [s]);

  if (s.state === 'conflict') {
    const shared = `${n(s.meta.ingredients, 'ingredient')}, ${n(s.meta.recipes, 'recipe')} · saved ${fmtDateTime(s.meta.savedAt)}${s.meta.device ? ` on ${s.meta.device}` : ''}`;
    const mine = `${n(s.local.ingredients, 'ingredient')}, ${n(s.local.recipes, 'recipe')}`;
    return (
      <div className="alert warn" role="alert">
        <b>{s.neverShared ? 'This phone has its own separate data.' : 'This phone and another phone both changed the data.'}</b> Choose which data all your phones should use:
        <div className="small" style={{ margin: '6px 0' }}>Shared data: <b>{shared}</b><br />This phone: <b>{mine}</b></div>
        <div className="row">
          <button className="btn primary" disabled={busy} onClick={run(chooseSharedData)}>Use the shared data</button>
          <button className="btn" disabled={busy} onClick={run(() => confirm(`Replace the shared data with this phone's data (${mine})? Your other phones will switch to it. The current shared data stays in Settings → cloud backup history.`) ? keepThisPhonesData() : Promise.resolve())}>Keep this phone's data</button>
        </div>
        <div className="small muted" style={{ marginTop: 6 }}>Whichever you choose, the other copy is kept in Settings → Automatic cloud backup, so it can be restored.</div>
        {err && <div className="small" style={{ marginTop: 6, color: 'var(--red)' }}>{err}</div>}
      </div>
    );
  }
  if (s.state === 'offer') {
    const d = s.device.latest;
    return (
      <div className="alert info" role="status">
        <b>Another phone has more data</b> ({n(d.ingredients, 'ingredient')}, {n(d.recipes, 'recipe')}{d.device ? ` · ${d.device}` : ''}, saved {fmtDateTime(d.savedAt)}). This phone has {n(s.local.ingredients, 'ingredient')}, {n(s.local.recipes, 'recipe')}.
        <div className="row" style={{ marginTop: 6 }}>
          <button className="btn primary" disabled={busy} onClick={run(() => loadFromDevice(s.device.deviceId))}>{busy ? 'Loading…' : 'Load it on this phone'}</button>
        </div>
        {err && <div className="small" style={{ marginTop: 6, color: 'var(--red)' }}>{err}</div>}
      </div>
    );
  }
  if (note) return <div className="alert info" role="status">✓ {note}</div>;
  return null;
}
