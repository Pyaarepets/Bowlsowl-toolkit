// End-to-end smoke test: drives the real app in Chromium.
// Usage: npm run build && (npx vite preview --port 4173 &) && npm run e2e
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const URL = process.env.APP_URL ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOTS_DIR;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'DELETE' : undefined));

const ok = (cond, msg) => { if (!cond) throw new Error('FAILED: ' + msg); console.log('✓ ' + msg); };
const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

await page.goto(URL + '#/dashboard');
await page.getByText('Welcome to Bowl Sowl Costing').waitFor();
ok(true, 'app loads with empty state');

// --- Phase 1: add ingredient through the form
await page.goto(URL + '#/ingredients');
await page.getByRole('button', { name: 'Add ingredient' }).click();
await page.getByPlaceholder('Rolled Oats').fill('Test Oats');
await page.getByPlaceholder('Grains').fill('Grains');
await page.getByLabel('Purchase price').fill('200');
await page.getByLabel('Purchased quantity').fill('1');
await page.getByLabel('Purchase unit').selectOption('kg');
await page.getByText('Cost: ₹0.2000/g').waitFor();
ok(true, 'live cost preview ₹0.2000/g for ₹200/1 kg');
await page.getByRole('button', { name: /Add nutrition/ }).click();
await page.getByLabel('Protein per').fill('13');
await page.getByLabel('Fiber per').fill('10');
await page.getByRole('button', { name: 'Save ingredient' }).click();
await page.getByRole('heading', { name: 'Test Oats' }).waitFor();
const tiles = await page.locator('.nutri-tiles').innerText();
ok(tiles.includes('13 g') && tiles.includes('10 g'), 'nutrition saved on ingredient (protein 13 g, fiber 10 g per 100 g)');
ok(await page.getByText('₹0.2000').first().isVisible(), 'ingredient detail shows cost per gram');

// Validation: negative price rejected
await page.goto(URL + '#/ingredients');
await page.getByRole('button', { name: 'Add ingredient' }).click();
await page.getByPlaceholder('Rolled Oats').fill('Bad Milk');
await page.getByPlaceholder('Grains').fill('Dairy');
await page.getByLabel('Purchase price').fill('-5');
await page.getByLabel('Purchased quantity').fill('1');
await page.getByRole('button', { name: 'Save ingredient' }).click();
await page.getByText('Purchase price cannot be negative').first().waitFor();
ok(true, 'negative price is rejected');
await page.getByRole('button', { name: 'Cancel' }).click();

// Piece purchase for a weighed ingredient: explains, and one tap switches to cost per piece
await page.getByRole('button', { name: 'Add ingredient' }).click();
await page.getByPlaceholder('Rolled Oats').fill('Coconut');
await page.getByPlaceholder('Grains').fill('Fruits');
await page.getByLabel('Purchase price').fill('5');
await page.getByLabel('Purchased quantity').fill('1');
await page.getByLabel('Purchase unit').selectOption('piece');
await page.getByText('1 piece contains').waitFor();
ok(true, 'piece purchase on a per-gram ingredient asks how many grams one piece contains');
await page.getByRole('button', { name: 'cost per piece instead' }).click();
await page.getByText('Usable quantity (optional)').waitFor();
await page.getByText('Cost: ₹5.00/piece').waitFor();
ok(true, 'one tap switches to cost per piece (₹5.00/piece), usable optional');
await page.getByRole('button', { name: 'Save ingredient' }).click();
await page.getByRole('heading', { name: 'Coconut' }).waitFor();
ok(true, 'saved without entering usable quantity');

// --- Load sample data for richer flows
await page.goto(URL + '#/settings');
await page.getByRole('button', { name: 'Delete all data' }).click();
await page.getByText('All data deleted.').waitFor();
await page.getByRole('button', { name: 'Load sample data' }).click();
await page.getByText('Sample Bowl Sowl data loaded.').waitFor();
ok(true, 'sample data loaded');

await page.goto(URL + '#/dashboard');
await page.getByText('Average recipe cost').waitFor();
ok(await page.getByText("You're looking at sample data").isVisible(), 'dashboard shows "Remove sample data" banner');
await shot('dashboard');

// --- Recipe detail: Classic PB Overnight Oats
await page.goto(URL + '#/recipes');
await page.getByText('Classic PB Overnight Oats').click();
await page.getByRole('heading', { name: 'Classic PB Overnight Oats' }).waitFor();
const costText = await page.locator('.metric.accent .value').innerText();
console.log('  cost/serving =', costText);
await shot('recipe-detail');

// --- Price update: milk goes up, recipe recalculates, history kept
await page.goto(URL + '#/ingredients');
await page.getByRole('cell', { name: 'Milk' }).click();
await page.getByRole('button', { name: 'Add purchase' }).click();
await page.getByLabel('Purchase price').fill('90');
await page.getByLabel('Purchased quantity').fill('1');
await page.getByLabel('Purchase unit').selectOption('l');
await page.getByText('Previous purchase', { exact: true }).waitFor();
ok(await page.locator('.compare .up').isVisible(), 'price increase highlighted vs previous purchase');
await shot('purchase-modal');
await page.getByRole('button', { name: 'Add purchase', exact: true }).last().click();
await page.locator('table tbody tr').nth(2).waitFor();
ok((await page.locator('table tbody tr').count()) === 3, 'milk now has 3 purchase records (history preserved)');

await page.goto(URL + '#/recipes');
await page.getByText('Classic PB Overnight Oats').click();
const newCost = await page.locator('.metric.accent .value').innerText();
ok(newCost !== costText, `recipe recalculated after price change (${costText} → ${newCost})`);
ok(await page.getByText('Price change').first().isVisible(), 'cost history snapshot recorded');

// --- Create a recipe through the builder
await page.goto(URL + '#/recipes/new');
await page.getByPlaceholder('Classic PB Overnight Oats').fill('Mini Oats Cup');
await page.getByPlaceholder('Overnight Oats', { exact: true }).fill('Cups');
await page.locator('select[aria-label="+ Quick add ingredient…"]').selectOption({ label: 'Rolled Oats' });
await page.locator('input[aria-label="Recipe quantity"]').last().fill('100');
await page.locator('select[aria-label="+ Quick add ingredient…"]').selectOption({ label: 'Chia Seeds' });
await page.locator('input[aria-label="Recipe quantity"]').last().fill('25');
await page.getByRole('button', { name: '+ Bowl' }).click();
await page.getByRole('button', { name: '%' }).click();
await page.getByLabel('Wastage value').fill('10');
await shot('recipe-editor');
await page.getByRole('button', { name: 'Save recipe' }).first().click();
await page.getByRole('heading', { name: 'Mini Oats Cup' }).waitFor();
// per bowl: oats WAC (185+200)/2000 = 0.1925/g ×100 = 19.25 ; chia 0.72×25 = 18 → 37.25 ; +10% = 40.975 ; bowl 6 → 46.975
ok(!(await page.getByText('Number of servings').count()), 'no servings field – recipe is per bowl');
// sample label values: oats 13 g protein/100 g ×100 g = 13 ; chia 17 g/100 g ×25 g = 4.25 → 17.25 g
await page.getByText('Nutrition per bowl').waitFor();
const protein = await page.locator('.nutri-tiles div', { hasText: 'Protein' }).first().innerText();
ok(protein.includes('17.3 g'), `nutrition per bowl: ${protein.replace(/\n/g, ' ')} (expected 17.3 g)`);
const c = await page.locator('.metric.accent .value').innerText();
ok(c.includes('46.98'), `new recipe cost/bowl = ${c} (expected ₹46.98)`);
ok(await page.getByText('Suggested selling prices').isVisible(), 'margin table visible');

// set selling price using a "Use" button and check actual margin
await page.getByRole('row', { name: /^60%/ }).getByRole('button', { name: 'Use' }).click();
await page.waitForTimeout(300);
const price = await page.locator('.metric').nth(1).locator('.value').innerText();
ok(price.includes('119'), `selling price set from 60% row: ${price} (46.975 ÷ 0.4 = 117.44 → ₹119)`);

// --- Persistence after reload / restart
await page.reload();
await page.getByRole('heading', { name: 'Mini Oats Cup' }).waitFor();
ok((await page.locator('.metric').nth(1).locator('.value').innerText()).includes('119'), 'data persists after reload');
const page2 = await ctx.newPage();
await page2.goto(URL + '#/recipes');
await page2.getByText('Mini Oats Cup').waitFor({ timeout: 10000 });
ok(true, 'data persists in a new tab');

// --- CSV export → wipe → import → re-import
await page.goto(URL + '#/reports');
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByText('Purchase history', { exact: true }).click()]);
const csvPath = await dl.path();
await page.goto(URL + '#/ingredients');
const ingCount = await page.locator('table tbody tr').count();
await page.goto(URL + '#/settings');
await page.getByRole('button', { name: 'Delete all data' }).click();
await page.getByText('All data deleted.').waitFor();
await page.goto(URL + '#/ingredients');
await page.getByText('No ingredients yet').waitFor();
await page.locator('input[aria-label="CSV file"]').setInputFiles({ name: 'bowl-sowl-purchase-history.csv', mimeType: 'text/csv', buffer: (await import('node:fs')).readFileSync(csvPath) });
await page.getByText('Import ingredients', { exact: true }).waitFor();
const newIng = await page.locator('.modal .metric').first().locator('.value').innerText();
ok(Number(newIng) === ingCount, `import preview: ${newIng} new ingredients (expected ${ingCount})`);
await page.locator('.modal-foot .btn.primary').click();
await page.getByText(/✓ Imported/).waitFor();
await page.getByRole('button', { name: 'Done' }).click();
ok((await page.locator('table tbody tr').count()) === ingCount, 'all ingredients restored from CSV');
await page.locator('input[aria-label="CSV file"]').setInputFiles({ name: 'again.csv', mimeType: 'text/csv', buffer: (await import('node:fs')).readFileSync(csvPath) });
await page.getByText('Everything in this file is already in the app').waitFor();
ok(true, 're-importing the same CSV adds nothing (no duplicates)');
await page.getByRole('button', { name: 'Cancel' }).click();

// --- Excel (.xlsx) import, e.g. a file re-saved on a phone
await page.goto(URL + '#/settings');
await page.getByRole('button', { name: 'Delete all data' }).click();
await page.getByText('All data deleted.').waitFor();
await page.goto(URL + '#/ingredients');
await page.locator('input[aria-label="CSV file"]').setInputFiles(new globalThis.URL('../src/lib/__fixtures__/inventory-from-phone.xlsx', import.meta.url).pathname);
await page.getByText('Import ingredients', { exact: true }).waitFor();
ok((await page.locator('.modal .metric').first().locator('.value').innerText()) === '5', 'Excel .xlsx file previews 5 ingredients');
await page.locator('.modal-foot .btn.primary').click();
await page.getByText(/✓ Imported/).waitFor();
await page.getByRole('button', { name: 'Done' }).click();
ok((await page.locator('table tbody tr').count()) === 5, 'ingredients restored from Excel file');

// --- Template download
await page.getByRole('button', { name: 'Template' }).click();
await page.getByText('Excel / Sheets template').waitFor();
const [tpl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download template' }).click()]);
const tplText = (await import('node:fs')).readFileSync(await tpl.path(), 'utf8');
ok(tpl.suggestedFilename() === 'bowl-sowl-import-template.csv' && tplText.includes('Rolled Oats') && tplText.includes('EXAMPLE'), 'template downloads with my ingredients pre-filled');
await page.locator('.modal-foot').getByRole('button', { name: 'Close' }).click();

// --- Remove sample data (load it again first)
await page.goto(URL + '#/settings');
await page.getByRole('button', { name: 'Delete all data' }).click();
await page.getByText('All data deleted.').waitFor();
await page.getByRole('button', { name: 'Load sample data' }).click();
await page.getByText('Sample Bowl Sowl data loaded.').waitFor();
await page.goto(URL + '#/dashboard');
let removedMsg = '';
page.once('dialog', () => {}); // confirm (auto-accepted by the global handler)
const gotAlert = new Promise((res) => page.on('dialog', (d) => { if (d.type() === 'alert') { removedMsg = d.message(); res(); } }));
await page.getByRole('button', { name: 'Remove sample data' }).click();
await gotAlert;
ok(/Removed 2 recipes and 12 ingredients/.test(removedMsg), `confirmation: "${removedMsg}"`);
await page.getByText('Welcome to Bowl Sowl Costing').waitFor();
await page.goto(URL + '#/ingredients');
await page.getByText('No ingredients yet').waitFor();
ok(true, 'Remove sample data clears the sample recipes and ingredients');

// --- Mobile layout
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
// share storage by copying? IndexedDB is per-context; just check empty-state renders without horizontal scroll
const mp = await mobile.newPage();
await mp.goto(URL + '#/ingredients');
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
ok(!overflow, 'no horizontal page scroll on phone width');

// Host badge (like "Powered by Netlify") pinned bottom-right must not cover the menu or Save buttons
await mp.evaluate(() => {
  const b = document.createElement('div');
  b.id = 'fake-host-badge';
  b.textContent = 'Powered by Netlify';
  Object.assign(b.style, { position: 'fixed', right: '12px', bottom: '16px', height: '44px', width: '170px', background: '#0e1e25', color: '#fff', borderRadius: '22px', zIndex: '2147483647' });
  document.body.appendChild(b);
});
await mp.waitForTimeout(400);
const hit = (sel) => mp.evaluate((s) => {
  const el = document.querySelector(s); const r = el.getBoundingClientRect();
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!top && (el === top || el.contains(top));
}, sel);
for (const k of ['counter', 'sales', 'dashboard', 'ingredients', 'recipes', 'more']) ok(await hit(`.nav a[href="#/${k}"]`), `menu "${k}" is tappable above the host badge`);
await mp.getByRole('button', { name: 'Add ingredient' }).click();
await mp.getByPlaceholder('Rolled Oats').fill('Badge Test Oats');
await mp.getByPlaceholder('Grains').fill('Grains');
await mp.getByLabel('Purchase price').fill('250');
await mp.getByLabel('Purchased quantity').fill('1');
ok(await hit('.modal-foot .btn.primary'), 'Save button is tappable above the host badge');
await mp.locator('.modal-foot .btn.primary').click({ trial: false });
await mp.getByRole('heading', { name: 'Badge Test Oats' }).waitFor();
ok(true, 'ingredient saved on phone with badge present');

ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log('\nAll e2e checks passed.');
