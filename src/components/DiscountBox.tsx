import { useState } from 'react';
import { Decimal, money } from '../lib/decimal';
import { LATE_RUPEES_PER_MINUTE, discountTotal } from '../shared/ordering';

export interface DiscountValue { amount: string; note: string }
export const NO_DISCOUNT: DiscountValue = { amount: '', note: '' };

/**
 * "+ Discount" for staff: any amount in ₹, or "late by N minutes" (₹1 per minute), with a reason.
 * Shows subtotal → discount → final amount (exact decimals).
 */
export function DiscountBox({ subtotal, value, onChange, startOpen }: { subtotal: string; value: DiscountValue; onChange: (v: DiscountValue) => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(!!startOpen || !!value.amount);
  const [late, setLate] = useState('');
  const dc = discountTotal(subtotal, value.amount);
  const has = !('error' in dc) && dc.discount !== '0.00';
  if (!open)
    return <button type="button" className="btn ghost sm discount-add" onClick={() => setOpen(true)}>🏷️ + Discount</button>;
  const setLateMin = (m: string) => {
    const mins = m.replace(/\D/g, '').slice(0, 3);
    setLate(mins);
    onChange(mins && Number(mins) > 0 ? { amount: new Decimal(mins).mul(LATE_RUPEES_PER_MINUTE).toFixed(0), note: `Late ${Number(mins)} min` } : NO_DISCOUNT);
  };
  return (
    <div className="discount-box" data-testid="discount-box">
      <div className="discount-row">
        <label className="field">
          <span>Late by (minutes)</span>
          <input value={late} onChange={(e) => setLateMin(e.target.value)} inputMode="numeric" placeholder="e.g. 12" aria-label="Late by minutes" />
        </label>
        <span className="small muted">₹{LATE_RUPEES_PER_MINUTE} off per minute</span>
      </div>
      <div className="discount-row">
        <label className="field">
          <span>Discount ₹</span>
          <input value={value.amount} onChange={(e) => { setLate(''); onChange({ ...value, amount: e.target.value.replace(/[^\d.]/g, '') }); }} inputMode="decimal" placeholder="0" aria-label="Discount amount" />
        </label>
        <label className="field">
          <span>Reason (optional)</span>
          <input value={value.note} onChange={(e) => onChange({ ...value, note: e.target.value.slice(0, 60) })} placeholder="e.g. Regular customer" aria-label="Discount reason" />
        </label>
      </div>
      {'error' in dc && <div className="small" style={{ color: 'var(--red)' }}>{dc.error}</div>}
      <div className="kv"><span>Bill</span><span className="v">{money(new Decimal(subtotal))}</span></div>
      {has && <div className="kv discount-line"><span>Discount{value.note ? ` (${value.note})` : ''}</span><span className="v">− {money(new Decimal(dc.discount))}</span></div>}
      <div className="kv big"><span>Final amount</span><span className="v" aria-label="Final amount">{money(new Decimal('error' in dc ? subtotal : dc.total))}</span></div>
      <button type="button" className="btn ghost sm" onClick={() => { setLate(''); onChange(NO_DISCOUNT); setOpen(false); }}>{has ? 'Remove discount' : 'Cancel'}</button>
    </div>
  );
}
