// Bowl Sowl stall banner — 4.5 ft × 2.5 ft (54 in × 30 in), landscape.
//
// The logo is embedded as an UNCHANGED asset: its original file bytes are
// base64-inlined into the SVG with no edits, effects, recolouring or cropping.
// Only its display size and position are set by the layout.
//
// Usage:
//   node banner/build-banner.mjs [path/to/logo.(png|jpg|svg|json)]
// A .json logo must hold the image as a data URL or base64 string (e.g.
// {"logo":"data:image/png;base64,..."}); it is extracted as-is.
//
// Outputs (banner/out/):
//   bowl-sowl-banner.svg   vector master (text as vector, logo embedded)
//   bowl-sowl-banner.pdf   print file at exact 54 × 30 in
//   bowl-sowl-banner.png   150 dpi raster (8100 × 4500 px)
//   bowl-sowl-banner-preview.png  small preview
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const logoPath = path.resolve(process.argv[2] ?? path.join(here, '../public/brand/wordmark.png'));
const outDir = path.join(here, 'out');
fs.mkdirSync(outDir, { recursive: true });

// ---- Logo: load original bytes untouched --------------------------------
function loadLogo(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.json') {
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const find = (v) => {
      if (typeof v === 'string') {
        if (/^data:image\/[a-z+]+;base64,/.test(v)) return v;
        if (v.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(v)) return v; // raw base64
        return null;
      }
      if (v && typeof v === 'object') for (const k of Object.values(v)) { const r = find(k); if (r) return r; }
      return null;
    };
    const found = find(data);
    if (!found) throw new Error('No embedded image (data URL/base64) found in logo JSON.');
    if (found.startsWith('data:')) return found;
    const buf = Buffer.from(found.replace(/\s/g, ''), 'base64');
    return toDataUrl(buf, sniff(buf));
  }
  const buf = fs.readFileSync(p);
  return toDataUrl(buf, { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[ext] ?? sniff(buf));
}
function sniff(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.slice(0, 5).toString().includes('<')) return 'image/svg+xml';
  return 'image/png';
}
const toDataUrl = (buf, mime) => `data:${mime};base64,${buf.toString('base64')}`;
const logoUrl = loadLogo(logoPath);

// ---- Layout (units: 1 = 1/100 inch; canvas 5400 × 3000) -----------------
const W = 5400, H = 3000;
const GREEN = '#233923'; // sampled from the logo
const BROWN = '#50280F'; // sampled from the logo
const TAGLINE = 'Healthy Khao, Mood Banao!';
const LOGO_W = 0.52;     // logo width as a share of banner width

async function measureLogo(page) {
  return page.evaluate((src) => new Promise((res, rej) => {
    const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = rej; i.src = src;
  }), logoUrl);
}

const TAG_FONT = 'font-family="Caladea" font-style="italic" font-weight="700" font-size="185" letter-spacing="4"';
const FACE_D = 165, FACE_GAP = 55;   // happy face after the tagline

function svg(ratio, tagW = 0) {
  // Logo: ~52% of banner width, capped by height so it never crowds the text.
  let lw = W * LOGO_W, lh = lw / ratio;
  const maxH = H * 0.42;
  if (lh > maxH) { lh = maxH; lw = lh * ratio; }
  const lx = (W - lw) / 2;
  const ly = H * 0.36 - lh / 2;          // optical centre above middle

  const tagY = ly + lh + 270;              // baselines from here down
  const groupW = tagW + FACE_GAP + FACE_D;
  const tagX = (W - groupW) / 2;
  const faceCx = tagX + tagW + FACE_GAP + FACE_D / 2;
  const faceCy = tagY - 62;
  const ruleY = tagY + 150;
  const nameY = ruleY + 250;
  const phoneY = nameY + 220;

  const inset = 110;                       // hairline frame inset (1.1 in)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="54in" height="30in" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#FFFFFF"/>
  <!-- fine double frame in brand green -->
  <rect x="${inset}" y="${inset}" width="${W - 2 * inset}" height="${H - 2 * inset}" fill="none" stroke="${GREEN}" stroke-width="7"/>
  <rect x="${inset + 32}" y="${inset + 32}" width="${W - 2 * inset - 64}" height="${H - 2 * inset - 64}" fill="none" stroke="${GREEN}" stroke-opacity="0.35" stroke-width="3"/>

  <!-- ORIGINAL LOGO — embedded unchanged -->
  <image href="${logoUrl}" x="${lx}" y="${ly}" width="${lw}" height="${lh}" preserveAspectRatio="xMidYMid meet"/>

  <!-- tagline (separate from the logo; the logo itself is not edited) -->
  <text id="tag" x="${tagX}" y="${tagY}" ${TAG_FONT} fill="${GREEN}">${TAGLINE}</text>
  <!-- happy mood face, drawn in the logo's brown line style -->
  <g transform="translate(${faceCx} ${faceCy})" fill="none" stroke="${BROWN}" stroke-width="13" stroke-linecap="round">
    <circle r="${FACE_D / 2 - 7}"/>
    <circle cx="-27" cy="-18" r="11" fill="${BROWN}" stroke="none"/>
    <circle cx="27" cy="-18" r="11" fill="${BROWN}" stroke="none"/>
    <path d="M -38 14 Q 0 52 38 14"/>
  </g>

  <!-- divider -->
  <line x1="${W / 2 - 260}" y1="${ruleY}" x2="${W / 2 - 50}" y2="${ruleY}" stroke="${BROWN}" stroke-width="5"/>
  <circle cx="${W / 2}" cy="${ruleY}" r="13" fill="${BROWN}"/>
  <line x1="${W / 2 + 50}" y1="${ruleY}" x2="${W / 2 + 260}" y2="${ruleY}" stroke="${BROWN}" stroke-width="5"/>

  <!-- contact -->
  <text x="${W / 2}" y="${nameY}" text-anchor="middle" font-family="Inter" font-weight="600" font-size="150" letter-spacing="30" fill="${GREEN}">AVINASH PANDEY</text>
  <text x="${W / 2}" y="${phoneY}" text-anchor="middle" font-family="Inter" font-weight="500" font-size="140" letter-spacing="14" fill="${BROWN}">+91 9327382503</text>
</svg>`;
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const { w, h } = await measureLogo(page);
  // measure the tagline so text + face are centred as one group
  await page.setContent(`<!doctype html><body>${svg(w / h)}</body>`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const tagW = await page.evaluate(() => document.getElementById('tag').getComputedTextLength());
  const doc = svg(w / h, tagW);
  // Freeze text as vector outlines is not needed: PDF embeds Inter.
  fs.writeFileSync(path.join(outDir, 'bowl-sowl-banner.svg'), doc);

  const html = `<!doctype html><html><head><style>@page{size:54in 30in;margin:0}html,body{margin:0;padding:0}svg{display:block;width:54in;height:30in}</style></head><body>${doc}</body></html>`;
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: path.join(outDir, 'bowl-sowl-banner.pdf'), width: '54in', height: '30in', printBackground: true, pageRanges: '1' });

  const raster = async (file, pxW) => {
    const p = await browser.newPage({ viewport: { width: pxW, height: Math.round(pxW * H / W) } });
    await p.setContent(`<!doctype html><html><body style="margin:0">${doc.replace('width="54in" height="30in"', 'width="100%" height="100%"')}</body></html>`, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(outDir, file), fullPage: false });
    await p.close();
  };
  await raster('bowl-sowl-banner.png', 8100);           // 150 dpi
  await raster('bowl-sowl-banner-preview.png', 1800);
  console.log(`logo: ${path.relative(process.cwd(), logoPath)} (${w}×${h}px)`);
  const effDpi = Math.round(w / (Math.min(W * LOGO_W, H * 0.42 * w / h) / 100));
  console.log(`logo effective print resolution: ~${effDpi} dpi${effDpi < 100 ? '  ⚠ low — supply a higher-resolution original for print' : ''}`);
} finally {
  await browser.close();
}
