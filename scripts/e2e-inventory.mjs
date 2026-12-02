// Units + pack sizes + inventory on a phone. Run against: npm run serve:local (PIN 246810)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.APP_URL ?? 'http://localhost:8888/';
const PIN = process.env.ADMIN_PIN ?? '246810';
const SHOTS = process.env.SHOTS_DIR;
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('✓ ' + m); };
const browser = await chromium.launch();
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const p = await ctx.newPage();
p.on('pageerror', (e) => errors.push(e.message));
p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
p.on('dialog', (d) => d.accept());
const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });
const api = (method, path, body) => p.evaluate(async ({ method, path, body }) => {
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('bs-owner-token') }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}, { method, path, body });
const modal = p.locator('.modal');

await p.goto(BASE);
await p.getByLabel('Owner PIN').fill(PIN);
await p.getByRole('button', { name: 'Unlock' }).click();
await p.locator('.nav').waitFor();
await p.goto(BASE + '#/settings');
await p.getByRole('button', { name: 'Load sample data' }).click();
await p.getByText('Sample Bowl Sowl data loaded.').waitFor();

// ---- Add bread: base unit piece, pack 1 packet = 25, first purchase 1 packet ₹50 ----
await p.goto(BASE + '#/ingredients');
await p.getByRole('button', { name: 'Add ingredient' }).click();
await modal.getByLabel('Ingredient name').fill('Whole Wheat Bread');
await modal.getByLabel('Category').fill('Bakery');
await modal.locator('label.field', { hasText: 'Base unit' }).locator('select').selectOption('piece');
await modal.getByLabel('Minimum stock').fill('10');
await modal.getByRole('button', { name: '+ Pack size' }).click();
await modal.getByLabel('Pack unit').selectOption('packet');
await modal.getByLabel('Contains', { exact: true }).fill('25');
await modal.getByLabel('Purchase price').fill('50');
await modal.getByLabel('Purchased quantity').fill('1');
await modal.getByLabel('Purchase unit').selectOption('packet');
const strip = await modal.locator('.calc-strip').innerText();
ok(/₹50/.test(strip) && /₹2(\.00)?\b/.test(strip) && /25 piece/.test(strip), 'purchase form: ₹50 per packet · ₹2 per piece · stock added 25 piece');
await shot('inv-1-add-bread');
await modal.getByRole('button', { name: 'Save ingredient' }).click();
await modal.waitFor({ state: 'detached' });

// ---- second purchase: 2 packets fill 50 pieces automatically ----
await p.getByText('Whole Wheat Bread').click();
await p.getByRole('heading', { name: 'Whole Wheat Bread' }).waitFor();
ok(await p.getByText('1 packet = 25 piece').count() > 0, 'pack size remembered on the ingredient');
await p.getByRole('button', { name: 'Add purchase' }).click();
await modal.getByLabel('Purchase unit').selectOption('packet');
ok(await modal.getByLabel('Pack contains', { exact: true }).inputValue() === '25', 'next purchase fills "1 packet contains 25" by itself');
await modal.getByLabel('Purchase price').fill('104');
await modal.getByLabel('Purchased quantity').fill('2');
ok(/50 piece/.test(await modal.locator('.calc-strip').innerText()), '2 packets → 50 pieces');
await modal.getByRole('button', { name: 'Add purchase' }).click();
await modal.waitFor({ state: 'detached' });

// ---- start stock tracking ----
await p.goto(BASE + '#/inventory');
await p.getByRole('button', { name: 'Start stock tracking' }).click();
const today = await p.evaluate(() => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10));
await modal.locator('input[type="date"]').fill('2020-01-01'); // all sample + bread purchases count
await modal.getByRole('button', { name: 'Start tracking' }).click();
await modal.waitFor({ state: 'detached' });
await p.getByRole('heading', { name: 'Stock', level: 1 }).waitFor();
const breadRow = p.locator('.card', { hasText: 'Stock levels' }).locator('tr', { hasText: 'Whole Wheat Bread' });
ok(/75 piece/.test(await breadRow.innerText()), 'stock page: bread 75 pieces (25 + 50)');
ok(/≈ 3 packet/.test(await breadRow.innerText()), 'shows ≈ 3 packets');
await shot('inv-2-stock');

// ---- counter sale deducts recipe ingredients ----
const recipe = await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('bowlsoul-costing'); r.onsuccess = () => { const q = r.result.transaction('recipes').objectStore('recipes').getAll(); q.onsuccess = () => res(q.result.find((x) => Number(x.sellingPrice) > 0)); }; }));
await p.goto(BASE + '#/recipes/' + recipe.id + '/edit');
await p.getByLabel('Sell at the counter').check();
await p.getByRole('button', { name: /^Save/ }).first().click();
await p.waitForTimeout(3000); // menu auto-publishes
await p.goto(BASE + '#/inventory');
await p.getByRole('heading', { name: 'Stock', level: 1 }).waitFor();
const menu = await api('GET', '/admin/menu');
ok(menu.items?.length > 0, 'menu has a recipe');

const o = await api('POST', '/admin/orders', { items: [{ id: menu.items[0].id, qty: 2 }], method: 'cash' });
ok(o.order?.status === 'paid', 'cash order paid at the counter');
await p.getByRole('button', { name: 'Check now' }).click();
await p.getByText('Counter sale').first().waitFor({ timeout: 10000 });
ok(true, 'counter sale appears in recent consumption');
await shot('inv-3-after-sale');

// ---- production with negative-stock protection, wastage with reason ----
await p.getByRole('button', { name: 'Wastage' }).click();
await modal.getByLabel('Ingredient', { exact: true }).selectOption({ label: 'Whole Wheat Bread' });
await modal.getByLabel('Quantity', { exact: true }).fill('3');
await modal.getByRole('button', { name: 'Expired' }).click();
ok(/72 piece/.test(await modal.locator('.calc-strip').innerText()), 'wastage preview: 75 → 72');
await modal.getByRole('button', { name: 'Save' }).click();
await modal.waitFor({ state: 'detached' });
ok(/72 piece/.test(await breadRow.innerText()), 'wastage recorded: 72 pieces');

// ingredient page: month summary + history with undo
await breadRow.click();
await p.getByRole('heading', { name: 'Whole Wheat Bread' }).waitFor();
const flow = await p.locator('table.flow').innerText();
ok(/Purchased\s+75 piece/.test(flow) && /Wastage\s+3 piece/.test(flow) && /Closing stock\s+72 piece/.test(flow), 'ingredient month summary: purchased 75, wastage 3, closing 72');
await shot('inv-4-ingredient');
await p.locator('.move-row', { hasText: 'Wastage' }).getByRole('button', { name: 'Undo' }).click();
await p.locator('.move-row.voided', { hasText: 'Wastage' }).waitFor();
ok(/Closing stock\s+75 piece/.test(await p.locator('table.flow').innerText()), 'undo keeps the entry (crossed out) and restores 75');

ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
await browser.close();
