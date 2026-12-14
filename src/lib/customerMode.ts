import { useSyncExternalStore } from 'react';

/**
 * Customer Mode: this phone shows only the self-order screen until the owner PIN is entered.
 * Remembered on the phone, so a refresh or reopening the app stays in Customer Mode.
 */
const KEY = 'bs-customer-mode';
const EVT = 'bs-customer-mode-change';

const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

export const customerMode = {
  get: read,
  start() {
    try { localStorage.setItem(KEY, '1'); } catch { /* private mode: lasts until reload */ }
    memo = true;
    window.dispatchEvent(new Event(EVT));
  },
  stop() {
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    memo = false;
    window.dispatchEvent(new Event(EVT));
  },
};

let memo = read();
export function useCustomerMode(): boolean {
  return useSyncExternalStore(
    (f) => { const h = () => { memo = read() || memo; f(); }; window.addEventListener(EVT, h); window.addEventListener('storage', h); return () => { window.removeEventListener(EVT, h); window.removeEventListener('storage', h); }; },
    () => memo,
  );
}
