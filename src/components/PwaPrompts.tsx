import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useInstall } from '../lib/pwa';
import { Icon } from './Icon';

/** "New version available" banner – the app only reloads when you tap Update. */
export function UpdateBanner() {
  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      // check for a new version every hour while the app is open
      if (reg) setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    },
  });

  // "Later" only hides the message: a small button stays so the update can be done any time.
  const [later, setLater] = useState(false);

  // The "ready offline" note is informational: hide it by itself so it never blocks the counter.
  useEffect(() => {
    if (!offlineReady) return;
    const t = setTimeout(() => setOfflineReady(false), 4000);
    return () => clearTimeout(t);
  }, [offlineReady, setOfflineReady]);

  if (needRefresh && later)
    return <button className="update-pill" onClick={() => updateServiceWorker(true)}>⟳ Update ready</button>;
  if (needRefresh)
    return (
      <div className="toast" role="status">
        <span>A new version of Bowl Sowl is available.</span>
        <button className="btn sm" onClick={() => setLater(true)}>Later</button>
        <button className="btn sm primary" onClick={() => updateServiceWorker(true)}>Update</button>
      </div>
    );
  if (offlineReady)
    return (
      <div className="toast" role="status">
        <span>✓ Bowl Sowl is ready to work offline.</span>
        <button className="btn sm" onClick={() => setOfflineReady(false)}>OK</button>
      </div>
    );
  return null;
}

/** Install card for the Settings page (Android/desktop prompt, iPhone instructions). */
export function InstallCard() {
  const { installed, canPrompt, ios, install } = useInstall();
  const [done, setDone] = useState(false);
  return (
    <div className="card">
      <h2 style={{ marginBottom: 8 }}>Install on your phone</h2>
      {installed || done ? (
        <p className="small" style={{ margin: 0 }}>✓ Bowl Sowl is installed as an app on this device. It opens full-screen and works offline.</p>
      ) : canPrompt ? (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>Add Bowl Sowl to your home screen. It opens like a normal app, full-screen, and works without internet.</p>
          <button className="btn primary" onClick={async () => setDone(await install())}><Icon name="download" /> Install app</button>
        </>
      ) : ios ? (
        <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>Open this page in <b>Safari</b>.</li>
          <li>Tap the <b>Share</b> button (square with an arrow ↑).</li>
          <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
        </ol>
      ) : (
        <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>Open this page in <b>Chrome</b> on your phone.</li>
          <li>Tap the <b>⋮</b> menu → <b>Install app</b> (or <b>Add to Home screen</b>).</li>
        </ol>
      )}
      <p className="small muted" style={{ marginBottom: 0 }}>Log in with the owner PIN and your ingredients and recipes appear here automatically – every phone shares the same data.</p>
    </div>
  );
}
