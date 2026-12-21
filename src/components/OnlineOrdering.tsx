import { useState } from 'react';
import type { AppData } from '../lib/useData';
import { Field } from './ui';
import { Wordmark } from './Icon';
import { PushCard } from './PushCard';
import { ApiError, api, ownerToken } from '../lib/api';
import { buildMenu, quickNotesFrom } from '../lib/menu';
import { publishNow, useMenuSyncState, type ServerState } from '../lib/ownerSync';
import { saveSettings } from '../db/repo';
import { instagramUrl, isValidVpa } from '../shared/ordering';

function PinForm() {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      ownerToken.set((await api.login(pin)).token);
    } catch (x) {
      setErr((x as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="row" style={{ alignItems: 'flex-start' }}>
      <input type="password" inputMode="numeric" autoComplete="current-password" placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value)} aria-label="Owner PIN" style={{ maxWidth: 180 }} />
      <button className="btn primary" disabled={busy || !pin}>{busy ? 'Checking…' : 'Unlock'}</button>
      {err && <div className="alert error" style={{ width: '100%', margin: 0 }}>{err}</div>}
    </form>
  );
}

/** Full-screen lock until the PIN has been entered once on this phone. */
export function OwnerLock() {
  return (
    <div className="home">
      <Wordmark height={100} />
      <div className="card" style={{ maxWidth: 380, width: '100%', marginTop: 16 }}>
        <h2 style={{ marginBottom: 6 }}>Enter PIN</h2>
        <p className="small muted" style={{ marginTop: 0 }}>Enter the Bowl Sowl PIN. You only need to do this once on each phone (counter phone and your own phone).</p>
        <PinForm />
      </div>
    </div>
  );
}

/** Connection + menu status (compact on Sales, full in Settings). */
export function OnlineStatus({ data, server, compact }: { data: AppData; server: ServerState; compact?: boolean }) {
  const loggedIn = !!ownerToken.get();
  const sync = useMenuSyncState();
  const { menu, problems } = buildMenu(data);
  const ownerPhone = data.recipes.length > 0;

  if (server === 'no-api')
    return <div className="alert warn"><b>Online orders aren't switched on for this site yet.</b> The site must be deployed from GitHub so the server part runs.</div>;
  if (server === 'not-configured')
    return <div className="alert warn"><b>Almost there:</b> in Netlify → <i>Environment variables</i> add <code>ADMIN_PIN</code> (6+ digits), then <i>Trigger deploy</i>.</div>;
  if (server === 'offline' && !loggedIn) return <div className="alert warn">You're offline. Connect to the internet to see orders.</div>;
  if (!loggedIn)
    return (
      <div className="alert info">
        <div style={{ marginBottom: 8 }}><b>Enter the PIN to connect this phone.</b></div>
        <PinForm />
      </div>
    );
  if (!ownerPhone) return compact ? null : <p className="small muted">🟢 Connected. This phone takes orders at the counter; the menu comes from the owner phone.</p>;
  return (
    <div className={compact ? 'alert info' : ''} style={compact ? { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } : undefined}>
      <span>
        🟢 Counter menu: <b>{menu.items.length} item{menu.items.length === 1 ? '' : 's'}</b>{' '}
        {sync.state === 'synced' ? <span className="muted">· published ✓</span>
          : sync.state === 'saving' || sync.state === 'pending' ? <span className="muted">· publishing…</span>
          : sync.state === 'error' ? <span style={{ color: 'var(--red)' }}>· not published: {sync.error}</span> : null}
      </span>
      {sync.state === 'error' && <button className="btn sm" onClick={() => publishNow(menu)}>Retry</button>}
      {menu.items.length === 0 && <span className="small">Turn on <b>“Sell at the counter”</b> in a recipe to add it.</span>}
      {problems.map((p) => <span key={p.recipeId} className="small" style={{ color: 'var(--amber)', width: '100%' }}>⚠ {p.name} {p.message}</span>)}
    </div>
  );
}

/** Settings card: UPI details, PIN, notifications. */
export function OnlineOrderingCard({ data, server }: { data: AppData; server: ServerState }) {
  const s = data.settings;
  const [upi, setUpi] = useState(s.upiId ?? '');
  const [name, setName] = useState(s.businessName ?? 'Bowl Sowl');
  const [notes, setNotes] = useState(quickNotesFrom(s.quickNotes).join(', '));
  const [insta, setInsta] = useState(s.instagram ?? '');
  const instaOk = !insta.trim() || !!instagramUrl(insta);
  const [saved, setSaved] = useState('');
  const loggedIn = !!ownerToken.get();
  const upiOk = isValidVpa(upi);
  const save = async () => {
    if (!upiOk || !instaOk) return;
    await saveSettings({ upiId: upi.trim(), businessName: name.trim() || 'Bowl Sowl', quickNotes: quickNotesFrom(notes).join(', '), instagram: insta.trim() ? instagramUrl(insta)! : '' });
    setSaved('Saved ✓ – the counter menu updates in a moment');
    setTimeout(() => setSaved(''), 3000);
  };
  return (
    <div className="card" style={{ gridColumn: '1 / -1' }}>
      <div className="card-head">
        <h2>Counter orders</h2>
        {loggedIn && <div className="actions"><button className="btn sm ghost" onClick={() => ownerToken.clear()}>Log out this phone</button></div>}
      </div>
      <OnlineStatus data={data} server={server} />
      <PushCard />
      {data.recipes.length > 0 && (
        <>
          <div className="form-grid" style={{ marginTop: 12 }}>
            <Field label="UPI ID for the QR" required help={upiOk ? 'Customers pay to this UPI ID' : 'Format: name@bank, e.g. 9327382503@ybl'}>
              <input value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="9327382503@ybl" autoCapitalize="none" />
            </Field>
            <Field label="Payee name shown in UPI apps"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Quick notes for orders" help="One-tap notes at the counter and in Customer Mode, separated by commas">
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Less sweet, No sugar, Parcel" aria-label="Quick notes for orders" />
            </Field>
            <Field label="Instagram page" help={instaOk ? 'Paste your Instagram profile link or @name – customers see “Follow us on Instagram” after ordering' : 'Paste your profile link (instagram.com/…) or @name'}>
              <input value={insta} onChange={(e) => setInsta(e.target.value)} placeholder="@bowlsowl or instagram.com/bowlsowl" autoCapitalize="none" aria-label="Instagram page" />
            </Field>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={save} disabled={!upiOk || !instaOk}>Save</button>
            {saved && <span className="small" style={{ color: 'var(--green-700)' }}>{saved}</span>}
          </div>
        </>
      )}
      <p className="small muted" style={{ marginBottom: 0 }}>Set up: enter the same PIN on the counter phone and on your phone. Mark recipes <b>“Sell at the counter”</b> on your phone – the counter phone gets the menu automatically.</p>
    </div>
  );
}
