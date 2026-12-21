// Finance release A – two owner phones share the books. Run against: npm run serve:local (PIN 246810)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.APP_URL ?? 'http://localhost:8888/';
const PIN = process.env.ADMIN_PIN ?? '246810';
const SHOTS = process.env.SHOTS_DIR;
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('✓ ' + m); };
const browser = await chromium.launch();
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' }; // phones in India
const errors = [];
const open = async (who) => {
  const ctx = await browser.newContext(phone);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${who}: ${m.text()}`));
  p.on('dialog', (d) => d.accept());
  await p.goto(BASE);
  await p.getByLabel('Owner PIN').fill(PIN);
  await p.getByRole('button', { name: 'Unlock' }).click();
  await p.locator('.nav').waitFor();
  return p;
};
const shot = async (p, name) => SHOTS && p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const api = (p, method, path, body) => p.evaluate(async ({ method, path, body }) => {
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('bs-owner-token') }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}, { method, path, body });
const metric = async (p, label) => (await p.locator('.metric', { has: p.locator('.label', { hasText: new RegExp(`^${label}$`, 'i') }) }).first().locator('.value').innerText()).trim();
const yesterday = new Date(Date.now() + 330 * 60000 - 86400000).toISOString().slice(0, 10);

async function addEntry(p, button, { amount, category, account, extra }) {
  await p.getByRole('button', { name: button }).first().click();
  await p.locator('.modal').waitFor();
  await p.getByLabel('Amount').fill(amount);
  if (category) await p.locator('.modal .chip-opt', { hasText: new RegExp(`^${category}$`) }).click();
  if (account) await p.locator('.modal label.field', { hasText: /Paid from|Paid into|From account|^Account/ }).first().locator('select').selectOption({ label: account });
  if (extra) await extra();
  await p.locator('.modal-foot').getByRole('button', { name: 'Save' }).click();
  await p.locator('.modal').waitFor({ state: 'detached' });
}

// ---------- Owner phone: menu + More menu ----------
const owner = await open('owner');
ok(await owner.locator('.nav a[href="#/more"]').isVisible() && !(await owner.locator('.nav a[href="#/settings"]').count()), 'bottom bar: Settings moved under More');
await owner.locator('.nav a[href="#/more"]').click();
await owner.getByRole('link', { name: /Finance/ }).waitFor();
ok(await owner.getByRole('link', { name: /Settings/ }).isVisible(), 'More menu lists Finance and Settings');
await api(owner, 'PUT', '/admin/menu', { updatedAt: 0, business: { name: 'Bowl Sowl', upiId: '9327382503@ybl' }, items: [{ id: 'pb', name: 'PB Oats', category: 'Bowls', price: '99', available: true }, { id: 'cb', name: 'Choco Oats', category: 'Bowls', price: '119', available: true }] });

// Finance opens (creates default accounts, books start today)
await owner.getByRole('link', { name: /Finance/ }).click();
await owner.getByRole('heading', { name: 'Finance' }).waitFor();
await owner.locator('.section-title', { hasText: 'Money you have now' }).waitFor();
ok(true, 'Finance overview opens with default accounts');

// Investment ₹20,000 into bank (yesterday)
await owner.getByRole('tab', { name: 'Investments' }).click();
await addEntry(owner, '+ Add investment', { amount: '20000', category: 'Initial investment', account: 'Bank account', extra: async () => { await owner.locator('.modal input[type="date"]').fill(yesterday); await owner.locator('.modal label.field', { hasText: 'Investor' }).locator('input').fill('Owner'); } });
ok((await metric(owner, 'Total invested')) === '₹20,000.00', 'investment ₹20,000 recorded (capital, not revenue)');

// ---------- Counter sales (paid / unpaid / cancelled) ----------
const counter = await open('counter');
const sell = (method, items) => api(counter, 'POST', '/admin/orders', { items, phone: '9876543210', method });
await sell('cash', [{ id: 'pb', qty: 2 }]); // ₹198 cash
const u = (await sell('upi', [{ id: 'cb', qty: 1 }])).order; // ₹119 UPI
await api(counter, 'POST', `/admin/orders/${u.id}/paid`, {});
await sell('upi', [{ id: 'pb', qty: 5 }]); // unpaid – must not count
const c = (await sell('upi', [{ id: 'cb', qty: 3 }])).order;
await api(counter, 'POST', `/admin/orders/${c.id}/cancel`, {}); // cancelled – must not count

// ---------- Owner: expenses ----------
await owner.getByRole('tab', { name: 'Expenses' }).click();
await addEntry(owner, '+ Add expense', { amount: '800', category: 'Ingredients', account: 'Cash in hand' });
await addEntry(owner, '+ Add expense', { amount: '200', category: 'Electricity', account: 'Bank account' });
await addEntry(owner, '+ Add expense', { amount: '150', category: 'Packaging', account: 'Cash in hand' });
ok((await metric(owner, 'Running costs')) === '₹200.00' && (await metric(owner, 'Direct costs')) === '₹950.00', 'expenses split: running costs ₹200 · direct costs ₹950');
await shot(owner, 'fin-expenses');

// ---------- Partner phone sees the same books ----------
const partner = await open('partner');
await partner.goto(BASE + '#/finance/overview');
await partner.locator('.section-title', { hasText: 'Money you have now' }).waitFor();
const salesToday = await metric(partner, 'Sales today');
ok(salesToday === '₹317.00', `partner sees today's sales automatically: ${salesToday} (only paid orders: 198 cash + 119 UPI)`);
ok((await metric(partner, 'All accounts')) === '₹19,167.00', 'partner sees all accounts ₹19,167 (20,000 + 317 − 1,150)');

// Partner sets opening cash ₹1,000 in Accounts
await partner.getByRole('tab', { name: 'Accounts' }).click();
await partner.locator('.fin-row', { hasText: 'Cash in hand' }).click();
await partner.locator('.modal label.field', { hasText: 'Opening balance' }).locator('input').fill('1000');
await partner.locator('.modal-foot').getByRole('button', { name: 'Save' }).click();
await partner.locator('.modal').waitFor({ state: 'detached' });
ok((await partner.locator('.fin-row', { hasText: 'Cash in hand' }).locator('.fin-row-amt').innerText()).includes('₹248.00'), 'cash balance = 1,000 opening + 198 sales − 950 spent = ₹248');

// Transfer cash → bank ₹100 (not income/expense)
await partner.getByRole('tab', { name: 'Cashbook' }).click();
await addEntry(partner, 'Cash → bank', { amount: '100' });
await partner.locator('select[aria-label="Account"]').selectOption({ label: 'Cash in hand' });
const cbText = await partner.locator('.card').first().innerText();
ok(/Opening balance[\s\S]*₹1,000\.00/.test(cbText) && /Closing balance[\s\S]*₹148\.00/.test(cbText), 'cash statement: opening ₹1,000 → closing ₹148 after ₹100 deposit to bank');
await shot(partner, 'fin-cashbook');
await partner.getByRole('tab', { name: 'Overview' }).click();
ok((await metric(partner, 'All accounts')) === '₹20,167.00', 'transfer does not change the total (₹20,167)');

// Owner withdrawal ₹500 (drawings, not an expense)
await partner.getByRole('tab', { name: 'Investments' }).click();
await addEntry(partner, '− Owner withdrawal', { amount: '500', account: 'Bank account' });
ok((await metric(partner, 'Capital balance')) === '₹19,500.00', 'owner withdrawal ₹500 → capital balance ₹19,500');
await partner.getByRole('tab', { name: 'Expenses' }).click();
ok((await metric(partner, 'Running costs')) === '₹200.00', 'withdrawal is not counted as a business expense');

// Recurring rent → due → add now
await partner.locator('.card', { hasText: 'Recurring expenses' }).last().getByRole('button', { name: '+ Add' }).click();
await partner.getByPlaceholder('e.g. Shop rent').fill('Shop rent');
await partner.locator('.modal label.field', { hasText: 'Amount' }).locator('input').fill('5000');
const first = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 8) + '01';
await partner.locator('.modal label.field', { hasText: 'Starting from' }).locator('input').fill(first);
await partner.locator('.modal-foot').getByRole('button', { name: 'Save' }).click();
await partner.getByText('Recurring expenses due').waitFor();
await partner.getByRole('button', { name: 'Add now' }).first().click();
await partner.locator('.metric', { hasText: 'Running costs' }).getByText('₹5,200.00').waitFor();
ok(true, 'recurring rent reminder → one tap adds ₹5,000 (running costs ₹5,200)');

// ---------- Owner: ingredient purchase paid from cash → one linked expense ----------
await owner.goto(BASE + '#/settings');
await owner.getByRole('button', { name: 'Load sample data' }).click();
await owner.getByText('Sample Bowl Sowl data loaded.').waitFor();
await owner.goto(BASE + '#/ingredients');
await owner.getByRole('cell', { name: 'Chia Seeds' }).click();
await owner.getByRole('button', { name: 'Add purchase' }).click();
await owner.getByLabel('Purchase price').fill('300');
await owner.getByLabel('Purchased quantity').fill('400');
await owner.getByLabel('Purchase unit').selectOption('g');
await owner.getByLabel('Purchase payment').selectOption({ label: 'Paid from Cash in hand' });
await owner.locator('.modal-foot').getByRole('button', { name: 'Add purchase' }).click();
await owner.locator('.modal').waitFor({ state: 'detached' });
await owner.goto(BASE + '#/finance/expenses');
await owner.locator('.fin-row', { hasText: 'Chia Seeds' }).first().waitFor();
ok((await owner.locator('.fin-row', { hasText: 'from purchases' }).count()) === 1, 'purchase paid from cash → exactly one linked expense');
ok(!(await owner.getByText('Ingredient purchases not in the cashbook').count()), 'purchases dated before the books start date are not asked about');
// correcting the purchase price updates – never duplicates – the linked entry
await owner.goto(BASE + '#/ingredients');
await owner.getByRole('cell', { name: 'Chia Seeds' }).click();
await owner.locator('tr.hl').getByTitle('Correct this record').click();
await owner.getByLabel('Purchase price').fill('320');
await owner.locator('.modal-foot').getByRole('button', { name: 'Save correction' }).click();
await owner.locator('.modal').waitFor({ state: 'detached' });
await owner.goto(BASE + '#/finance/expenses');
await owner.locator('.fin-row', { hasText: 'from purchases' }).getByText('₹320.00').waitFor();
ok((await owner.locator('.fin-row', { hasText: 'from purchases' }).count()) === 1, 'corrected purchase ₹300 → ₹320 updates the same entry (no duplicate)');
// a purchase saved with "Decide later" shows up in the list and is recorded with one tap
await owner.goto(BASE + '#/ingredients');
await owner.getByRole('cell', { name: 'Almonds' }).click();
await owner.getByRole('button', { name: 'Add purchase' }).click();
await owner.getByLabel('Purchase price').fill('620');
await owner.getByLabel('Purchased quantity').fill('500');
await owner.getByLabel('Purchase unit').selectOption('g');
await owner.getByLabel('Purchase payment').selectOption({ label: 'Decide later' });
await owner.locator('.modal-foot').getByRole('button', { name: 'Add purchase' }).click();
await owner.locator('.modal').waitFor({ state: 'detached' });
await owner.goto(BASE + '#/finance/expenses');
const pending = owner.locator('.card', { hasText: 'Ingredient purchases not in the cashbook (1)' });
await pending.waitFor();
await pending.getByRole('button', { name: 'Paid', exact: true }).click();
await pending.waitFor({ state: 'detached' });
await owner.locator('.fin-row', { hasText: 'Almonds' }).first().waitFor();
ok((await owner.locator('.fin-row', { hasText: 'from purchases' }).count()) === 2, '"Decide later" purchase listed, then recorded with one tap');
await shot(owner, 'fin-expenses-2');

// ---------- Backup ----------
await owner.goto(BASE + '#/settings');
const [dl] = await Promise.all([owner.waitForEvent('download'), owner.getByRole('button', { name: 'Download finance backup' }).click()]);
const backup = JSON.parse((await import('node:fs')).readFileSync(await dl.path(), 'utf8'));
ok(backup.app === 'bowlsoul-finance' && Object.keys(backup.entries).some((k) => k.startsWith('fin/tx/')), 'finance backup downloads all records');

// ---------- Counter phone never sees costs; owner overview screenshot ----------
await partner.goto(BASE + '#/finance/overview');
await partner.locator('.section-title', { hasText: 'Money you have now' }).waitFor();
await shot(partner, 'fin-overview');
ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log('\nAll finance e2e checks passed.');
