import { ApiError, ownerToken } from './api';
import { isIOS, isStandalone } from './pwa';

/** Owner-side Web Push: subscribe this phone to new-order notifications. */

export type PushState =
  | 'unsupported' // browser has no push support
  | 'ios-install' // iPhone/iPad: must be added to Home Screen first
  | 'denied' // user blocked notifications
  | 'off'
  | 'on';

function supported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function authed<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken.get() ?? ''}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || 'Something went wrong', res.status, data.code);
  return data as T;
}

function urlBase64ToUint8Array(base64: string) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registration() {
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('The app is still installing – reload the page and try again.')), 8000)),
  ]);
  return reg;
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported';
  if (isIOS() && !isStandalone()) return 'ios-install';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await registration();
    const sub = await reg.pushManager.getSubscription();
    if (!sub || Notification.permission !== 'granted') return 'off';
    const st = await authed<{ subscribed: boolean }>('GET', `/admin/push/status?endpoint=${encodeURIComponent(sub.endpoint)}`);
    return st.subscribed ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const model = /Android [\d.]+; ([^;)]+)/.exec(ua)?.[1] ?? (/iPhone|iPad/.test(ua) ? (ua.includes('iPad') ? 'iPad' : 'iPhone') : 'Computer');
  return model.replace(/Build.*$/, '').trim();
}

export async function enablePush(): Promise<void> {
  if (!supported()) throw new Error('This browser does not support notifications. On Android use Chrome; on iPhone add the app to your Home Screen.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed. Allow them in your phone settings for this site and try again.');
  const reg = await registration();
  const { publicKey } = await (await fetch('/api/push/key')).json();
  let sub = await reg.pushManager.getSubscription();
  // If the server's key changed, the old subscription can't receive our pushes.
  if (sub) {
    const current = sub.options?.applicationServerKey;
    const want = urlBase64ToUint8Array(publicKey);
    const same = current && new Uint8Array(current).every((b, i) => b === want[i]) && new Uint8Array(current).length === want.length;
    if (!same) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
    } catch (e) {
      throw new Error(
        "Couldn't connect to your phone's notification service. Open Bowl Sowl in Chrome (not inside WhatsApp/Instagram), check you're online, then try again. (" +
          (e as Error).message + ')',
      );
    }
  }
  await authed('POST', '/admin/push/subscribe', { subscription: sub.toJSON(), label: deviceLabel() });
}

export async function disablePush(): Promise<void> {
  if (!supported()) return;
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await authed('POST', '/admin/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  }
}

export async function sendTestPush(): Promise<{ sent: number; failed: number; removed: number }> {
  return authed('POST', '/admin/push/test');
}
