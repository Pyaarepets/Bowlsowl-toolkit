/**
 * "Pay with PhonePe / Google Pay / …" links for a UPI payment (upi://pay?…).
 * Android: an intent for exactly that app, so it opens even when another app (e.g. WhatsApp) is the
 * phone's default for UPI. iPhone: each app's own link. "Other UPI app" uses the plain upi:// link.
 * Tested on the shop's BharatPe ID with the ₹1 test page (PhonePe and Google Pay opened with the amount).
 */
export interface UpiApp { id: string; name: string; href: string }

const APPS = [
  { id: 'phonepe', name: 'PhonePe', pkg: 'com.phonepe.app', ios: 'phonepe://pay?' },
  { id: 'gpay', name: 'Google Pay', pkg: 'com.google.android.apps.nbu.paisa.user', ios: 'gpay://upi/pay?' },
  { id: 'paytm', name: 'Paytm', pkg: 'net.one97.paytm', ios: 'paytmmp://pay?' },
  { id: 'bhim', name: 'BHIM', pkg: 'in.org.npci.upiapp', ios: 'bhim://upi/pay?' },
];

export function upiApps(upiUri: string, orderId: string, android: boolean): UpiApp[] {
  const q = upiUri.replace(/^upi:\/\/pay\?/, '');
  const tr = `&tr=${orderId.replace(/[^A-Za-z0-9]/g, '')}`; // order reference (as in the tested link)
  return [
    ...APPS.map((a) => ({ id: a.id, name: a.name, href: android ? `intent://pay?${q}${tr}#Intent;scheme=upi;package=${a.pkg};end` : `${a.ios}${q}` })),
    { id: 'other', name: 'Other UPI app', href: `upi://pay?${q}${tr}` },
  ];
}

export const isAndroid = () => /Android/i.test(navigator.userAgent);
