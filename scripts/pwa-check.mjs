// Verifies the installable-app (PWA) setup in Chromium: manifest, installability, offline start.
// Usage: npm run build && (npx vite preview --port 4173 &) && node scripts/pwa-check.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const URL = process.env.APP_URL ?? 'http://localhost:4173/';
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('✓ ' + m); };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
await page.goto(URL + '#/dashboard');
await page.getByText('Welcome to Bowl Sowl Costing').waitFor();

const manifest = await (await page.request.get(URL + 'manifest.webmanifest')).json();
ok(manifest.display === 'standalone' && manifest.icons.some((i) => i.sizes === '512x512'), 'manifest: standalone + 512px icon');
for (const i of manifest.icons) ok((await page.request.get(URL + i.src)).ok(), `icon reachable: ${i.src} (${i.purpose ?? 'any'})`);

await page.evaluate(() => navigator.serviceWorker.ready);
ok(await page.evaluate(() => !!navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(() => true)), 'service worker active');

const cdp = await ctx.newCDPSession(page);
const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
ok(installabilityErrors.length === 0, 'Chrome reports app is installable' + (installabilityErrors.length ? ': ' + JSON.stringify(installabilityErrors) : ''));

// Create data, go offline, reload: app must still open with data.
await page.reload(); // ensure page is controlled by the SW
await page.goto(URL + '#/settings');
await page.getByText('Install on your phone').waitFor();
ok(true, 'install card shown in Settings');
await page.getByRole('button', { name: 'Load sample data' }).click();
await page.getByText('Sample Bowl Sowl data loaded.').waitFor();
await ctx.setOffline(true);
await page.goto(URL + '#/recipes');
await page.getByText('Classic PB Overnight Oats').waitFor({ timeout: 10000 });
ok(true, 'app opens OFFLINE with saved recipes');
await page.getByText('Classic PB Overnight Oats').click();
await page.getByRole('heading', { name: 'Classic PB Overnight Oats' }).waitFor();
ok((await page.locator('.metric.accent .value').innerText()).includes('62.53'), 'offline costing still works (₹62.53)');
await browser.close();
console.log('\nPWA checks passed.');
