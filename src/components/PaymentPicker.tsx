import { useEffect, useState } from 'react';
import { ownerToken } from '../lib/api';
import { fin } from '../lib/financeApi';
import { lastPayChoice, type PayChoice } from '../lib/purchasePay';
import type { Account } from '../shared/finance';
import type { PurchasePayment } from '../types';

function cachedAccounts(): Account[] | null {
  try { return JSON.parse(localStorage.getItem('bs-finance-cache') ?? 'null')?.accounts?.accounts ?? null; } catch { return null; }
}

const encode = (c: PayChoice) => (!c ? 'later' : c.status === 'skipped' ? 'skipped' : `${c.status}:${c.accountId}`);
const decode = (v: string): PayChoice => {
  if (v === 'later') return null;
  if (v === 'skipped') return { status: 'skipped' };
  const [status, accountId] = v.split(':');
  return { status: status as 'paid' | 'pending', accountId };
};

/** "How was this purchase paid?" – records it in the Finance cashbook (only when this phone is logged in). */
export function PaymentPicker({ current, editing, onChange }: { current?: PurchasePayment; editing?: boolean; onChange: (c: PayChoice) => void }) {
  const [accounts, setAccounts] = useState<Account[] | null>(cachedAccounts);
  const loggedIn = !!ownerToken.get();
  const initial: PayChoice = current
    ? current.status === 'skipped' ? { status: 'skipped' } : { status: current.status, accountId: current.accountId ?? 'cash' }
    : editing ? null : lastPayChoice() ?? { status: 'paid', accountId: 'cash' };
  const [value, setValue] = useState(encode(initial));
  useEffect(() => {
    if (loggedIn && !accounts) fin.state().then((s) => setAccounts(s.accounts.accounts)).catch(() => {});
  }, [loggedIn, accounts]);
  // Only report a choice when the picker is actually shown (logged in, accounts known) – otherwise nothing is recorded.
  const shown = loggedIn && !!accounts;
  useEffect(() => onChange(shown ? decode(value) : null), [value, shown]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return null;
  const active = accounts!.filter((a) => !a.archived);
  return (
    <label className="field" style={{ marginTop: 10 }}>
      <span>Payment (Finance cashbook)</span>
      <select value={value} onChange={(e) => setValue(e.target.value)} aria-label="Purchase payment">
        {active.map((a) => <option key={a.id} value={`paid:${a.id}`}>Paid from {a.name}</option>)}
        {active.map((a) => <option key={'p' + a.id} value={`pending:${a.id}`}>To pay later (from {a.name})</option>)}
        <option value="skipped">Not tracked in the books</option>
        <option value="later">Decide later</option>
      </select>
      <small className="help">Recorded once as an expense in the cashbook – never counted twice.</small>
    </label>
  );
}
