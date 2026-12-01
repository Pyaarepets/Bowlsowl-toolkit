import { useState } from 'react';
import type { AppData } from '../lib/useData';
import { Field } from './ui';
import { Qr } from './Qr';
import { Wordmark } from './Icon';
import { ApiError, api, ownerToken } from '../lib/api';
import { buildPublicMenu } from '../lib/menu';
import { publishNow, useMenuSyncState, ordersStore, type ServerState } from '../lib/ownerSync';
import { saveSettings } from '../db/repo';
import { isValidVpa } from '../shared/ordering';
import { fmtDateTime } from '../lib/csv';
import { PushCard } from './PushCard';

export function customerLink() {
  return `${location.origin}${location.pathname}#/order`;
}

function PinForm({ onDone }: { onDone?: () => void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      ownerToken.set((await api.login(pin)).token);
      onDone?.();
    } catch (x) {
      setErr((x as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="row" style={{ alignItems: 'flex-start' }}>
      <input type="password" inputMode="numeric" autoComplete="current-password" placeholder="Owner PIN" value={pin} onChange={(e) => setPin(e.target.value)} aria-label="Owner PIN" style={{ maxWidth: 180 }} />
      <button className="btn primary" disabled={busy || !pin}>{busy ? 'Checking…' : 'Unlock'}</button>
      {err && <div className="alert error" style={{ width: '100%', margin: 0 }}>{err}</div>}
    </form>
  );
}

/** Full-screen lock shown on the Bowl Sowl side until the owner enters the PIN on this device. */
export function OwnerLock() {
  return (
    <div className="home">
      <Wordmark height={100} />
      <div className="card" style={{ maxWidth: 380, width: '100%', marginTop: 16 }}>
        <h2 style={{ marginBottom: 6 }}>Owner login</h2>
        <p className="small muted" style={{ marginTop: 0 }}>Enter your Bowl Sowl PIN. You only need to do this once on each phone.</p>
        <PinForm />
      </div>
      <a href="#/" className="small" style={{ marginTop: 16 }}>‹ Back</a>
    </div>
  );
}

/** Connection + menu-sync status (compact on the Orders page, full in Settings). */
export function OnlineStatus({ data, server, compact }: { data: AppData; server: ServerState; compact?: boolean }) {
  const loggedIn = !!ownerToken.get();
  const sync = useMenuSyncState();
  const { menu, problems } = buildPublicMenu(data);
  const onMenu = menu.items.length;

  if (server === 'no-api')
    return (
      <div className="alert warn">
        <b>Online ordering isn't switched on for this site yet.</b> The site must be deployed from GitHub (not by uploading a zip) so the ordering server runs.
        See the setup steps in the README / chat, then set <code>ADMIN_PIN</code> in Netlify.
      </div>
    );
  if (server === 'not-configured')
    return (
      <div className="alert warn">
        <b>Almost there:</b> set your owner PIN in Netlify → <i>Site configuration → Environment variables</i> → add <code>ADMIN_PIN</code> (6+ digits) → then <i>Deploys → Trigger deploy</i>.
      </div>
    );
  if (server === 'offline' && !loggedIn) return <div className="alert warn">You're offline. Connect to the internet to see orders.</div>;
  if (!loggedIn)
    return (
      <div className="alert info">
        <div style={{ marginBottom: 8 }}><b>Log in to receive orders on this phone.</b></div>
        <PinForm />
      </div>
    );

  return (
    <div className={compact ? 'alert info' : ''} style={compact ? { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } : undefined}>
      <span>
        {data.settings.acceptingOrders === false ? '⏸ Ordering paused' : '🟢 Taking orders'} · Menu:{' '}
        <b>{onMenu} item{onMenu === 1 ? '' : 's'}</b>{' '}
        {sync.state === 'synced' ? <span className="muted">· published ✓</span>
          : sync.state === 'saving' || sync.state === 'pending' ? <span className="muted">· publishing…</span>
          : sync.state === 'error' ? <span style={{ color: 'var(--red)' }}>· not published: {sync.error}</span> : null}
      </span>
      {sync.state === 'error' && <button className="btn sm" onClick={() => publishNow(menu)}>Retry</button>}
      {onMenu === 0 && <span className="small">Turn on <b>“Show on customer menu”</b> in a recipe to add it.</span>}
      {problems.map((p) => <span key={p.recipeId} className="small" style={{ color: 'var(--amber)', width: '100%' }}>⚠ {p.name} {p.message}</span>)}
    </div>
  );
}

/** Settings card: business details, UPI, PIN login, customer link + QR. */
export function OnlineOrderingCard({ data, server }: { data: AppData; server: ServerState }) {
  const s = data.settings;
  const [upi, setUpi] = useState(s.upiId ?? '');
  const [name, setName] = useState(s.businessName ?? 'Bowl Sowl');
  const [msg, setMsg] = useState(s.menuMessage ?? '');
  const [saved, setSaved] = useState('');
  const [copied, setCopied] = useState(false);
  const loggedIn = !!ownerToken.get();
  const upiOk = isValidVpa(upi);
  const link = customerLink();

  const save = async () => {
    if (!upiOk) return;
    await saveSettings({ upiId: upi.trim(), businessName: name.trim() || 'Bowl Sowl', menuMessage: msg.trim() });
    setSaved('Saved ✓ – menu will update in a moment');
    setTimeout(() => setSaved(''), 3000);
  };

  return (
    <div className="card" style={{ gridColumn: '1 / -1' }}>
      <div className="card-head">
        <h2>Online ordering</h2>
        {loggedIn && <div className="actions"><button className="btn sm ghost" onClick={() => { ownerToken.clear(); ordersStore.set({ orders: [] }); }}>Log out this phone</button></div>}
      </div>
      <OnlineStatus data={data} server={server} />
      <PushCard />
      <div className="form-grid" style={{ marginTop: 12 }}>
        <Field label="UPI ID for payments" required help={upiOk ? 'Customers pay to this UPI ID' : 'Format: name@bank, e.g. 9327382503@ybl'}>
          <input value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="9327382503@ybl" autoCapitalize="none" />
        </Field>
        <Field label="Name shown to customers"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Message on menu (optional)" full><input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Open 7–11 am · Pickup from…" maxLength={200} /></Field>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={save} disabled={!upiOk}>Save</button>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={s.acceptingOrders !== false} onChange={(e) => saveSettings({ acceptingOrders: e.target.checked })} />
          Accepting orders now
        </label>
        {saved && <span className="small" style={{ color: 'var(--green-700)' }}>{saved}</span>}
      </div>
      <div className="section-title">Customer link</div>
      <div className="share-row">
        <Qr text={link} size={120} label="QR code for the customer menu" />
        <div style={{ minWidth: 0 }}>
          <code className="small" style={{ wordBreak: 'break-all' }}>{link}</code>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn sm" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* */ } }}>{copied ? '✓ Copied' : 'Copy link'}</button>
            <a className="btn sm" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Order healthy bowls from Bowl Sowl 🥣 ${link}`)}`}>Share on WhatsApp</a>
          </div>
          <p className="small muted">Print the QR for your stall – customers scan it to open the menu.</p>
        </div>
      </div>
      {loggedIn && ordersStore.get().lastFetch && <p className="small muted">Last checked for orders {fmtDateTime(ordersStore.get().lastFetch!)}</p>}
    </div>
  );
}
