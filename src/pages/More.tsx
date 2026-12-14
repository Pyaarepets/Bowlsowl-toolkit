import { Icon } from '../components/Icon';
import { ownerToken } from '../lib/api';
import { customerMode } from '../lib/customerMode';

/** "More" menu: Finance and Settings (keeps the bottom bar clean). */
export default function More() {
  const items = [
    { href: '#/finance/overview', icon: 'reports', title: 'Finance', text: 'Money in & out, expenses, investment, cashbook, accounts' },
    { href: '#/settings', icon: 'settings', title: 'Settings', text: 'Counter orders, UPI, notifications, backup, costing method' },
    { href: '#/reports', icon: 'download', title: 'Costing reports', text: 'Recipe cost sheets and CSV exports' },
  ];
  return (
    <>
      <div className="page-head"><div><h1>More</h1></div></div>
      {ownerToken.get() && (
        <div className="card" style={{ marginBottom: 14 }}>
          <h2 style={{ marginTop: 0 }}>🧾 Customer Mode</h2>
          <p className="small" style={{ marginTop: 4 }}>Hand this phone to a customer (or put it on a stand). They see only the menu, choose, add notes and pay by UPI or cash at the counter. Orders arrive in your <a href="#/queue">Queue</a>. Sales, costs and settings stay hidden – leaving needs the owner PIN (🔒 at the top).</p>
          <p className="small muted">Tip: lock the phone to this app too – iPhone: Settings → Accessibility → Guided Access (triple-click the side button). Android: Settings → Security → App pinning.</p>
          <button className="btn primary" onClick={() => { if (confirm('Start Customer Mode on this phone? You will need the owner PIN to leave it.')) customerMode.start(); }}>Start Customer Mode</button>
        </div>
      )}
      <div className="more-list">
        {items.map((i) => (
          <a key={i.href} href={i.href} className="more-item">
            <span className="more-icon"><Icon name={i.icon} size={22} /></span>
            <span><b>{i.title}</b><span className="small muted">{i.text}</span></span>
            <span className="more-arrow">›</span>
          </a>
        ))}
      </div>
    </>
  );
}
