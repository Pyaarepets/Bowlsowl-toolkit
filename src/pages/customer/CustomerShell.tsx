import { useEffect, useState, type ReactNode } from 'react';
import { Wordmark } from '../../components/Icon';
import { cart } from '../../lib/api';

export function useCart() {
  const [c, setC] = useState(cart.get());
  useEffect(() => {
    const on = () => setC(cart.get());
    window.addEventListener('bs-cart-change', on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener('bs-cart-change', on);
      window.removeEventListener('storage', on);
    };
  }, []);
  return [c, (next: Record<string, number>) => cart.set(next)] as const;
}

export function CustomerShell({ children, back }: { children: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="cust">
      <header className="cust-head">
        <div className="cust-head-inner">
          {back ? <a href={back.href} className="cust-back">‹ {back.label}</a> : <span className="cust-back" />}
          <a href="#/order" aria-label="Menu"><Wordmark height={46} /></a>
          <a href="#/order/my" className="cust-back" style={{ textAlign: 'right' }}>My orders</a>
        </div>
      </header>
      <main className="cust-main">{children}</main>
    </div>
  );
}
