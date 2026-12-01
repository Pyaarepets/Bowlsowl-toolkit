// Browser check for push notifications: the service worker shows a notification for a pushed
// order message, and the owner UI offers "Turn on order notifications". Run against serve:local.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.APP_URL ?? 'http://localhost:8888/';
const PIN = process.env.ADMIN_PIN ?? '246810';
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('✓ ' + m); };
// 'chromium' channel = new headless mode, which supports notification permission like a real browser.
const browser = await chromium.launch({ channel: 'chromium' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.grantPermissions(['notifications'], { origin: new URL(BASE).origin });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(BASE + '#/sales');
await page.getByLabel('Owner PIN').fill(PIN);
await page.getByRole('button', { name: 'Unlock' }).click();
await page.getByRole('heading', { name: 'Sales & customers' }).waitFor();
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload(); // make sure the page is controlled by the service worker
await page.getByRole('button', { name: '🔔 Turn on order notifications' }).waitFor({ timeout: 10000 });
ok(true, 'Sales page offers "Turn on order notifications" when they are off');

// Try a real subscription (needs the browser's push service; may be unreachable in a sandbox).
await page.getByRole('button', { name: '🔔 Turn on order notifications' }).click();
const outcome = await Promise.race([
  page.getByText('Notifications turned on ✓').waitFor({ timeout: 20000 }).then(() => 'on'),
  page.locator('.alert.error').waitFor({ timeout: 20000 }).then(async () => 'error: ' + (await page.locator('.alert.error').innerText())),
]).catch(() => 'no result');
console.log('  real subscribe →', outcome);
if (outcome === 'on') {
  const st = await page.request.get(BASE + 'api/admin/push/status', { headers: { authorization: 'Bearer ' + (await page.evaluate(() => localStorage.getItem('bs-owner-token'))) } });
  ok((await st.json()).devices === 1, 'phone subscription saved on the server');
}

// Deliver a push message straight to the service worker (what the push service would do).
const cdp = await ctx.newCDPSession(page);
await cdp.send('ServiceWorker.enable');
const regId = await new Promise((resolve) => {
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    const r = registrations.find((x) => !x.isDeleted && x.scopeURL.startsWith(new URL(BASE).origin));
    if (r) resolve(r.registrationId);
  });
});
await cdp.send('ServiceWorker.deliverPushMessage', {
  origin: new URL(BASE).origin,
  registrationId: regId,
  data: JSON.stringify({ title: '🥣 New order ₹317 – Riya', body: '2× Classic PB Overnight Oats\nWaiting for payment · BS-261201-ABCD', tag: 'BS-261201-ABCD', url: '#/sales' }),
});
let shown = [];
for (let i = 0; i < 20 && !shown.length; i++) {
  await page.waitForTimeout(250);
  shown = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, icon: n.icon, badge: n.badge, data: n.data })));
}
ok(shown.length === 1, 'service worker shows a notification for a pushed order');
ok(shown[0].title === '🥣 New order ₹317 – Riya' && shown[0].body.includes('2× Classic PB'), `notification text: "${shown[0]?.title}"`);
ok(shown[0].tag === 'BS-261201-ABCD' && shown[0].data.url.endsWith('#/sales'), 'tapping it opens the Sales page');
ok(shown[0].icon.endsWith('icons/icon-192.png') && shown[0].badge.endsWith('icons/badge-96.png'), 'uses the Bowl Sowl icon + status-bar badge');
for (const f of ['icons/icon-192.png', 'icons/badge-96.png', 'push-sw.js']) ok((await page.request.get(BASE + f)).ok(), `${f} is served`);

// A second push for the same order replaces (not duplicates) the notification.
await cdp.send('ServiceWorker.deliverPushMessage', {
  origin: new URL(BASE).origin, registrationId: regId,
  data: JSON.stringify({ title: '💰 Payment to verify ₹317 – Riya', body: 'UTR 412356789012', tag: 'BS-261201-ABCD', url: '#/sales' }),
});
await page.waitForTimeout(800);
shown = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.title));
ok(shown.length === 1 && shown[0].startsWith('💰 Payment to verify'), 'payment update replaces the order notification');

ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log('\nPush notification checks passed.');
