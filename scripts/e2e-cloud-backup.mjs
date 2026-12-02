// Cloud backup: phone opens empty (iPhone Safari vs Home Screen app) → data restored. Run against: npm run serve:local
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.APP_URL ?? 'http://localhost:8888/';
const PIN = process.env.ADMIN_PIN ?? '246810';
const SHOTS = process.env.SHOTS_DIR;
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('✓ ' + m); };
const browser = await chromium.launch();
const errors = [];
const open = async (who) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  await p.goto(BASE);
  await p.getByLabel('Owner PIN').fill(PIN);
  await p.getByRole('button', { name: 'Unlock' }).click();
  await p.locator('.nav').waitFor();
  return p;
};
const counts = (p) => p.evaluate(() => new Promise((res) => { const r = indexedDB.open('bowlsoul-costing'); r.onsuccess = () => { const db = r.result; const t = db.transaction(['ingredients', 'recipes']); let a, b; t.objectStore('ingredients').count().onsuccess = (e) => (a = e.target.result); t.objectStore('recipes').count().onsuccess = (e) => (b = e.target.result); t.oncomplete = () => res([a, b]); }; }));

// Phone A ("Safari tab"): has data
const a = await open('A');
await a.goto(BASE + '#/settings');
await a.getByRole('button', { name: 'Load sample data' }).click();
await a.getByText(/This phone: saved .* ✓/).waitFor({ timeout: 15000 });
const [ia, ra] = await counts(a);
ok(ia > 0 && ra > 0, `phone A data saved to cloud automatically (${ia} ingredients, ${ra} recipes)`);

// Phone B ("Home Screen app" – separate storage): opens empty
const b = await open('B');
await b.goto(BASE + '#/ingredients');
await b.getByText('Your data is safe in the cloud backup.').waitFor({ timeout: 10000 });
ok(true, 'empty phone shows the restore banner');
if (SHOTS) await b.screenshot({ path: `${SHOTS}/restore-banner.png` });
await b.getByRole('button', { name: 'Restore my data' }).click();
await b.getByText('Your data is safe in the cloud backup.').waitFor({ state: 'detached' });
const [ib, rb] = await counts(b);
ok(ib === ia && rb === ra, `one tap restored everything (${ib} ingredients, ${rb} recipes)`);

// Settings lists both phones, older days restorable; empty phone never overwrote A's copy
await b.goto(BASE + '#/settings');
await b.getByText('Automatic cloud backup').waitFor();
await b.getByRole('button', { name: 'Restore latest' }).nth(1).waitFor({ timeout: 15000 });
ok(await b.getByRole('button', { name: 'Restore latest' }).count() === 2, 'Settings lists each phone\'s backup');
if (SHOTS) await b.screenshot({ path: `${SHOTS}/settings-cloud.png`, fullPage: true });
ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
await browser.close();
