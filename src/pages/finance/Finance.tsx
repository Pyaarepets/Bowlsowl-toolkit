import { useState } from 'react';
import type { AppData } from '../../lib/useData';
import { useFinance } from '../../lib/useFinance';
import { ownerToken } from '../../lib/api';
import { go } from '../../lib/route';
import { OnlineStatus } from '../../components/OnlineOrdering';
import type { ServerState } from '../../lib/ownerSync';
import Overview from './Overview';
import Income from './Income';
import Expenses from './Expenses';
import Investments from './Investments';
import Cashbook from './Cashbook';
import Accounts from './Accounts';

const TABS = [
  ['overview', 'Overview'],
  ['income', 'Income'],
  ['expenses', 'Expenses'],
  ['investments', 'Investments'],
  ['cashbook', 'Cashbook'],
  ['accounts', 'Accounts'],
] as const;

export type FinTab = (typeof TABS)[number][0];

export default function Finance({ tab, data, server }: { tab?: string; data: AppData; server: ServerState }) {
  const ctx = useFinance();
  const [, force] = useState(0);
  const active = (TABS.find((t) => t[0] === tab)?.[0] ?? 'overview') as FinTab;

  if (!ownerToken.get())
    return (
      <>
        <div className="page-head"><div><h1>Finance</h1></div></div>
        <OnlineStatus data={data} server={server} />
      </>
    );

  return (
    <>
      <div className="page-head" style={{ marginBottom: 8 }}>
        <div>
          <h1>Finance</h1>
          <div className="sub">Shared by both phones · {ctx.loading ? 'updating…' : 'up to date'}</div>
        </div>
        <div className="actions"><button className="btn sm" onClick={() => { ctx.reload(); force((n) => n + 1); }} disabled={ctx.loading}>↻ Refresh</button></div>
      </div>
      <div className="cat-chips fin-tabs" role="tablist" aria-label="Finance sections">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={active === k} className={active === k ? 'on' : ''} onClick={() => go('finance/' + k)}>{label}</button>
        ))}
      </div>
      {ctx.offline && <div className="alert warn">You're offline – showing the last saved figures (read-only).</div>}
      {ctx.error && !ctx.offline && <div className="alert error">{ctx.error} <button className="btn sm" onClick={ctx.reload}>Try again</button></div>}
      {!ctx.data ? (
        <div className="empty">{ctx.loading ? 'Loading your books…' : 'No finance data yet.'}</div>
      ) : (
        <>
          {active === 'overview' && <Overview ctx={ctx} />}
          {active === 'income' && <Income ctx={ctx} />}
          {active === 'expenses' && <Expenses ctx={ctx} app={data} />}
          {active === 'investments' && <Investments ctx={ctx} />}
          {active === 'cashbook' && <Cashbook ctx={ctx} />}
          {active === 'accounts' && <Accounts ctx={ctx} />}
        </>
      )}
    </>
  );
}
