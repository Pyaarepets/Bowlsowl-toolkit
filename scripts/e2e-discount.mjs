// End-to-end: discounts – late by N minutes (₹1/min) or any amount, at the counter and at hand-over in the Queue.
// Run against the local server with a fresh store: rm -f .local-data/kv.json && npm run serve:local  (PIN 246810)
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
const watch = (p, who) => {
  p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${who}: ${m.text()}`));
  p.on('dialog', (d) => d.accept());
};
const shot = async (p, name) => SHOTS && p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const unlock = async (p) => {
  await p.getByLabel('Owner PIN').fill(PIN);
  await p.getByRole('button', { name: 'Unlock' }).click();
};

// ---------- Owner: sample recipes on the counter menu ----------
const owner = await (await browser.newContext(phone)).newPage();
watch(owner, 'owner');
await owner.goto(BASE);
await unlock(owner);
await owner.getByRole('heading', { name: 'Counter', exact: true }).waitFor();
await owner.goto(BASE + '#/settings');
await owner.getByRole('button', { name: 'Load sample data' }).click();
await owner.getByText('Sample Bowl Sowl data loaded.').waitFor();
for (const name of ['Classic PB Overnight Oats', 'Chocolate Banana Oats']) {
  await owner.goto(BASE + '#/recipes');
  await owner.getByText(name).first().click();
  await owner.getByRole('button', { name: 'Edit' }).click();
  await owner.getByLabel('Sell at the counter').check();
  await owner.getByRole('button', { name: 'Save recipe' }).first().click();
  await owner.getByText('Sold at counter', { exact: true }).waitFor();
}
await owner.goto(BASE + '#/settings');
await owner.getByLabel('Instagram page').fill('https://www.instagram.com/bowlsowl/?igsh=test');
await owner.getByRole('button', { name: 'Save', exact: true }).first().click();
await owner.getByText('Saved ✓').waitFor();
await owner.goto(BASE + '#/sales');
await owner.getByText('published ✓').waitFor({ timeout: 15000 });
for (let i = 0; i < 30; i++) {
  const m = await owner.evaluate(async () => (await fetch('/api/admin/menu', { headers: { authorization: 'Bearer ' + localStorage.getItem('bs-owner-token') } })).json());
  if (m.instagram) { ok(m.instagram === 'https://instagram.com/bowlsowl', 'Instagram link from Settings is published with the menu (share link cleaned up)'); break; }
  if (i === 29) ok(false, 'Instagram link published');
  await owner.waitForTimeout(1000);
}


const counter = owner;
const startOrder = async () => {
  if (await counter.getByRole('button', { name: '+ New order' }).count()) await counter.getByRole('button', { name: '+ New order' }).click();
  else await counter.goto(BASE + '#/counter');
  await counter.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
  await counter.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
  await counter.locator('.pos-cart .btn.primary').click();
  await counter.getByRole('button', { name: 'No number (walk-in)' }).click();
};

// 1. Late 12 minutes → ₹12 off → UPI QR for the final amount
await startOrder();
await counter.getByRole('button', { name: /\+ Discount/ }).click();
await counter.getByLabel('Late by minutes').fill('12');
const box = counter.getByTestId('discount-box');
ok((await counter.getByLabel('Discount amount').inputValue()) === '12' && (await counter.getByLabel('Discount reason').inputValue()) === 'Late 12 min', 'late by 12 min → ₹12 discount, reason "Late 12 min" (₹1 per minute)');
ok((await counter.getByLabel('Final amount').innerText()) === '₹206.00', 'bill ₹218.00 − ₹12.00 → final amount ₹206.00');
await shot(counter, 'discount-counter');
await counter.getByRole('button', { name: '📱 UPI QR' }).click();
await counter.getByRole('img', { name: 'UPI QR to pay 206.00 rupees' }).waitFor();
ok((await counter.locator('.pos-pay').innerText()).includes('(Late 12 min)'), 'UPI QR asks for ₹206.00 and shows "₹218.00 − ₹12.00 discount (Late 12 min)"');
await shot(counter, 'discount-qr');
await counter.getByRole('button', { name: '✓ Payment received' }).click();
await counter.getByLabel('Order number').waitFor();

// 2. Any amount, cash: change worked out on the final amount
await startOrder();
await counter.getByRole('button', { name: /\+ Discount/ }).click();
await counter.getByLabel('Discount amount').fill('300');
ok(await counter.getByRole('button', { name: '💵 Cash' }).isDisabled() && (await box.innerText()).includes('must be less than the bill'), 'a discount bigger than the bill is refused');
await counter.getByLabel('Discount amount').fill('18');
await counter.getByLabel('Discount reason').fill('Regular customer');
await counter.getByRole('button', { name: '💵 Cash' }).click();
ok((await counter.locator('.pay-amount').innerText()) === '₹200.00', 'cash: total to pay ₹200.00 after ₹18 discount');
await counter.getByLabel('Cash received').fill('500');
ok((await counter.getByLabel('Change to return').innerText()) === '₹300.00', 'customer gives ₹500 → return ₹300.00');
await counter.getByRole('button', { name: /Cash received/ }).click();
await counter.getByLabel('Order number').waitFor();

// 3. Pay-later order: discount at hand-over in the Queue
await startOrder();
await counter.getByRole('button', { name: /Pay later/ }).click();
await counter.getByLabel('Order number').waitFor();
const tok = (await counter.getByLabel('Order number').innerText()).trim();
await counter.goto(BASE + '#/queue');
const card = counter.getByTestId('queue-card').filter({ hasText: tok });
await card.getByRole('button', { name: 'Start making' }).click();
await card.getByRole('button', { name: 'Ready', exact: true }).click();
await card.getByRole('button', { name: 'Collect payment & hand over' }).click();
await counter.getByRole('button', { name: /Give a discount/ }).click();
await counter.getByLabel('Late by minutes').fill('5');
await shot(counter, 'discount-queue');
await counter.getByRole('button', { name: 'Save discount' }).click();
await counter.locator('.handover').getByText('₹213.00').waitFor();
ok((await counter.locator('.modal').innerText()).includes('after ₹5.00 discount (Late 5 min)'), `queue ${tok}: late 5 min at hand-over → collect ₹213.00`);
await shot(counter, 'discount-handover');
await counter.getByRole('button', { name: '📱 Show QR to the customer' }).click();
await counter.getByRole('img', { name: 'UPI QR to pay 213.00 rupees' }).waitFor();
ok(true, 'its QR asks for ₹213.00');
await counter.getByRole('button', { name: '✓ Payment received' }).click();
await card.getByRole('button', { name: /Handed over · paid online/ }).click();
await card.waitFor({ state: 'detached' });

// 4. Sales: received amounts and the receipt
await counter.goto(BASE + '#/sales');
await counter.getByRole('button', { name: 'Orders', exact: true }).click();
await counter.locator('.order-row').first().waitFor();
const rows = await counter.locator('.order-row').allInnerTexts();
ok(rows.some((r) => r.includes('₹206.00')) && rows.some((r) => r.includes('₹200.00')) && rows.some((r) => r.includes('₹213.00')), 'Sales lists the amounts actually received: ₹206, ₹200, ₹213');
const sum = await counter.evaluate(async () => (await (await fetch('/api/admin/orders', { headers: { authorization: 'Bearer ' + localStorage.getItem('bs-owner-token') } })).json()).orders.filter((o) => o.status === 'paid').reduce((a, o) => a + Math.round(Number(o.total) * 100), 0));
ok(sum === 61900, 'paid total ₹619.00 (= 218×3 − 12 − 18 − 5)');
await counter.locator('.order-row', { hasText: '₹206.00' }).getByRole('button', { name: /Receipt/ }).click();
const rec = await counter.locator('.receipt').innerText();
ok(rec.includes('Subtotal') && rec.includes('Discount (Late 12 min)') && rec.includes('₹206.00'), 'receipt: Subtotal ₹218.00 · Discount (Late 12 min) −₹12.00 · Total ₹206.00');
await shot(counter, 'discount-receipt');

ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log('\nAll discount e2e checks passed.');
