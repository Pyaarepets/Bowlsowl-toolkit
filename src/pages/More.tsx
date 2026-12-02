import { Icon } from '../components/Icon';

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
