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

## Online ordering (Customer + Bowl Sowl tabs)

The app opens on two tabs: **Order food** (customers) and **Bowl Sowl** (owner, PIN-protected).

- **Customers** see recipes marked *Show on customer menu*: name, price, ingredient names and nutrition (never costs). They add to cart, enter name + mobile, pay by **UPI QR** (exact amount, order number in the note) and submit the **UTR**.
- **Owner → Orders**: new orders arrive as *Payment to verify*. Check PhonePe, then tap **Payment received → Start preparing → Mark ready → Done**. A reused UTR is flagged. Orders have a printable receipt and WhatsApp/call buttons.
- Payment is confirmed **by the owner**. A plain UPI QR can't notify the app automatically; that needs a payment-gateway merchant account.

### One-time Netlify setup (needed for ordering)
Ordering uses a small Netlify Function + Netlify Blobs storage, which only run when the site is **deployed from GitHub** (a dragged zip can't run server code).
1. Netlify → your existing site → **Site configuration → Build & deploy → Link repository** → GitHub → `pyaarepets/bowlsoul-toolkit`, branch `claude/bowlsoul-recipe-costing-vnmse9` (build settings come from `netlify.toml`).
2. **Site configuration → Environment variables → Add** `ADMIN_PIN` = a 6+ digit PIN only you know.
3. **Deploys → Trigger deploy**. Open the site → Bowl Sowl → enter the PIN once per phone.
4. Turn on *Show on customer menu* for your recipes; share the customer link / QR from *Settings → Online ordering*.

### New-order notifications
*Settings → Online ordering → Turn on order notifications* (or the banner on the Orders page) subscribes that phone to **Web Push**. You get an alert for every new order and every payment to verify, even when the app is closed; tapping it opens Orders. Works in Chrome on Android; on iPhone (iOS 16.4+) only after *Add to Home Screen*. Turn it on separately on each phone you use. Keys are created automatically; to set your own, add `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` env vars.

Local test of the whole flow: `npm run serve:local` (http://localhost:8888, PIN `246810`), then `npm run e2e:orders` and `npm run push-check`.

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
