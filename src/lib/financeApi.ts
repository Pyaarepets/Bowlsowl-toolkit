import { request } from './api';
import type { AccountsDoc, DayStats, FinanceSettings, RecurringDoc, Txn, TxnInput } from '../shared/finance';

export interface FinanceState {
  accounts: AccountsDoc;
  settings: FinanceSettings;
  recurring: RecurringDoc;
  today: string;
}

export const fin = {
  state: () => request<FinanceState>('GET', '/admin/finance/state'),
  allTxns: () => request<{ txns: Txn[] }>('GET', '/admin/finance/tx?all=1'),
  days: (from: string, to: string) => request<{ days: DayStats[] }>('GET', `/admin/finance/days?from=${from}&to=${to}`),
  addTxn: (t: Partial<TxnInput>) => request<{ txn: Txn }>('POST', '/admin/finance/tx', t),
  updateTxn: (id: string, t: Partial<TxnInput> & { updatedAt: number }) => request<{ txn: Txn }>('PUT', `/admin/finance/tx/${id}`, t),
  deleteTxn: (id: string) => request<{ ok: boolean }>('DELETE', `/admin/finance/tx/${id}`),
  saveAccounts: (doc: AccountsDoc) => request<AccountsDoc>('PUT', '/admin/finance/accounts', doc),
  saveSettings: (doc: FinanceSettings) => request<FinanceSettings>('PUT', '/admin/finance/settings', doc),
  saveRecurring: (doc: RecurringDoc) => request<RecurringDoc>('PUT', '/admin/finance/recurring', doc),
  linkPurchase: (purchaseId: string, body: { date: string; amount: string; accountId: string; status: 'paid' | 'pending'; category?: string; description?: string; vendor?: string }) =>
    request<{ txn: Txn }>('PUT', `/admin/finance/purchase-link/${encodeURIComponent(purchaseId)}`, body),
  unlinkPurchase: (purchaseId: string) => request<{ ok: boolean }>('DELETE', `/admin/finance/purchase-link/${encodeURIComponent(purchaseId)}`),
  uploadPhoto: (dataUrl: string) => request<{ id: string }>('POST', '/admin/finance/attachments', { dataUrl }),
  photo: (id: string) => request<{ dataUrl: string }>('GET', `/admin/finance/attachments/${id}`),
  rebuildStats: () => request<{ days: number }>('POST', '/admin/finance/rebuild-stats'),
  exportAll: () => request<{ app: string; entries: Record<string, unknown> }>('GET', '/admin/finance/export'),
  importAll: (data: unknown) => request<{ added: number; skipped: number }>('POST', '/admin/finance/import', data),
};

/** Shrink a photo on the phone to ≈150 KB JPEG before uploading. */
export async function compressPhoto(file: File, maxSide = 1280): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('Could not read this photo'));
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.72, 0.6, 0.5, 0.4, 0.3]) {
      const data = canvas.toDataURL('image/jpeg', q);
      if (data.length < 210_000) return data;
    }
    return canvas.toDataURL('image/jpeg', 0.25);
  } finally {
    URL.revokeObjectURL(url);
  }
}
