// Same data on every phone/browser (Android app, iPhone Safari tab, Netlify preview…). Run against: npm run serve:local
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
const counts = (p) => p.evaluate(() => new Promise((res) => { const r = indexedDB.open('bowlsoul-costing'); r.onsuccess = () => { const t = r.result.transaction(['ingredients', 'recipes']); let a, b; t.objectStore('ingredients').count().onsuccess = (e) => (a = e.target.result); t.objectStore('recipes').count().onsuccess = (e) => (b = e.target.result); t.oncomplete = () => res(`${a}/${b}`); }; }));
const inStep = (p) => p.goto(BASE + '#/settings').then(() => p.getByText(/In step ✓/).waitFor({ timeout: 20000 }));
async function addIngredient(p, name) {
  await p.goto(BASE + '#/ingredients');
  await p.getByRole('button', { name: 'Add ingredient' }).click();
  await p.locator('.modal').getByLabel('Ingredient name').fill(name);
  await p.locator('.modal').getByLabel('Category').fill('Other');
  await p.locator('.modal').getByText('Record the first purchase now').click();
  await p.getByRole('button', { name: 'Save ingredient' }).click();
  await p.locator('.modal').waitFor({ state: 'detached' });
}

// Android app: has the recipes
const android = await open('android');
await android.goto(BASE + '#/settings');
await android.getByRole('button', { name: 'Load sample data' }).click();
await inStep(android);
const full = await counts(android);
ok(true, `Android data shared (${full} ingredients/recipes)`);

// iPhone Safari tab (separate storage) opens → same recipes appear by themselves
const safari = await open('safari');
await safari.goto(BASE + '#/recipes');
await safari.getByText('Classic PB Overnight Oats').first().waitFor({ timeout: 20000 });
ok((await counts(safari)) === full, `new tab shows the same recipes automatically (${await counts(safari)})`);
if (SHOTS) await safari.screenshot({ path: `${SHOTS}/sync-safari-recipes.png` });

// change on Safari → reaches Android
await addIngredient(safari, 'Jaggery');
await inStep(safari);
await android.reload();
await android.goto(BASE + '#/ingredients');
await android.getByText('Jaggery', { exact: true }).waitFor({ timeout: 20000 });
ok(true, 'ingredient added on one phone appears on the other');

// both change while one is offline → the app asks, nothing is overwritten silently
await safari.route('**/api/admin/backup/costing/main**', (r) => r.abort());
await addIngredient(safari, 'Offline Item');
await addIngredient(android, 'Android Item');
await inStep(android);
await safari.unroute('**/api/admin/backup/costing/main**');
await safari.reload();
await safari.getByText('This phone and another phone both changed the data.').waitFor({ timeout: 20000 });
ok(true, 'conflict: asks which data to use');
if (SHOTS) await safari.screenshot({ path: `${SHOTS}/sync-conflict.png` });
await safari.getByRole('button', { name: 'Use the shared data' }).click();
await safari.getByText('This phone and another phone both changed the data.').waitFor({ state: 'detached', timeout: 20000 });
await safari.goto(BASE + '#/ingredients');
await safari.getByText('Android Item', { exact: true }).waitFor();
ok(await safari.getByText('Offline Item', { exact: true }).count() === 0, 'chose shared data: phones match again');
await safari.goto(BASE + '#/settings');
await safari.getByRole('button', { name: 'Restore latest' }).first().waitFor({ timeout: 15000 });
ok(true, "the replaced copy is kept in the cloud history");

ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
await browser.close();
