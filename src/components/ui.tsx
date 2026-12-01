import { useEffect, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Decimal } from '../lib/decimal';

export function Field({ label, required, help, full, group, children }: { label: string; required?: boolean; help?: ReactNode; full?: boolean; group?: boolean; children: ReactNode }) {
  const Tag = group ? 'div' : 'label';
  return (
    <Tag className={'field' + (full ? ' full' : '')} role={group ? 'group' : undefined} aria-label={group ? label : undefined}>
      <span>
        {label}
        {required && <span className="req"> *</span>}
      </span>
      {children}
      {help && <small className="help">{help}</small>}
    </Tag>
  );
}

export function Errors({ errors }: { errors: string[] }) {
  if (!errors.length) return null;
  return (
    <div className="alert error" role="alert">
      <b>Please fix the following:</b>
      <ul>
        {errors.map((e, i) => (
          <li key={i}>{e}</li>
        ))}
      </ul>
    </div>
  );
}

export function Warnings({ items, title = 'Cost is incomplete' }: { items: string[]; title?: string }) {
  if (!items.length) return null;
  return (
    <div className="alert warn" role="status">
      <b>⚠ {title}</b>
      <ul>
        {items.map((e, i) => (
          <li key={i}>{e}</li>
        ))}
      </ul>
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', k);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={wide ? { maxWidth: 900 } : undefined}>
        <div className="modal-head">
          <h2>{title}</h2>
          <span className="spacer" />
          <button className="btn ghost icon" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Metric({ label, value, hint, accent }: { label: string; value: ReactNode; hint?: ReactNode; accent?: boolean }) {
  return (
    <div className={'metric' + (accent ? ' accent' : '')}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

/** Price change indicator: red ▲ for increase (cost up is bad), green ▼ for decrease. */
export function Change({ pct }: { pct: Decimal | null }) {
  if (!pct) return <span className="muted">—</span>;
  const v = pct.toDecimalPlaces(1);
  if (v.isZero()) return <span className="muted">0.0%</span>;
  return v.gt(0) ? <span className="up">▲ {v.toFixed(1)}%</span> : <span className="down">▼ {v.abs().toFixed(1)}%</span>;
}

export function MarginBadge({ margin }: { margin: Decimal | null }) {
  if (!margin) return <span className="badge">—</span>;
  const cls = margin.lt(40) ? 'red' : margin.lt(55) ? 'amber' : 'green';
  return <span className={'badge ' + cls}>{margin.toDecimalPlaces(1).toFixed(1)}%</span>;
}

/** Tiny line chart for price / cost history. */
export function Sparkline({ values, width = 220, height = 48 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return <span className="muted small">Not enough history yet</span>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 4;
  const pts = values.map((v, i) => [pad + (i * (width - 2 * pad)) / (values.length - 1), height - pad - ((v - min) / span) * (height - 2 * pad)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const last = pts[pts.length - 1];
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="trend">
      <path d={d} fill="none" stroke="#3a7357" strokeWidth="2" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="3.5" fill="#2f5d46" />
    </svg>
  );
}

export function NumInput(props: { value: string; onChange: (v: string) => void; placeholder?: string; min?: number; step?: string; 'aria-label'?: string; autoFocus?: boolean; disabled?: boolean }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      min={props.min ?? 0}
      step={props.step ?? 'any'}
      value={props.value}
      placeholder={props.placeholder}
      aria-label={props['aria-label']}
      autoFocus={props.autoFocus}
      disabled={props.disabled}
      onChange={(e) => props.onChange(e.target.value)}
      onWheel={(e) => (e.target as HTMLInputElement).blur()}
    />
  );
}
