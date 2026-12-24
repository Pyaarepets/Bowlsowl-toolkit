// End-to-end: order notes, short order numbers, the kitchen queue and Customer Mode (self-order).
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

// ---------- Counter phone: order with a note ----------
const counter = await (await browser.newContext(phone)).newPage();
watch(counter, 'counter');
await counter.goto(BASE);
await unlock(counter);
await counter.goto(BASE + '#/counter');
await counter.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await counter.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
await counter.locator('.pos-cart .btn.primary').click();
await counter.getByLabel('Customer mobile number').fill('9876543210');
await counter.getByLabel('Customer name').fill('Riya');
await counter.getByRole('button', { name: 'No sugar', exact: true }).click();
await counter.getByRole('button', { name: 'Parcel', exact: true }).click();
await counter.getByRole('button', { name: 'Parcel', exact: true }).click(); // tap again removes it
await counter.getByLabel('Order notes').fill((await counter.getByLabel('Order notes').inputValue()) + ', no banana');
ok((await counter.getByLabel('Order notes').inputValue()) === 'No sugar, no banana', 'notes: one-tap "No sugar" (tap again removes) + typed "no banana"');
await shot(counter, 'counter-notes');
await counter.getByRole('button', { name: '💵 Cash' }).click();
await counter.getByRole('button', { name: /Cash received/ }).click();
await counter.getByLabel('Order number').waitFor();
ok((await counter.getByLabel('Order number').innerText()) === '#1', 'order placed → short order number #1 shown to call the customer');

// ---------- Queue ----------
await owner.goto(BASE + '#/queue');
const card1 = owner.getByTestId('queue-card').filter({ hasText: '#1' });
await card1.waitFor();
ok((await card1.innerText()).includes('No sugar, no banana') && (await card1.innerText()).includes('Riya'), 'queue card #1 shows Riya, the items and the note');
await owner.locator('.nav-badge').waitFor();
ok((await owner.locator('.nav-badge').innerText()) === '1', 'bottom menu shows 1 open order on Counter');
const timer = card1.getByLabel('Time since the order came in');
const t1 = await timer.innerText();
await owner.waitForTimeout(2100);
const t2 = await timer.innerText();
ok(/^⏱ \d+:\d\d$/.test(t1) && t1 !== t2, `live timer on the card counts up in minutes:seconds (${t1} → ${t2})`);
await card1.getByRole('button', { name: 'Start making' }).click();
await card1.getByText('Making', { exact: true }).waitFor();
await card1.getByRole('button', { name: 'Ready', exact: true }).click();
await card1.getByRole('button', { name: '✓ Handed over' }).click();
await card1.waitFor({ state: 'detached' });
await owner.getByText('All orders handed over').waitFor();
await owner.getByRole('button', { name: /Handed over today \(1\)/ }).click();
const took = await owner.locator('.queue-done-row').getByLabel('Time taken').innerText();
ok(/^⏱ took \d+:\d\d$/.test(took) && /Average time: \d+:\d\d per order/.test(await owner.getByTestId('avg-time').innerText()), `handed over → "${took}" from arrival to hand-over, and today's average time`);
await shot(owner, 'queue-took');
await owner.locator('.queue-done-row').getByRole('button', { name: 'Undo' }).click();
await owner.getByTestId('queue-card').filter({ hasText: '#1' }).waitFor();
ok(true, 'New → Making → Ready → Handed over moves it to "Handed over today"; Undo brings it back');
await owner.getByTestId('queue-card').filter({ hasText: '#1' }).getByRole('button', { name: '✓ Handed over' }).click();
await owner.getByText('All orders handed over').waitFor();

// ---------- Customer Mode on the owner phone ----------
await owner.goto(BASE + '#/more');
await owner.getByRole('button', { name: 'Start Customer Mode' }).click();
await owner.getByRole('heading', { name: 'What would you like today?' }).waitFor();
ok(await owner.locator('nav.nav').count() === 0, 'Customer Mode: no bottom menu – Sales, Costing, Settings are not shown');
await owner.goto(BASE + '#/sales');
await owner.reload();
await owner.getByRole('heading', { name: 'What would you like today?' }).waitFor();
ok(!(await owner.locator('body').innerText()).match(/Gross profit|Ingredients|Recipe cost/), 'typing #/sales or reloading still shows only the self-order screen');
const kioskText = await owner.locator('body').innerText();
ok(!kioskText.includes('Cost') && kioskText.includes('₹'), 'customers see items and prices only – no costs');
await shot(owner, 'kiosk-menu');

// self-order 1: cash at the counter
await owner.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
await owner.getByRole('button', { name: /Review order/ }).click();
await owner.getByLabel('Your mobile number').fill('12345');
ok(await owner.getByRole('button', { name: /Continue to payment/ }).isDisabled(), 'a wrong mobile number is caught (the number is optional)');
await owner.getByLabel('Your mobile number').fill('');
await owner.getByLabel('Your name').fill('Aman');
await owner.getByRole('button', { name: 'Parcel', exact: true }).click();
await shot(owner, 'kiosk-details');
await owner.getByRole('button', { name: /Continue to payment/ }).click();
await owner.getByRole('button', { name: /Pay cash/ }).click();
await owner.getByLabel('Your order number').waitFor();
ok((await owner.getByLabel('Your order number').innerText()) === '#2' && (await owner.locator('.kiosk-thanks').innerText()).includes('Please pay'), 'cash self-order → "Your order number #2 · please pay ₹119.00 at the counter"');
await shot(owner, 'kiosk-thanks');
await owner.getByRole('button', { name: 'Start a new order' }).click();

// self-order 2: UPI
await owner.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await owner.getByRole('button', { name: /Review order/ }).click();
await owner.getByRole('button', { name: /Continue to payment/ }).click();
await owner.getByRole('button', { name: /Pay online now/ }).click();
await owner.getByRole('img', { name: /UPI QR to pay 99.00 rupees/ }).waitFor();
await shot(owner, 'kiosk-upi');
await owner.getByRole('button', { name: 'I have paid ✓' }).click();
ok((await owner.getByLabel('Your order number').innerText()) === '#3', 'UPI self-order shows the QR for ₹99.00, then order number #3');
await owner.getByRole('button', { name: 'Start a new order' }).click();

// self-order 3: pay later
await owner.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
await owner.getByRole('button', { name: /Review order/ }).click();
await owner.getByLabel('Your name').fill('Neha');
await owner.getByRole('button', { name: /Continue to payment/ }).click();
ok(await owner.getByRole('button', { name: /Pay online now · ₹119.00/ }).isVisible() && await owner.getByRole('button', { name: /Pay cash/ }).isVisible(), 'three choices: Pay online now · ₹119.00 / Pay cash / Pay later');
await shot(owner, 'kiosk-pay-options');
await owner.getByRole('button', { name: /Pay later/ }).click();
await owner.getByLabel('Your order number').waitFor();
const thanks = await owner.locator('.kiosk-thanks').innerText();
ok((await owner.getByLabel('Your order number').innerText()) === '#4' && /when you collect/.test(thanks), 'pay later → "#4 · pay ₹119.00 when you collect your order"');
ok(thanks.includes('Follow us on Instagram') && await owner.getByRole('img', { name: 'QR code to open our Instagram page' }).isVisible(), 'thank-you screen: "Follow us on Instagram" with a QR to scan on their own phone');
await shot(owner, 'kiosk-thanks-instagram');

// ---------- Staff phone: self-orders in the queue, payment checked by staff ----------
await counter.goto(BASE + '#/queue');
const k2 = counter.getByTestId('queue-card').filter({ hasText: '#2' });
await k2.waitFor();
ok((await k2.innerText()).includes('Collect cash') && (await k2.innerText()).includes('Parcel') && (await k2.innerText()).includes('self-order'), 'queue: #2 self-order "Collect cash" with note "Parcel"');
const k3 = counter.getByTestId('queue-card').filter({ hasText: '#3' });
ok((await k3.innerText()).includes('Check UPI payment'), 'queue: #3 "Check UPI payment" – never marked paid by the customer');
await shot(counter, 'queue');
await k2.getByRole('button', { name: 'Start making' }).click();
await k2.getByRole('button', { name: 'Ready', exact: true }).click();
await k2.getByRole('button', { name: 'Collect ₹119.00 & hand over' }).click();
const ho = counter.locator('.handover');
ok((await ho.innerText()).includes('Collect cash') && (await ho.innerText()).includes('₹119.00'), 'hand over an unpaid cash order → "Collect cash ₹119.00" reminder');
await shot(counter, 'handover-cash');
await counter.getByRole('button', { name: '✓ Cash received – hand over' }).click();
await k2.waitFor({ state: 'detached' });
ok(true, 'cash received + handed over in one tap → #2 leaves the queue as paid');
const k3b = counter.getByTestId('queue-card').filter({ hasText: '#3' });
await k3b.getByRole('button', { name: 'Start making' }).click();
await k3b.getByRole('button', { name: 'Ready', exact: true }).click();
await k3b.getByRole('button', { name: 'Check UPI & hand over' }).click();
ok((await counter.locator('.handover').innerText()).includes('UPI payment not confirmed yet'), 'hand over an unconfirmed UPI order → "UPI payment not confirmed yet" with Show QR');
await counter.getByRole('button', { name: 'Back', exact: true }).click();

const k4 = counter.getByTestId('queue-card').filter({ hasText: '#4' });
ok((await k4.innerText()).includes('Payment pending') && (await k4.innerText()).includes('Neha'), 'queue: #4 Neha "Payment pending"');
await k4.getByRole('button', { name: 'Start making' }).click();
await k4.getByRole('button', { name: 'Ready', exact: true }).click();
await k4.getByRole('button', { name: 'Collect payment & hand over' }).click();
ok((await counter.locator('.handover').innerText()).includes('Ask the customer: cash or UPI?'), 'hand over pay-later → "Payment pending ₹119.00 – ask: cash or UPI?"');
ok(await counter.getByRole('button', { name: '📱 Show QR to the customer' }).isVisible(), 'pay-later hand-over offers the QR too');
await shot(counter, 'handover-later');
await counter.getByRole('button', { name: '📱 Show QR to the customer' }).click();
await counter.getByRole('img', { name: /UPI QR to pay 119.00 rupees/ }).waitFor();
await counter.getByRole('button', { name: '✓ Payment received' }).click();
await k4.locator('.badge.green', { hasText: 'UPI' }).waitFor();
await k4.getByRole('button', { name: /Handed over · paid online/ }).click();
await k4.waitFor({ state: 'detached' });
ok(true, 'customer scans the QR → "Payment received" → recorded as UPI → handed over in one tap');

// staff take a pay-later order at the counter
await counter.goto(BASE + '#/counter');
await counter.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await counter.locator('.pos-cart .btn.primary').click();
await counter.getByRole('button', { name: 'No number (walk-in)' }).click();
await counter.getByRole('button', { name: /Pay later/ }).click();
await counter.getByLabel('Order number').waitFor();
ok((await counter.locator('.pos-pay').innerText()).includes('Payment pending'), 'counter: "Pay later" places the order with "Payment pending"');
await counter.goto(BASE + '#/queue');
await counter.goto(BASE + '#/sales');
await counter.getByRole('button', { name: 'Orders', exact: true }).click();
const row = counter.locator('.order-row', { hasText: 'Aman' });
ok((await row.innerText()).includes('Parcel') && (await row.innerText()).includes('#2') && (await row.innerText()).includes('Cash'), 'Sales → Orders shows the note, order number and Cash paid');

// ---------- Leaving Customer Mode needs the PIN ----------
await owner.getByRole('button', { name: 'Start a new order' }).click();
await owner.getByRole('button', { name: 'Staff: leave Customer Mode' }).click();
await owner.getByLabel('Owner PIN').fill('111111');
await owner.getByRole('button', { name: 'Unlock' }).click();
await owner.getByText('Wrong PIN').waitFor();
ok(await owner.locator('nav.nav').count() === 0, 'wrong PIN → still in Customer Mode');
await owner.getByLabel('Owner PIN').fill(PIN);
await owner.getByRole('button', { name: 'Unlock' }).click();
await owner.getByRole('heading', { name: 'Order queue' }).waitFor();
ok(await owner.locator('nav.nav').isVisible(), 'owner PIN → back to the full app, on the Queue');

ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log('\nAll queue & Customer Mode e2e checks passed.');
