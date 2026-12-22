import { useEffect, useState } from 'react';
import { ApiError, api, ownerToken } from '../lib/api';
import type { ShopConfig } from '../shared/ordering';
import { Qr } from './Qr';
import { Wordmark } from './Icon';

/** The shop's QR link: customers open it on their own phone. */
export const shopLink = (code: string) => `${location.origin}/o/${code}`;

function useShop() {
  const [cfg, setCfg] = useState<ShopConfig | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { if (ownerToken.get()) api.shop().then(setCfg).catch((e: ApiError) => setErr(e.message)); }, []);
  return { cfg, setCfg, err, setErr };
}

/** Settings card: switch QR orders on/off, see the link, print the poster, replace the code. */
export function ScanToOrderCard() {
  const { cfg, setCfg, err, setErr } = useShop();
  const [busy, setBusy] = useState(false);
  if (!ownerToken.get()) return null;
  const run = async (f: () => Promise<ShopConfig>) => {
    setBusy(true);
    setErr('');
    try { setCfg(await f()); } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <div className="card" data-testid="scan-to-order">
      <h2 style={{ marginBottom: 6 }}>📱 Scan to order</h2>
      <p className="small muted" style={{ marginTop: 0 }}>Customers scan the QR at your shop and order on their own phone. Orders arrive in your Queue. Payments are never marked as received until you check them.</p>
      {err && <div className="alert error">{err}</div>}
      {!cfg && !err && <div className="small muted">Loading…</div>}
      {cfg && (
        <>
          <label className="switch-row">
            <input type="checkbox" checked={cfg.accepting} disabled={busy} onChange={(e) => run(() => api.setShopAccepting(e.target.checked))} aria-label="Accept QR orders" />
            <span><b>Accept QR orders</b><br /><span className="small muted">{cfg.accepting ? 'On – customers can order from their phones.' : 'Off – the QR shows “Please order at the counter”.'}</span></span>
          </label>
          <div className="kv" style={{ marginTop: 10 }}><span>Link</span><span className="v small" style={{ overflowWrap: 'anywhere' }}>{shopLink(cfg.code)}</span></div>
          <div className="row" style={{ marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
            <a className="btn primary" href="#/poster">🖨️ Print QR poster</a>
            <button className="btn ghost" disabled={busy} onClick={() => { if (confirm('Make a new QR code? Your old printed posters will stop working, and you will need to print the new one.')) run(api.newShopCode); }}>New QR code</button>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>Limits against fake orders: 2 unfinished orders per mobile number, and 6 orders per phone in 30 minutes. Use <b>New QR code</b> if a photo of your QR is misused.</p>
        </>
      )}
    </div>
  );
}

/** Printable poster for the counter / tables. */
export function ShopPoster({ instagram }: { instagram?: string }) {
  const { cfg, err } = useShop();
  if (!ownerToken.get()) return <div className="card empty">Log in with your PIN to print the poster.</div>;
  return (
    <>
      <div className="page-head no-print">
        <div><a className="btn ghost sm" href="#/settings">‹ Settings</a><h1>QR poster</h1></div>
        <button className="btn primary" onClick={() => window.print()} disabled={!cfg}>🖨️ Print</button>
      </div>
      {err && <div className="alert error">{err}</div>}
      {cfg && !cfg.accepting && <div className="alert warn no-print">QR orders are switched off. Turn on <b>Accept QR orders</b> in Settings before customers use this poster.</div>}
      {cfg && (
        <div className="shop-poster" data-testid="poster">
          <div style={{ display: 'flex', justifyContent: 'center' }}><Wordmark height={70} /></div>
          <h1>Scan to order</h1>
          <p className="muted">Order from your phone – no app needed</p>
          <div style={{ display: 'flex', justifyContent: 'center' }}><Qr text={shopLink(cfg.code)} size={300} label="QR code to order from your phone" /></div>
          <ol className="poster-steps">
            <li>Scan with your phone camera</li>
            <li>Choose your bowl</li>
            <li>Pay by UPI or at the counter</li>
          </ol>
          <p className="small muted">We'll call your order number when it's ready.</p>
          {instagram && <p>📸 Follow us on Instagram <b>@{instagram.replace(/^https:\/\/instagram\.com\//, '')}</b></p>}
        </div>
      )}
    </>
  );
}
