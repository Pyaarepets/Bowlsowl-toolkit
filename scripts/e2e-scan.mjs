// End-to-end: Scan to order – the customer's own phone (/o/<code>), the owner's switch, poster, queue and limits.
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
await owner.getByLabel('Instagram page').fill('@bowlsowl.in');
await owner.getByRole('button', { name: 'Save', exact: true }).first().click();
await owner.getByText('Saved ✓').waitFor();
await owner.goto(BASE + '#/sales');
await owner.getByText('published ✓').waitFor({ timeout: 15000 });
for (let i = 0; i < 30; i++) {
  const m = await owner.evaluate(async () => (await fetch('/api/admin/menu', { headers: { authorization: 'Bearer ' + localStorage.getItem('bs-owner-token') } })).json());
  if (m.instagram) { ok(m.instagram === 'https://instagram.com/bowlsowl.in', 'menu published with the Instagram page'); break; }
  if (i === 29) ok(false, 'Instagram link published');
  await owner.waitForTimeout(1000);
}


const android = { ...phone, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36' };

// ---------- Owner: Settings → Scan to order ----------
await owner.goto(BASE + '#/settings');
const card = owner.getByTestId('scan-to-order');
await card.getByText(/\/o\/[A-Z0-9]{8}/).waitFor();
const link = (await card.getByText(/\/o\/[A-Z0-9]{8}/).innerText()).trim();
ok(!(await card.getByLabel('Accept QR orders').isChecked()), 'Scan to order starts switched OFF, with a secret link ' + link.replace(/[A-Z0-9]{8}$/, '••••••••'));

// customer scans while it is off
const cust = await (await browser.newContext(android)).newPage();
watch(cust, 'customer');
await cust.goto(link);
await cust.getByText('Ordering from your phone is closed right now').waitFor();
ok(true, 'switched off → customer sees "Ordering from your phone is closed right now"');
await cust.goto(BASE + 'o/ABCDEFGH');
await cust.getByText('This QR code is no longer in use').waitFor();
ok(true, 'a wrong / old code → "This QR code is no longer in use"');

await card.getByLabel('Accept QR orders').click();
await card.getByText('On – customers can order').waitFor();
ok(true, 'owner switches on "Accept QR orders"');

// poster
await owner.getByRole('link', { name: /Print QR poster/ }).click();
await owner.getByTestId('poster').getByRole('img', { name: 'QR code to order from your phone' }).waitFor();
ok((await owner.getByTestId('poster').innerText()).includes('@bowlsowl.in'), 'printable poster: "Scan to order" QR + @bowlsowl.in');
await shot(owner, 'scan-poster');

// ---------- Customer's own phone: order + pay online ----------
await cust.goto(link);
await cust.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await cust.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
await shot(cust, 'scan-menu');
await cust.getByRole('button', { name: /Review order/ }).click();
ok(await cust.getByRole('button', { name: /Continue to payment/ }).isDisabled(), 'mobile number is required');
await cust.getByLabel('Your mobile number').fill('98765 12345');
await cust.getByLabel('Your name').fill('Aman');
await cust.getByRole('button', { name: 'Less sweet', exact: true }).click();
await cust.getByRole('button', { name: /Continue to payment/ }).click();
ok(await cust.getByRole('button', { name: /Cash at the counter/ }).isVisible() && await cust.getByRole('button', { name: /Pay later/ }).isVisible(), 'three choices: Pay online now / Cash at the counter / Pay later');
await shot(cust, 'scan-pay-options');
await cust.getByRole('button', { name: /Pay online now · ₹/ }).click();
await cust.getByRole('link', { name: 'PhonePe' }).waitFor();
const href = (n) => cust.getByRole('link', { name: n }).getAttribute('href');
ok((await href('PhonePe')).startsWith('intent://pay?pa=') && (await href('PhonePe')).endsWith('package=com.phonepe.app;end'), 'Android: "PhonePe" opens PhonePe directly');
ok((await href('Google Pay')).includes('package=com.google.android.apps.nbu.paisa.user'), 'Android: "Google Pay" opens Google Pay directly');
ok((await href('Other UPI app')).startsWith('upi://pay?pa='), '"Other UPI app" = list of UPI apps');
const amount = (await href('PhonePe')).match(/am=([\d.]+)/)[1];
await cust.getByRole('button', { name: 'Show QR instead' }).click();
await cust.getByRole('img', { name: new RegExp(`UPI QR to pay ${amount} rupees`) }).waitFor();
ok(true, `"Show QR instead" shows the QR for ₹${amount}`);
await shot(cust, 'scan-upi');
await cust.getByRole('button', { name: 'I have paid ✓' }).click();
const status = cust.getByTestId('order-status');
await status.waitFor();
const tok = (await cust.getByLabel('Your order number').innerText()).trim();
ok(/^#\d+$/.test(tok) && (await status.innerText()).includes("We're checking your payment"), `status page: order ${tok}, "We're checking your payment"`);
ok((await cust.getByRole('link', { name: /Follow us on Instagram/ }).getAttribute('href')) === 'https://instagram.com/bowlsowl.in', '"Follow us on Instagram" button opens instagram.com/bowlsowl.in');
await shot(cust, 'scan-status-received');

// ---------- Owner: a counter order too, then the Online tab ----------
await owner.goto(BASE + '#/counter');
await owner.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await owner.locator('.pos-cart .btn.primary').click();
await owner.getByRole('button', { name: 'No number (walk-in)' }).click();
await owner.getByRole('button', { name: /Pay later/ }).click();
await owner.getByLabel('Order number').waitFor();
await owner.getByRole('button', { name: '+ New order' }).click();
const onlineBtn = owner.getByRole('link', { name: /🌐 Online/ });
await owner.getByRole('link', { name: '🌐 Online (1)' }).waitFor();
ok(await onlineBtn.evaluate((e) => e.classList.contains('has')), 'Counter screen: "🌐 Online (1)" button next to Queue, highlighted');
await shot(owner, 'online-counter-btn');
await onlineBtn.click();
await owner.getByRole('tab', { name: '🌐 Online (1)' }).waitFor();
ok((await owner.getByRole('tab', { name: 'All (2)' }).count()) === 1 && (await owner.getByRole('tab', { name: 'Counter (1)' }).count()) === 1, 'Queue tabs: All (2) · Counter (1) · 🌐 Online (1)');
ok((await owner.getByTestId('queue-card').count()) === 1, 'Online tab shows only the online order');
await owner.getByRole('tab', { name: 'Counter (1)' }).click();
await owner.getByTestId('queue-card').filter({ hasText: 'Walk-in' }).waitFor();
ok((await owner.getByTestId('queue-card').count()) === 1 && !(await owner.getByText('🌐 ONLINE ORDER').count()), 'Counter tab shows only the counter order');
await owner.getByRole('tab', { name: 'All (2)' }).click();
await owner.getByTestId('queue-card').nth(1).waitFor();
await shot(owner, 'online-queue-all');
await owner.goto(BASE + '#/queue/online');
const qc = owner.getByTestId('queue-card').filter({ hasText: tok });
await qc.waitFor();
const qt = await qc.innerText();
ok(qt.includes('🌐 ONLINE ORDER') && qt.includes('Aman') && qt.includes('Customer says paid – check UPI') && qt.includes('Less sweet'), 'queue: "🌐 ONLINE ORDER · Aman · Customer says paid – check UPI · Less sweet"');
await shot(owner, 'scan-queue');
await qc.getByRole('button', { name: 'Start making' }).click();
await status.getByText('Making').waitFor();
await cust.locator('.prep-track li.now', { hasText: 'Making' }).waitFor({ timeout: 25000 });
ok(true, 'customer page updates by itself → "Making"');
await qc.getByRole('button', { name: 'Ready', exact: true }).click();
await cust.getByText('🎉 Your order is ready!').waitFor({ timeout: 25000 });
ok(true, 'customer page → "🎉 Your order is ready! Please collect it at the counter"');
await shot(cust, 'scan-status-ready');
await qc.getByRole('button', { name: 'Check UPI & hand over' }).click();
await owner.getByRole('button', { name: '✓ Money received – hand over' }).click();
await qc.waitFor({ state: 'detached' });
await cust.getByText('Enjoy your meal!').waitFor({ timeout: 25000 });
ok((await status.innerText()).includes('✓ Paid'), 'staff check BharatPe → "Money received – hand over" → customer sees "Enjoy your meal! ✓ Paid"');

// ---------- Same phone: second order, cash; then the limit ----------
await cust.getByRole('button', { name: 'Order something else' }).click();
await cust.getByRole('button', { name: /Your order #\d+ – see status/ }).waitFor();
ok(true, 'the menu remembers "Your order – see status"');
await cust.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
await cust.getByRole('button', { name: /Review order/ }).click();
ok((await cust.getByLabel('Your mobile number').inputValue()).replace(/\D/g, '') === '9876512345', 'mobile number remembered on this phone');
await cust.getByRole('button', { name: /Continue to payment/ }).click();
await cust.getByRole('button', { name: /Cash at the counter/ }).click();
await status.waitFor();
ok((await status.innerText()).includes('in cash at the counter'), 'cash order → "Please pay ₹… in cash at the counter"');
const tok2 = (await cust.getByLabel('Your order number').innerText()).trim();
await owner.getByTestId('queue-card').filter({ hasText: tok2 }).getByText('Collect cash').waitFor();
ok(true, `queue: ${tok2} "Collect cash"`);
for (const n of [1, 2]) {
  await cust.getByRole('button', { name: 'Order something else' }).click();
  await cust.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
  await cust.getByRole('button', { name: /Review order/ }).click();
  await cust.getByRole('button', { name: /Continue to payment/ }).click();
  await cust.getByRole('button', { name: /Pay later/ }).click();
  if (n === 2) break;
  await status.waitFor();
}
await cust.getByText('You already have an order being made').waitFor();
ok(true, '3rd unfinished order from the same mobile → "You already have an order being made"');

// ---------- New QR code stops the old one ----------
await owner.goto(BASE + '#/settings');
await card.getByRole('button', { name: 'New QR code' }).click();
await card.getByText(/\/o\/[A-Z0-9]{8}/).filter({ hasNotText: link }).waitFor();
const cust2 = await (await browser.newContext(phone)).newPage();
watch(cust2, 'customer2');
await cust2.goto(link);
await cust2.getByText('This QR code is no longer in use').waitFor();
ok(true, '"New QR code" → the old printed QR stops working');

ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log('\nAll Scan-to-order e2e checks passed.');
