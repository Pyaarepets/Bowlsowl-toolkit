/**
 * Local stand-in for Netlify: serves dist/ and the /api function with a file-backed store.
 * Usage: npm run build && npx tsx scripts/local-server.ts   (PORT=8888, ADMIN_PIN=246810 by default)
 */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { handle } from '../server/api';
import type { KV } from '../server/store';

const PORT = Number(process.env.PORT ?? 8888);
const ROOT = join(process.cwd(), 'dist');
const DATA = process.env.DATA_FILE ?? join(process.cwd(), '.local-data', 'kv.json');
const ADMIN_PIN = process.env.ADMIN_PIN ?? '246810';

let cache: Record<string, string> | null = null;
async function load() {
  if (!cache) cache = existsSync(DATA) ? JSON.parse(await readFile(DATA, 'utf8')) : {};
  return cache!;
}
async function persist() {
  await mkdir(join(DATA, '..'), { recursive: true });
  await writeFile(DATA, JSON.stringify(cache));
}
const kv: KV = {
  async get(k) { const d = await load(); return k in d ? JSON.parse(d[k]) : null; },
  async set(k, v) { const d = await load(); d[k] = JSON.stringify(v); await persist(); },
  async delete(k) { const d = await load(); delete d[k]; await persist(); },
  async list(p) { const d = await load(); return Object.keys(d).filter((k) => k.startsWith(p)); },
};

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = await handle(
      new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : Buffer.concat(chunks) }),
      kv,
      { ADMIN_PIN: ADMIN_PIN || undefined },
    );
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  let file = normalize(join(ROOT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (url.pathname.startsWith('/o/')) file = join(ROOT, 'order.html'); // Scan to order (same as netlify.toml)
  else if (!existsSync(file) || url.pathname === '/') file = join(ROOT, 'index.html');
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, () => console.log(`Bowl Sowl local server on http://localhost:${PORT} (owner PIN ${ADMIN_PIN || 'not set'})`));
