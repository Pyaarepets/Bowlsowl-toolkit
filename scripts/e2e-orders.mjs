// End-to-end ordering test: owner phone + customer phone against the local server (npm run serve:local).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.APP_URL ?? 'http://localhost:8888/';
const PIN = process.env.ADMIN_PIN ?? '246810';
const SHOTS = process.env.SHOTS_DIR;
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('✓ ' + m); };
const browser = await chromium.launch();
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true };
const errors = [];
const watch = (p, who) => {
  p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${who}: ${m.text()}`));
  p.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Not received in PhonePe' : undefined));
};
const shot = async (p, name) => SHOTS && p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

// ---------- Owner phone ----------
const ownerCtx = await browser.newContext(phone);
const owner = await ownerCtx.newPage();
watch(owner, 'owner');
await owner.goto(BASE);
await owner.getByText('Order food').waitFor();
ok(await owner.getByText('Bowl Sowl', { exact: true }).isVisible(), 'opening screen shows the two tabs: Order food + Bowl Sowl');
await shot(owner, 'o-home');
await owner.getByText('Owner: orders, recipes, costing').click();
await owner.getByText('Owner login').waitFor();
await owner.getByLabel('Owner PIN').fill('000000');
await owner.getByRole('button', { name: 'Unlock' }).click();
await owner.getByText('Wrong PIN').waitFor();
ok(true, 'wrong PIN is rejected');
await owner.getByLabel('Owner PIN').fill(PIN);
await owner.getByRole('button', { name: 'Unlock' }).click();
await owner.getByText('Welcome to Bowl Sowl Costing').waitFor();
ok(true, 'correct PIN unlocks the owner side');

await owner.goto(BASE + '#/settings');
await owner.getByRole('button', { name: 'Load sample data' }).click();
await owner.getByText('Sample Bowl Sowl data loaded.').waitFor();
ok((await owner.locator('input[placeholder="9327382503@ybl"]').inputValue()) === '9327382503@ybl', 'UPI ID 9327382503@ybl is pre-filled');

for (const name of ['Classic PB Overnight Oats', 'Chocolate Banana Oats']) {
  await owner.goto(BASE + '#/recipes');
  await owner.getByText(name).first().click();
  await owner.getByRole('button', { name: 'Edit' }).click();
  await owner.getByLabel('Show on customer menu').check();
  if (name.startsWith('Classic')) await owner.getByPlaceholder('Creamy oats soaked overnight with peanut butter & banana').fill('Creamy oats with peanut butter, chia & banana');
  await owner.getByRole('button', { name: 'Save recipe' }).first().click();
  await owner.getByText('On customer menu', { exact: true }).waitFor();
}
ok(true, 'two recipes switched on for the customer menu');
await owner.goto(BASE + '#/orders');
await owner.getByText('published ✓').waitFor({ timeout: 15000 });
ok(true, 'menu published automatically');

// ---------- Customer phone (separate device: no owner data, no PIN) ----------
const custCtx = await browser.newContext(phone);
const cust = await custCtx.newPage();
watch(cust, 'customer');
await cust.goto(BASE);
await cust.getByText('Order food').click();
await cust.getByText('Classic PB Overnight Oats').waitFor();
const menuText = await cust.locator('main').innerText();
ok(menuText.includes('₹99.00') && menuText.includes('₹119.00'), 'customer sees final prices ₹99 / ₹119');
ok(menuText.includes('Rolled Oats') && menuText.includes('Peanut Butter'), 'customer sees ingredient names');
ok(/g protein/.test(menuText), 'customer sees nutrition');
ok(!menuText.includes('62.53') && !/margin|cost/i.test(menuText.replace(/costing/gi, '')), 'customer never sees costs or margins');
await shot(cust, 'c-menu');

await cust.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await cust.getByRole('button', { name: 'Add one more Classic PB Overnight Oats' }).click();
await cust.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
ok((await cust.locator('.cart-bar').innerText()).includes('₹317.00'), 'cart total 2×99 + 119 = ₹317.00');
await cust.locator('.cart-bar').click();
await cust.getByText('Your cart').waitFor();
await cust.getByPlaceholder('Your name').fill('Riya');
await cust.getByPlaceholder('98765 43210').fill('98765 4321');
await cust.getByRole('button', { name: /Place order/ }).click();
await cust.getByText('valid 10-digit mobile number').waitFor();
ok(true, 'invalid phone number is caught');
await cust.getByPlaceholder('98765 43210').fill('+91 98765 43210');
await cust.getByRole('button', { name: /Place order/ }).click();
await cust.getByText('Open UPI app to pay').waitFor();
ok((await cust.locator('.pay-amount').innerText()).includes('₹317.00'), 'pay screen shows ₹317.00');
const href = await cust.getByText('Open UPI app to pay').getAttribute('href');
ok(href.startsWith('upi://pay?') && href.includes('pa=9327382503@ybl') && href.includes('am=317.00') && href.includes('cu=INR'), 'UPI link pays 9327382503@ybl exactly ₹317.00');
ok(await cust.locator('.qr svg').count() === 1, 'UPI QR code is shown');
const orderId = (await cust.locator('.pay-card .small.muted').nth(1).innerText()).replace('Order ', '').trim();
await shot(cust, 'c-pay');
await cust.getByPlaceholder('e.g. 412356789012').fill('4123 5678 9012');
await cust.getByRole('button', { name: /I've paid/ }).click();
await cust.getByText('Checking your payment').waitFor();
ok(true, `customer submitted UTR for ${orderId} – waiting for confirmation`);

// ---------- Owner verifies & prepares ----------
await owner.getByRole('button', { name: '↻ Refresh' }).click();
const card = owner.locator('.order-card', { hasText: orderId });
await card.waitFor();
ok((await card.innerText()).includes('412356789012') && (await card.innerText()).includes('Riya'), 'owner sees the order with UTR and customer');
ok((await owner.locator('.nav-badge').innerText()) === '1', 'Orders tab shows a badge');
await shot(owner, 'o-orders');
await card.getByRole('button', { name: '✓ Payment received' }).click();
await card.getByText('Paid', { exact: true }).waitFor();
await card.getByRole('button', { name: 'Start preparing' }).click();
await card.getByRole('button', { name: 'Mark ready' }).click();
await card.getByText('Ready', { exact: true }).waitFor();
ok(true, 'owner: payment received → preparing → ready');

await cust.reload();
await cust.getByText('Your order is ready!').waitFor();
ok(true, 'customer sees "Your order is ready!"');
await shot(cust, 'c-ready');

// ---------- Customer cannot enter the owner side ----------
await cust.goto(BASE + '#/orders');
await cust.getByText('Owner login').waitFor();
ok(true, 'customer phone is locked out of the owner side');

// ---------- Reject flow ----------
await cust.goto(BASE + '#/order');
await cust.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
await cust.locator('.cart-bar').click();
await cust.getByRole('button', { name: /Place order/ }).click();
await cust.getByText('Open UPI app to pay').waitFor();
await cust.getByPlaceholder('e.g. 412356789012').fill('412356789012');
await cust.getByRole('button', { name: /I've paid/ }).click();
await cust.getByText('Checking your payment').waitFor();
await owner.getByRole('button', { name: '↻ Refresh' }).click();
const dup = owner.locator('.order-card.attention').first();
await dup.getByText('already used on order').waitFor();
ok(true, 'reused UTR is flagged to the owner');
await dup.getByRole('button', { name: 'Payment not found' }).click();
await cust.reload();
await cust.getByText("We couldn't find this payment.").waitFor();
ok(true, 'customer is told the payment was not found and can resubmit');

ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log('\nAll ordering e2e checks passed.');
