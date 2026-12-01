import { useEffect, useState } from 'react';
import { disablePush, enablePush, pushState, sendTestPush, type PushState } from '../lib/push';
import { ownerToken } from '../lib/api';

/** Turn on/off new-order notifications for this phone. `compact` = banner on the Orders page (only when off). */
export function PushCard({ compact }: { compact?: boolean }) {
  const [state, setState] = useState<PushState | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const loggedIn = !!ownerToken.get();

  useEffect(() => {
    if (loggedIn) pushState().then(setState);
  }, [loggedIn]);
  if (!loggedIn || state === 'loading') return null;
  if (compact && (state === 'on' || state === 'unsupported')) return null;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'info', text: ok });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setState(await pushState());
      setBusy(false);
    }
  };

  const body = (
    <>
      {state === 'on' && <p className="small" style={{ margin: '0 0 8px' }}>🔔 <b>On.</b> This phone gets an alert for every new order and payment to verify – even when the app is closed.</p>}
      {state === 'off' && <p className="small" style={{ margin: '0 0 8px' }}>Get an alert on this phone the moment a customer orders or pays – even when the app is closed.</p>}
      {state === 'denied' && <p className="small" style={{ margin: '0 0 8px', color: 'var(--red)' }}>Notifications are blocked for this site. Open your browser's site settings (🔒 next to the address) → Notifications → Allow, then reload.</p>}
      {state === 'ios-install' && <p className="small" style={{ margin: '0 0 8px' }}>On iPhone, notifications only work from the installed app: tap <b>Share ↑ → Add to Home Screen</b>, open Bowl Sowl from the new icon, then turn notifications on here.</p>}
      {state === 'unsupported' && <p className="small" style={{ margin: '0 0 8px' }}>This browser can't receive notifications. On Android use Chrome; on iPhone use Safari and add the app to your Home Screen.</p>}
      <div className="row">
        {state === 'off' && <button className="btn primary" disabled={busy} onClick={() => run(enablePush, 'Notifications turned on ✓ – send a test to check.')}>🔔 Turn on order notifications</button>}
        {state === 'on' && (
          <>
            <button className="btn" disabled={busy} onClick={() => run(async () => { const r = await sendTestPush(); if (!r.sent) throw new Error('Test could not be delivered. Turn notifications off and on again.'); }, 'Test sent – it should appear in a few seconds.')}>Send test</button>
            <button className="btn ghost" disabled={busy} onClick={() => run(disablePush, 'Notifications turned off for this phone.')}>Turn off</button>
          </>
        )}
      </div>
      {msg && <div className={'alert ' + msg.kind} style={{ margin: '8px 0 0' }}>{msg.text}</div>}
    </>
  );

  if (compact) return <div className="alert info">{body}</div>;
  return (
    <div style={{ marginTop: 14 }}>
      <div className="section-title">Order notifications on this phone</div>
      {body}
    </div>
  );
}
