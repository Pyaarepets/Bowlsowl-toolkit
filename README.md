# Bowl Sowl – Smart Recipe Costing Calculator

*Healthy Bites ♥ Happy Souls*

A lightweight, offline-first web app for recording ingredient purchase prices and working out the exact direct cost, gross profit and margin of every Bowl Sowl recipe.

## Run it

```bash
npm install
npm start            # builds and serves at http://localhost:4173
# or, while developing:
npm run dev
```

Everything is saved in your browser's IndexedDB on this device, so there's no account or cloud. Data survives refreshes and restarts. Download a **backup (.json)** from *Settings* regularly. You can restore it on any device.

## Install it on your phone (works offline)

Bowl Sowl is an installable app (PWA). It opens full-screen from your home screen and works with no internet.

1. Put it online once (free): run `npm run build`, then drag the `dist` folder onto **https://app.netlify.com/drop**. Installing needs an `https://` address, so the Wi-Fi `http://192.168…` address can't install it.
2. Open that link on your phone:
   - **Android (Chrome):** *Settings → Install app*, or ⋮ → **Install app**.
   - **iPhone (Safari):** Share ↑ → **Add to Home Screen**.
3. When you publish a new version, the app shows "A new version is available → Update". It never reloads in the middle of your work.

Your data stays in that phone's app storage and is never uploaded. Use *Settings → Backup / Restore* to copy it between devices.

## Finance (More → Finance)

Shared by both owner phones (stored with the counter orders in Netlify Blobs, PIN-protected; no bank/UPI/third-party connections).

- **Overview**: today's sales, money in each account, this month's revenue/costs/net cash, capital.
- **Income**: counter sales by day – read automatically from paid orders (never re-entered, never duplicated); other income; refunds.
- **Expenses**: few-second entry with categories (direct costs, operating, assets, financial), "to pay later", receipt photo, recurring expenses with due reminders, and ingredient purchases recorded once from the purchase form.
- **Investments**: investment and owner withdrawals (never revenue / never expenses), capital balance.
- **Cashbook**: every money movement, account statements with running balance, transfers (cash → bank etc.), adjustments; CSV.
- **Accounts**: cash, UPI/PhonePe, bank (+ others), opening balances, books start date, where sales go, history of changes.
- Finance backup: Settings → Download / Restore finance backup (restore only adds missing records).
- Branch deploys / deploy previews automatically use a separate test store (`/api/health` shows `"store": "preview"`).

Tests: `npm test` (all), `npm run e2e:finance` (two phones, against `npm run serve:local`).

## Counter orders & customer data

Staff take orders on a **counter phone**; the owner sees sales and customers live on their own phone.

- **Counter** (counter phone): tap items → enter the customer's **mobile number** (returning customers are recognised: name, visit no., last visit; name optional; “No number” for walk-ins) → **📱 UPI QR** (big QR for the exact amount → tap **Payment received** once it shows in PhonePe) or **💵 Cash** → order placed, WhatsApp receipt.
- **Sales** (owner phone): monthly sales, UPI vs cash, average order, sales per day, best sellers, **estimated gross profit** from recipe costs; **customers** – unique, new, returning, **repeat this month**, top customers, full customer list with visits/spend; CSV export.
- **Recipes → Edit → “Sell at the counter”** puts a recipe (with its selling price) on the counter menu. Only the owner phone publishes the menu; costs never leave it.
- Push notifications for every paid order (Settings → Counter orders → Turn on order notifications).

### Setup
1. Netlify is linked to this repository (branch `main`).
2. Netlify → Environment variables → add `ADMIN_PIN` (6+ digits) → Trigger deploy.
3. Open the site on the counter phone and on your phone, enter the PIN once on each.

Local test: `npm run serve:local` (http://localhost:8888, PIN `246810`) then `npm run e2e:orders` and `npm run push-check`.

## Features

| Module | What it does |
|---|---|
| Ingredients & inventory | Name, category, supplier, measurement basis (g / ml / piece / packet), optional density. Each purchase records date, price, quantity, unit, **usable quantity** and expiry. Shows cost per g/ml/piece, per kg/litre and per 100 g. |
| Purchase price updates | New purchases are added as separate batches and old prices are never overwritten. You can see the previous and new price, with ▲ red for an increase and ▼ green for a decrease, plus price history and a trend chart. |
| Recipe builder | Every recipe is **per bowl**. Pick each ingredient from saved inventory and type how many g/ml/pieces go into one bowl; the app prices it from what you paid. |
| Product costing | Ingredients, wastage (% or ₹), packaging (bowl, lid, spoon, tissue, carry bag, sticker: linked to inventory or a manual cost), consumables, and the total direct cost per bowl and for multiple bowls. |
| Nutrition | Optional label values per ingredient (energy, protein, carbs, sugar, fat, fiber per 100 g / 100 ml / piece). Every recipe shows nutrition **per bowl** from the grams/ml used. Ingredients without data are flagged and their totals shown as “≥”, never assumed zero. |
| Pricing | Gross profit, gross margin, food cost % and markup (shown separately). Suggested prices for 40–65% margins, rounded **up** to ₹79/₹89/₹99… (or ₹5 / ₹10), with the actual margin after rounding. |
| Dashboard | Totals, average/highest/lowest recipe cost, highest-cost ingredient, top margins, recent price changes, recipe search and filter. |
| CSV import | *Ingredients → Import CSV* restores ingredients and purchases from a Bowl Sowl CSV (Purchase history = full price history, Inventory = latest purchase) or from the Excel template (*Ingredients → Template*: pre-filled with your ingredients, column guide included, EXAMPLE rows ignored). Shows a preview first. Never deletes or overwrites; duplicates are skipped, so importing the same file twice is safe. Recipes are restored from the JSON backup. |
| Reports | Printable recipe cost sheets. CSV export of inventory, recipe costing, purchase history and cost history. Recipe cost over time. |

## Costing rules

- `cost per base unit = purchase price ÷ usable quantity` (1 kg = 1000 g, 1 L = 1000 ml).
- g and ml are **never** converted without a density set on the ingredient. Piece and packet don't convert to anything.
- Default method: **weighted average purchase cost** = Σ ₹ paid ÷ Σ usable qty across all purchases, or the last N purchases. You can switch to *latest purchase price* in Settings.
- A missing price is never assumed. The recipe is marked *incomplete* and profit figures are hidden.
- `Direct cost per bowl = ingredients (qty per bowl × cost per g/ml) + wastage + packaging + consumables`. Rent, salaries and electricity are excluded.
- `Gross margin = (price − cost) ÷ price`. `Markup = (price − cost) ÷ cost`. `Suggested price = cost ÷ (1 − margin)`.
- All maths uses `decimal.js` (40 significant digits) and is rounded only for display.
- Recipes are always costed live. Each save and each price change records a **cost snapshot** for history.

## Tests

```bash
npm test                                   # unit + database tests (Vitest)
npm run build && npx vite preview --port 4173 &
npm run e2e                                # browser end-to-end smoke test (Playwright)
```

The tests cover unit conversions, per-unit costs, validation, weighted average and price updates, multi-ingredient recipes, packaging and wastage, servings, margin and rounding, snapshots, persistence after restart, and backup/restore.

## Tech

React 18 + TypeScript + Vite, Dexie (IndexedDB), decimal.js, Vitest, Playwright.
