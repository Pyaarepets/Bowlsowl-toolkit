import { useEffect, useMemo, useState } from 'react';
import { Modal, Field } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { fin, compressPhoto } from '../../lib/financeApi';
import type { FinanceCtx } from '../../lib/useFinance';
import { Decimal, money } from '../../lib/decimal';
import {
  categoriesFor, categoryOf, PAY_METHOD_LABEL, validateTxn,
  type Account, type PayMethod, type Txn, type TxnInput, type TxnType,
} from '../../shared/finance';
import type { ApiError } from '../../lib/api';

export const TYPE_LABEL: Record<TxnType, string> = {
  investment: 'Investment',
  withdrawal: 'Owner withdrawal',
  income: 'Other income',
  expense: 'Expense',
  refund: 'Refund',
  transfer: 'Transfer',
  adjustment: 'Adjustment',
};

export const inr = (v: Decimal | string) => {
  const d = typeof v === 'string' ? new Decimal(v) : v;
  return d.isNeg() && !d.isZero() ? '−' + money(d.abs()) : money(d);
};
export const fmtDay = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
export const monthLabel = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
export function shiftMonth(m: string, delta: number) {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1 + delta, 1)).toISOString().slice(0, 7);
}
export const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};

export function MonthNav({ month, setMonth, max }: { month: string; setMonth: (m: string) => void; max: string }) {
  return (
    <div className="row" style={{ marginBottom: 12 }}>
      <button className="btn sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
      <b style={{ minWidth: 140, textAlign: 'center' }}>{monthLabel(month)}</b>
      <button className="btn sm" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= max} aria-label="Next month">›</button>
    </div>
  );
}

/** Money in (+) or out (−) of a transaction, for display. */
export function signOf(t: Txn): 1 | -1 | 0 {
  if (t.type === 'transfer') return 0;
  if (t.type === 'expense' && t.status === 'pending') return 0;
  if (t.type === 'investment' || t.type === 'income') return 1;
  if (t.type === 'adjustment') return t.direction === 'out' ? -1 : 1;
  return -1;
}

export function TxnRows({ txns, accounts, onOpen, empty }: { txns: Txn[]; accounts: Account[]; onOpen: (t: Txn) => void; empty: string }) {
  const name = (id?: string) => accounts.find((a) => a.id === id)?.name ?? id ?? '';
  if (!txns.length) return <p className="muted small">{empty}</p>;
  return (
    <div className="fin-list">
      {txns.map((t) => {
        const s = signOf(t);
        return (
          <button key={t.id} className="fin-row" onClick={() => onOpen(t)}>
            <div className="fin-row-main">
              <b>{t.description || t.category}</b>
              <span className="small muted">
                {fmtDay(t.date)} · {t.type === 'transfer' ? `${name(t.accountId)} → ${name(t.toAccountId)}` : name(t.accountId)}
                {t.description && t.description !== t.category ? ` · ${t.category}` : ''}
                {t.vendor ? ` · ${t.vendor}` : ''}
                {t.investor ? ` · ${t.investor}` : ''}
                {t.orderId ? ` · ${t.orderId}` : ''}
                {t.source?.type === 'purchase' ? ' · from purchases' : ''}
                {t.attachmentId ? ' · 📎' : ''}
              </span>
            </div>
            <div className="fin-row-amt">
              <b className={s > 0 ? 'amt-in' : s < 0 ? 'amt-out' : 'muted'}>{s > 0 ? '+' : s < 0 ? '−' : ''}{inr(t.amount)}</b>
              {t.status === 'pending' && <span className="badge amber">To pay</span>}
            </div>
          </button>
        );
      })}
    </div>
  );
}

const DEFAULT_CATEGORY: Partial<Record<TxnType, string>> = {
  investment: 'Initial investment', withdrawal: 'Owner withdrawal', income: 'Other business income', expense: 'Ingredients', refund: 'Customer refund', transfer: 'Transfer', adjustment: 'Balance correction',
};

const LAST_KEY = 'bs-fin-last';
function lastUsed(): { accountId?: string; method?: PayMethod } {
  try { return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}'); } catch { return {}; }
}

/** Add / edit any finance entry. Expense entry is designed to take a few seconds. */
export function TxnModal({ ctx, type, existing, preset, onClose }: { ctx: FinanceCtx; type: TxnType; existing?: Txn; preset?: Partial<TxnInput>; onClose: () => void }) {
  const d = ctx.data!;
  const accounts = d.accounts.accounts.filter((a) => !a.archived || a.id === existing?.accountId || a.id === existing?.toAccountId);
  const cats = categoriesFor(type);
  const last = lastUsed();
  const [f, setF] = useState<Partial<TxnInput>>(() =>
    existing
      ? { ...existing }
      : {
          type,
          date: d.today,
          amount: '',
          category: DEFAULT_CATEGORY[type],
          accountId: (last.accountId && accounts.some((a) => a.id === last.accountId) ? last.accountId : type === 'investment' ? 'bank' : 'cash'),
          toAccountId: type === 'transfer' ? 'bank' : undefined,
          direction: type === 'adjustment' ? 'in' : undefined,
          status: type === 'expense' ? 'paid' : undefined,
          method: last.method,
          ...preset,
        },
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const set = (p: Partial<TxnInput>) => setF((x) => ({ ...x, ...p }));
  const groups = useMemo(() => Array.from(new Set(cats.map((c) => c.group))), [cats]);
  const cls = f.category ? categoryOf(type, f.category)?.cls : undefined;

  useEffect(() => {
    if (existing?.attachmentId) fin.photo(existing.attachmentId).then((r) => setPhoto(r.dataUrl)).catch(() => {});
  }, [existing?.attachmentId]);

  const save = async () => {
    setErr('');
    const errors = validateTxn({ ...f, type }, d.accounts.accounts);
    if (errors.length) return setErr(errors.join('. '));
    if (!existing && type === 'expense' && cls === 'direct') {
      const dup = d.txns.find((t) => t.type === 'expense' && t.date === f.date && new Decimal(t.amount).eq(new Decimal(String(f.amount).replace(/[,₹\s]/g, ''))) && categoryOf('expense', t.category)?.cls === 'direct');
      if (dup && !confirm(`An entry of ${inr(dup.amount)} for ${dup.category} on this date already exists${dup.source?.type === 'purchase' ? ' (from ingredient purchases)' : ''}. Add this one too?`)) return;
    }
    setBusy(true);
    try {
      let attachmentId = f.attachmentId;
      if (photo && photo.startsWith('data:') && !existing?.attachmentId) attachmentId = (await fin.uploadPhoto(photo)).id;
      const body = { ...f, type, attachmentId };
      const r = existing ? await fin.updateTxn(existing.id, { ...body, updatedAt: existing.updatedAt }) : await fin.addTxn(body);
      try { localStorage.setItem(LAST_KEY, JSON.stringify({ accountId: f.accountId, method: f.method })); } catch { /* ignore */ }
      ctx.upsertTxn(r.txn);
      onClose();
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!existing) return;
    if (!confirm(`Delete this ${TYPE_LABEL[type].toLowerCase()} of ${inr(existing.amount)}? A copy is kept in the history of changes.`)) return;
    setBusy(true);
    try {
      await fin.deleteTxn(existing.id);
      ctx.removeTxn(existing.id);
      onClose();
    } catch (e) {
      setErr((e as ApiError).message);
      setBusy(false);
    }
  };

  const markPaid = () => set({ status: 'paid', date: existing && existing.date < d.today ? d.today : f.date });

  return (
    <Modal
      title={`${existing ? 'Edit' : 'Add'} ${TYPE_LABEL[type].toLowerCase()}`}
      onClose={onClose}
      footer={
        <>
          {existing && <button className="btn danger" onClick={remove} disabled={busy} style={{ marginRight: 'auto' }}><Icon name="trash" size={15} /> Delete</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      {existing?.source?.type === 'purchase' && <div className="alert info">This entry comes from an ingredient purchase. Changing the amount here doesn't change the purchase.</div>}
      <label className="field">
        <span>Amount</span>
        <div className="input-prefix fin-amount"><b>₹</b><input inputMode="decimal" value={f.amount ?? ''} onChange={(e) => set({ amount: e.target.value })} placeholder="0" autoFocus={!existing} aria-label="Amount" /></div>
      </label>

      {cats.length > 1 && (
        <div className="field" style={{ marginTop: 10 }}>
          <span>Category</span>
          {groups.map((g) => (
            <div key={g} style={{ marginTop: 4 }}>
              {groups.length > 1 && <div className="small muted" style={{ margin: '4px 0 2px' }}>{g}</div>}
              <div className="chip-set">
                {cats.filter((c) => c.group === g).map((c) => (
                  <button key={c.name} type="button" className={'chip-opt' + (f.category === c.name ? ' on' : '')} onClick={() => set({ category: c.name })}>{c.name}</button>
                ))}
              </div>
            </div>
          ))}
          {cls === 'direct' && <small className="help">Direct costs reduce your cash. Your profit uses the recipe cost of bowls sold, so these are not counted twice.</small>}
          {cls === 'capex' && <small className="help">Equipment and furniture are assets – tracked separately, not as monthly running costs.</small>}
          {cls === 'financing_out' && <small className="help">Repaying a loan's principal reduces cash but is not an expense.</small>}
          {cls === 'financing_in' && <small className="help">A loan is money you must repay – it is not income.</small>}
        </div>
      )}

      <div className="form-grid" style={{ marginTop: 10 }}>
        <Field label="Date"><input type="date" value={f.date ?? ''} onChange={(e) => set({ date: e.target.value })} /></Field>
        {type === 'adjustment' && (
          <Field label="Adjustment">
            <div className="seg"><button type="button" className={f.direction === 'in' ? 'on' : ''} onClick={() => set({ direction: 'in' })}>Add money</button><button type="button" className={f.direction === 'out' ? 'on' : ''} onClick={() => set({ direction: 'out' })}>Remove money</button></div>
          </Field>
        )}
        <Field label={type === 'transfer' ? 'From account' : type === 'investment' || type === 'income' ? 'Paid into' : type === 'adjustment' ? 'Account' : 'Paid from'}>
          <select value={f.accountId} onChange={(e) => set({ accountId: e.target.value })}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        {type === 'transfer' && (
          <Field label="To account">
            <select value={f.toAccountId} onChange={(e) => set({ toAccountId: e.target.value })}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        )}
        {type === 'expense' && (
          <Field label="Status">
            <div className="seg"><button type="button" className={f.status !== 'pending' ? 'on' : ''} onClick={() => set({ status: 'paid' })}>Paid</button><button type="button" className={f.status === 'pending' ? 'on' : ''} onClick={() => set({ status: 'pending' })}>To pay later</button></div>
          </Field>
        )}
        {(type === 'expense' || type === 'investment' || type === 'income' || type === 'withdrawal') && (
          <Field label="Payment method">
            <select value={f.method ?? ''} onChange={(e) => set({ method: (e.target.value || undefined) as PayMethod | undefined })}>
              <option value="">—</option>
              {(Object.keys(PAY_METHOD_LABEL) as PayMethod[]).map((m) => <option key={m} value={m}>{PAY_METHOD_LABEL[m]}</option>)}
            </select>
          </Field>
        )}
        <Field label={type === 'expense' ? 'What was it? (optional)' : 'Description (optional)'}><input value={f.description ?? ''} onChange={(e) => set({ description: e.target.value })} placeholder={type === 'expense' ? 'e.g. December rent' : ''} maxLength={120} /></Field>
        {type === 'expense' && <Field label="Vendor (optional)"><input value={f.vendor ?? ''} onChange={(e) => set({ vendor: e.target.value })} maxLength={80} /></Field>}
        {(type === 'investment' || type === 'withdrawal') && <Field label="Investor / partner"><input value={f.investor ?? ''} onChange={(e) => set({ investor: e.target.value })} maxLength={60} /></Field>}
        {type === 'income' && <Field label="Reference (optional)"><input value={f.reference ?? ''} onChange={(e) => set({ reference: e.target.value })} maxLength={60} /></Field>}
        {type === 'refund' && <Field label="Order number (optional)"><input value={f.orderId ?? ''} onChange={(e) => set({ orderId: e.target.value.toUpperCase() })} placeholder="BS-261201-K7Q2" maxLength={20} /></Field>}
        <Field label={type === 'adjustment' ? 'Reason (required)' : 'Notes (optional)'} full><input value={f.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} maxLength={500} /></Field>
      </div>

      {type === 'expense' && (
        <div style={{ marginTop: 10 }}>
          {photo ? (
            <div className="row"><img src={photo} alt="Receipt" style={{ maxHeight: 120, borderRadius: 8, border: '1px solid var(--line)' }} />{!existing?.attachmentId && <button className="btn sm ghost" onClick={() => setPhoto(null)}>Remove photo</button>}</div>
          ) : !existing?.attachmentId ? (
            <label className="btn sm"><Icon name="camera" size={15} /> Add receipt photo (optional)<input type="file" accept="image/*" capture="environment" hidden onChange={async (e) => { const file = e.target.files?.[0]; if (file) { try { setPhoto(await compressPhoto(file)); } catch (x) { setErr((x as Error).message); } } e.target.value = ''; }} /></label>
          ) : null}
        </div>
      )}
      {existing?.status === 'pending' && f.status === 'pending' && <button className="btn sm" style={{ marginTop: 10 }} onClick={markPaid}>Mark as paid today</button>}
      {err && <div className="alert error" style={{ marginTop: 12, marginBottom: 0 }}>{err}</div>}
    </Modal>
  );
}
