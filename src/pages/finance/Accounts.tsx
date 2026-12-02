import { useEffect, useState } from 'react';
import type { FinanceCtx } from '../../lib/useFinance';
import { Field, Modal } from '../../components/ui';
import { ACCOUNT_TYPE_LABEL, type Account, type AccountType } from '../../shared/finance';
import { fin } from '../../lib/financeApi';
import { request, type ApiError } from '../../lib/api';
import { inr, fmtDay } from './parts';
import { ZERO } from '../../lib/decimal';

function AccountModal({ ctx, acc, onClose }: { ctx: FinanceCtx; acc?: Account; onClose: () => void }) {
  const d = ctx.data!;
  const [f, setF] = useState<Account>(acc ?? { id: 'acc-' + Date.now().toString(36), name: '', type: 'bank', openingBalance: '0', createdAt: Date.now() });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      const list = acc ? d.accounts.accounts.map((a) => (a.id === acc.id ? f : a)) : [...d.accounts.accounts, f];
      ctx.patch({ accounts: await fin.saveAccounts({ version: d.accounts.version, accounts: list }) });
      onClose();
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };
  const inUse = acc && (acc.id === d.settings.cashSalesAccountId || acc.id === d.settings.upiSalesAccountId);
  return (
    <Modal title={acc ? `Edit ${acc.name}` : 'Add account'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
      <div className="form-grid">
        <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Kotak bank" /></Field>
        <Field label="Type"><select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as AccountType })} disabled={!!acc}>{(Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_LABEL[t]}</option>)}</select></Field>
        <Field label={`Opening balance on ${fmtDay(d.settings.startDate)}`} help="The money in this account when you started keeping books in Bowl Sowl.">
          <div className="input-prefix"><b>₹</b><input inputMode="decimal" value={f.openingBalance} onChange={(e) => setF({ ...f, openingBalance: e.target.value })} /></div>
        </Field>
      </div>
      {acc && (
        <label className="row" style={{ gap: 6, marginTop: 10 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={!!f.archived} disabled={inUse} onChange={(e) => setF({ ...f, archived: e.target.checked })} />
          Archive (hide from new entries; history stays){inUse ? ' – receives counter sales, change that first' : ''}
        </label>
      )}
      {err && <div className="alert error" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

interface AuditItem { id: string; at: number; action: 'update' | 'delete'; before: { category: string; amount: string; date: string }; after?: { category: string; amount: string; date: string } }

export default function Accounts({ ctx }: { ctx: FinanceCtx }) {
  const d = ctx.data!;
  const [edit, setEdit] = useState<Account | 'new' | null>(null);
  const [s, setS] = useState(d.settings);
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [audit, setAudit] = useState<AuditItem[]>([]);
  useEffect(() => setS(d.settings), [d.settings]);
  useEffect(() => {
    request<{ items: AuditItem[] }>('GET', `/admin/finance/audit?month=${d.today.slice(0, 7)}`).then((r) => setAudit(r.items)).catch(() => {});
  }, [d.today, d.txns.length]);
  const accounts = d.accounts.accounts;
  const total = accounts.filter((a) => !a.archived).reduce((a, x) => a.add(ctx.balances.get(x.id) ?? ZERO), ZERO);

  const saveSettings = async () => {
    try {
      ctx.patch({ settings: await fin.saveSettings(s) });
      ctx.reload();
      setMsg({ kind: 'info', text: 'Saved ✓' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as ApiError).message });
    }
  };

  return (
    <>
      <div className="card">
        <div className="card-head"><h2>Accounts</h2><div className="actions"><button className="btn sm" onClick={() => setEdit('new')}>+ Add account</button></div></div>
        <div className="fin-list">
          {accounts.map((a) => (
            <button key={a.id} className="fin-row" onClick={() => setEdit(a)}>
              <div className="fin-row-main"><b>{a.name}{a.archived ? ' (archived)' : ''}</b><span className="small muted">{ACCOUNT_TYPE_LABEL[a.type]} · opening {inr(a.openingBalance)}</span></div>
              <div className="fin-row-amt"><b>{inr(ctx.balances.get(a.id) ?? ZERO)}</b></div>
            </button>
          ))}
        </div>
        <div className="kv big"><span>Total in all accounts</span><span className="v">{inr(total)}</span></div>
        <p className="small muted" style={{ marginBottom: 0 }}>Balances are what Bowl Sowl expects from everything recorded. There is no bank connection – you'll compare them with your real cash, PhonePe and bank balance in Reconciliation (next update).</p>
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <h2 style={{ marginBottom: 8 }}>Books settings</h2>
        <div className="form-grid">
          <Field label="Books start date" help="Counter sales from this date onward are included. Set opening balances for this date."><input type="date" value={s.startDate} onChange={(e) => setS({ ...s, startDate: e.target.value })} /></Field>
          <Field label="Cash sales go to"><select value={s.cashSalesAccountId} onChange={(e) => setS({ ...s, cashSalesAccountId: e.target.value })}>{accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <Field label="UPI sales go to" help="UPI / PhonePe, or straight to your bank account if you prefer."><select value={s.upiSalesAccountId} onChange={(e) => setS({ ...s, upiSalesAccountId: e.target.value })}>{accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn primary" onClick={saveSettings}>Save</button>
          <button className="btn ghost sm" onClick={async () => { try { const r = await fin.rebuildStats(); ctx.reload(); setMsg({ kind: 'info', text: `Sales totals recalculated from orders (${r.days} days).` }); } catch (e) { setMsg({ kind: 'error', text: (e as ApiError).message }); } }}>Recalculate sales totals</button>
        </div>
        {msg && <div className={'alert ' + msg.kind} style={{ marginTop: 10, marginBottom: 0 }}>{msg.text}</div>}
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <h2 style={{ marginBottom: 8 }}>History of changes (this month)</h2>
        {!audit.length ? <p className="muted small" style={{ margin: 0 }}>No entries have been edited or deleted this month.</p> : (
          <div className="fin-list">
            {audit.slice(0, 30).map((a) => (
              <div key={a.id} className="fin-row" style={{ cursor: 'default' }}>
                <div className="fin-row-main">
                  <b>{a.action === 'delete' ? 'Deleted' : 'Edited'}: {a.before.category}</b>
                  <span className="small muted">{new Date(a.at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · was {inr(a.before.amount)} on {fmtDay(a.before.date)}{a.after ? ` → now ${inr(a.after.amount)} on ${fmtDay(a.after.date)}` : ''}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {edit && <AccountModal ctx={ctx} acc={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </>
  );
}
