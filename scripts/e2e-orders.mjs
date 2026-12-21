// End-to-end: counter phone takes orders (UPI / cash, by mobile number) → owner phone sees sales & customers.
// Run against the local server: npm run serve:local  (PIN 246810)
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

// ---------- Owner phone: recipes + counter menu ----------
const owner = await (await browser.newContext(phone)).newPage();
watch(owner, 'owner');
await owner.goto(BASE);
await owner.getByText('Enter PIN').waitFor();
await owner.getByLabel('Owner PIN').fill('000000');
await owner.getByRole('button', { name: 'Unlock' }).click();
await owner.getByText('Wrong PIN').waitFor();
ok(true, 'app is locked by PIN; wrong PIN rejected');
await unlock(owner);
await owner.getByRole('heading', { name: 'Counter', exact: true }).waitFor(); // a fresh phone with no recipes opens on Counter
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
await owner.goto(BASE + '#/sales');
await owner.getByText('published ✓').waitFor({ timeout: 15000 });
ok(true, 'owner marked 2 recipes "Sell at the counter" – menu published');

// ---------- Counter phone ----------
const counter = await (await browser.newContext(phone)).newPage();
watch(counter, 'counter');
await counter.goto(BASE);
await counter.getByText('Enter PIN').waitFor();
await unlock(counter);
await counter.getByRole('heading', { name: 'Counter', exact: true }).waitFor();
ok(true, 'counter phone opens straight on the Counter screen');
await counter.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await counter.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await counter.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
ok((await counter.locator('.pos-cart .btn.primary').innerText()).includes('₹317.00'), 'tap items → 3 items ₹317.00 (2×99 + 119)');
await shot(counter, 'pos-items');
await counter.locator('.pos-cart .btn.primary').click();

// 1) new customer, UPI
await counter.getByLabel('Customer mobile number').fill('98765 43210');
await counter.getByText('🎉 New customer').waitFor();
await counter.getByLabel('Customer name').fill('Riya');
await counter.getByRole('button', { name: '📱 UPI QR' }).click();
await counter.locator('.qr svg').waitFor();
ok((await counter.locator('.pay-amount').innerText()).includes('₹317.00'), 'UPI: big QR for ₹317.00');
await shot(counter, 'pos-qr');
await counter.getByRole('button', { name: '✓ Payment received' }).click();
await counter.getByText('Order placed').waitFor();
ok((await counter.locator('.pos-pay').innerText()).includes('new customer'), 'payment received → order placed (new customer)');
ok(await counter.getByRole('link', { name: 'Send receipt on WhatsApp' }).isVisible(), 'WhatsApp receipt offered');
await counter.getByRole('button', { name: '+ New order' }).click();

// 2) same customer again, cash
await counter.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await counter.locator('.pos-cart .btn.primary').click();
ok((await counter.getByLabel('Customer mobile number').getAttribute('inputmode')) === 'text', 'number/name box opens the full letter keyboard');
await counter.getByRole('button', { name: 'Number keypad' }).click();
ok((await counter.getByLabel('Customer mobile number').getAttribute('inputmode')) === 'tel', '"123" switches the box to the number keypad');
await counter.getByRole('button', { name: 'Letter keyboard' }).click();
await counter.getByLabel('Customer mobile number').fill('riy');
await counter.getByRole('option', { name: /Riya/ }).waitFor();
ok(true, 'typing a name in the number box also finds Riya');
await shot(counter, 'pos-name-in-number-box');
await counter.getByLabel('Customer mobile number').fill('');
await counter.getByLabel('Customer name').fill('riy');
await counter.getByRole('listbox', { name: 'Saved customers' }).waitFor();
const pick = counter.getByRole('option').first();
ok((await pick.innerText()).includes('Riya') && (await pick.innerText()).includes('98765 43210'), 'typing "riy" in the name box shows Riya · 98765 43210 in the pick list');
await shot(counter, 'pos-pick-list');
await pick.click();
ok((await counter.getByLabel('Customer mobile number').inputValue()) === '9876543210', 'tapping Riya fills in her number – no need to ask again');
await counter.locator('.cust-chip').filter({ hasText: 'visit #2' }).waitFor();
await counter.getByRole('button', { name: 'Different customer' }).click();
await counter.getByLabel('Customer mobile number').fill('43210');
await counter.getByRole('option', { name: /Riya/ }).click();
ok(true, 'searching by the last digits of the number also finds Riya');
ok((await counter.locator('.cust-chip').innerText()).includes('Riya'), 'returning customer recognised: "Riya · visit #2"');
ok((await counter.getByLabel('Customer name').inputValue()) === 'Riya', 'name pre-filled for returning customer');
await shot(counter, 'pos-customer');
await counter.getByRole('button', { name: '💵 Cash' }).click();
await counter.getByLabel('Cash received').waitFor();
const due = (await counter.locator('.pay-amount').innerText()).replace(/[^\d.]/g, '');
await counter.getByLabel('Cash received').fill('50');
ok(/Short by/.test(await counter.locator('.cash-change').innerText()) && await counter.getByRole('button', { name: /Cash received/ }).isDisabled(), 'less cash than the total: shows "Short by" and blocks the order');
await counter.getByRole('button', { name: '₹500' }).click();
const change = (500 - Number(due)).toFixed(2);
ok((await counter.getByLabel('Change to return').innerText()).includes(Number(change).toLocaleString('en-IN', { minimumFractionDigits: 2 })), `customer gives ₹500 for ₹${due} → return ₹${change}`);
await shot(counter, 'pos-cash-change');
await counter.getByRole('button', { name: /Cash received/ }).click();
await counter.getByText('Order placed').waitFor();
ok((await counter.locator('.pos-pay').innerText()).includes('visit #2'), 'cash order placed – visit #2');
ok((await counter.locator('.cash-change.done').innerText()).includes('₹500.00'), 'order screen shows cash received and change');
await counter.getByRole('button', { name: '+ New order' }).click();

// 3) walk-in, no number, cash
await counter.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
await counter.locator('.pos-cart .btn.primary').click();
await counter.getByRole('button', { name: '💵 Cash' }).click();
await counter.getByText('Enter a valid 10-digit mobile number').waitFor();
ok(true, 'mobile number is required unless marked walk-in');
await counter.getByRole('button', { name: 'No number (walk-in)' }).click();
await counter.getByRole('button', { name: '💵 Cash' }).click();
await counter.getByRole('button', { name: /Cash received/ }).click(); // exact amount, no change
await counter.getByText('Order placed').waitFor();
ok(true, 'walk-in order without number placed');
await counter.getByRole('button', { name: '+ New order' }).click();

// 4) UPI order left waiting, then cancelled
await counter.getByRole('button', { name: 'Add Classic PB Overnight Oats' }).click();
await counter.locator('.pos-cart .btn.primary').click();
await counter.getByLabel('Customer mobile number').fill('9123456780');
await counter.getByRole('button', { name: '📱 UPI QR' }).click();
await counter.locator('.qr svg').waitFor();
await counter.getByRole('button', { name: 'Keep waiting · new order' }).click();
await counter.getByText('UPI order waiting for payment').waitFor();
await counter.getByText('UPI order waiting for payment').click();
await counter.locator('.order-card').getByRole('button', { name: 'Cancel' }).click();
await counter.getByText('UPI order waiting for payment').waitFor({ state: 'detached' });
ok(true, 'unpaid UPI order kept in "waiting" list, then cancelled');

// ---------- Owner phone: sales & customers ----------
await owner.getByRole('button', { name: '↻ Refresh' }).click();
await owner.locator('.metric', { hasText: 'Sales' }).first().getByText('₹535.00').waitFor();
const overview = await owner.locator('.metrics').innerText();
ok(overview.includes('₹535.00') && /3 paid orders/.test(overview), 'owner sees sales ₹535 from 3 paid orders (317 + 99 + 119)');
ok(overview.includes('₹317.00') && overview.includes('₹218.00'), 'UPI ₹317 vs cash ₹218');
ok(/Repeat this month\s*1/i.test(overview) && /Customers\s*1/i.test(overview), '1 customer, 1 repeat customer this month');
ok(/Gross profit/i.test(overview), 'gross profit estimated from recipe costs');
await shot(owner, 'sales-overview');
await owner.getByRole('button', { name: 'Orders', exact: true }).click();
ok((await owner.locator('.order-row').count()) === 4, 'orders list: 4 orders (incl. cancelled)');
const fits = await owner.evaluate(() => [...document.querySelectorAll('.order-row')].every((r) => r.getBoundingClientRect().right <= window.innerWidth) && document.documentElement.scrollWidth <= window.innerWidth);
ok(fits, 'orders fit the phone screen – totals and buttons fully visible, no sideways scrolling');
await shot(owner, 'sales-orders');
await owner.getByRole('button', { name: 'Customers', exact: true }).click();
const custTxt = await owner.locator('.card').last().innerText();
ok(custTxt.includes('Riya') && custTxt.includes('9876543210') && custTxt.includes('Repeat'), 'customers list: Riya 9876543210 marked Repeat');
ok(!custTxt.includes('9123456780'), 'cancelled order does not create a customer');
await shot(owner, 'sales-customers');

// delete the walk-in test order from Sales → Orders
await owner.getByRole('button', { name: 'Orders', exact: true }).click();
const walkRow = owner.locator('.order-row', { hasText: 'Walk-in' });
await walkRow.getByRole('button', { name: /Delete order/ }).click();
await owner.locator('.order-row', { hasText: 'Walk-in' }).waitFor({ state: 'detached' });
ok((await owner.locator('.order-row').count()) === 3, 'test order deleted from Sales → Orders');
await owner.getByRole('button', { name: 'Overview', exact: true }).click();
await owner.locator('.metric', { hasText: 'Sales' }).first().getByText('₹416.00').waitFor();
ok(true, 'sales updated after delete: ₹535 → ₹416');

// "+ Order" next to a customer opens the counter with their details filled in
await owner.getByRole('button', { name: 'Customers', exact: true }).click();
await owner.getByRole('link', { name: 'New order for Riya' }).click();
await owner.locator('.alert', { hasText: 'New order for' }).filter({ hasText: 'Riya' }).waitFor();
ok(true, 'Sales → Customers → "+ Order" opens the counter for Riya');
await owner.getByRole('button', { name: 'Add Chocolate Banana Oats' }).click();
await owner.locator('.pos-cart .btn.primary').click();
ok((await owner.getByLabel('Customer mobile number').inputValue()) === '9876543210' && (await owner.getByLabel('Customer name').inputValue()) === 'Riya', 'her number and name are already filled in on the details screen');
await owner.goto(BASE + '#/sales');
await owner.getByRole('button', { name: 'Orders', exact: true }).click();
ok((await owner.getByRole('link', { name: 'New order for Riya' }).count()) >= 1, 'Sales → Orders also has "+ Order" next to the customer');

// Bottom menu stays pinned to the bottom while the page scrolls (page scrolls inside #root on phones)
await owner.goto(BASE + '#/settings');
await owner.locator('nav.nav').waitFor();
const navBefore = await owner.locator('nav.nav').boundingBox();
await owner.mouse.move(195, 400);
await owner.mouse.wheel(0, 1500);
await owner.waitForTimeout(400);
const scrolled = await owner.evaluate(() => ({ root: document.getElementById('root').scrollTop, win: window.scrollY, vh: window.innerHeight }));
const navAfter = await owner.locator('nav.nav').boundingBox();
ok(scrolled.root > 200 && scrolled.win === 0, `page scrolls inside the app (scrolled ${Math.round(scrolled.root)}px), the browser window does not`);
ok(Math.abs(navAfter.y - navBefore.y) < 1 && Math.abs(navAfter.y + navAfter.height - scrolled.vh) < 2, 'bottom menu stays fixed at the bottom of the screen while scrolling');
await owner.goto(BASE + '#/sales');
await owner.waitForTimeout(300);
ok(await owner.evaluate(() => document.getElementById('root').scrollTop) === 0, 'opening another page starts at the top');

ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log('\nAll counter e2e checks passed.');
