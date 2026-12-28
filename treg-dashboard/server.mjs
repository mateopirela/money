// Local dashboard for treg. Binds to this machine only. The treg token stays in
// the treg CLI's own config: calls go through the CLI and never reach the browser.
import http from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT || 4848);
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TREG = process.env.TREG_BIN || path.join(homedir(), '.local/bin/treg');
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const ID = /^[a-z0-9][A-Za-z0-9._:-]*$/;
const cache = new Map();

async function catalog(p, ttl = 3600e3) {
  const hit = cache.get(p);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  const r = await fetch('https://treg.to/catalog/' + p, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw Object.assign(new Error(`treg answered ${r.status}`), { status: r.status });
  const data = await r.json();
  if (cache.size > 300) cache.clear();
  cache.set(p, { at: Date.now(), data });
  return data;
}

const treg = (args, timeout = 60000) => new Promise((resolve) => {
  execFile(TREG, ['--json', ...args], { timeout, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
    let data = null;
    try { data = JSON.parse(stdout); } catch {}
    resolve({ ok: !err, data, text: data ? null : stdout, stderr: stderr.trim(), timedOut: !!err?.killed });
  });
});

async function body(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 2e6) throw Object.assign(new Error('Request too large'), { status: 413 }); }
  return JSON.parse(s || '{}');
}

async function api(req, url) {
  const [, , route, arg] = url.pathname.split('/').map(decodeURIComponent);
  if (req.method === 'POST' && route === 'call') {
    const { id, query = {}, body: data, method, cap, wait } = await body(req);
    if (!ID.test(id || '')) throw Object.assign(new Error('Bad tool id'), { status: 400 });
    if (!(cap >= 0 && cap <= 25)) throw Object.assign(new Error('Set a spending cap between $0 and $25'), { status: 400 });
    const args = ['call', id, '-H', `X-Treg-Route-Max-Cost: ${Number(cap)}`];
    if (/^(GET|POST|PUT|PATCH|DELETE)$/.test(method || '')) args.push('--method', method);
    for (const [k, v] of Object.entries(query)) for (const x of [v].flat()) args.push(`--query=${k}=${x}`);
    if (data !== undefined) args.push(`--data=${JSON.stringify(data)}`);
    if (wait) args.push('--await', '--timeout', '900');
    return treg(args, wait ? 920000 : 180000);
  }
  if (req.method !== 'GET') throw Object.assign(new Error('Not allowed'), { status: 405 });
  if (route === 'platforms') return catalog('platforms');
  if (route === 'platform' && ID.test(arg || '')) return catalog('platforms/' + encodeURIComponent(arg));
  if (route === 'endpoint' && ID.test(arg || '')) return catalog('endpoints/' + encodeURIComponent(arg));
  if (route === 'search') return catalog('search?limit=60&q=' + encodeURIComponent(url.searchParams.get('q') || ''));
  if (route === 'balance') {
    const r = await treg(['balance']);
    if (!r.ok) throw new Error(r.stderr || 'Could not read the balance');
    return { usd: r.data?.balance_usd };
  }
  if (route === 'calls') {
    const r = await treg(['calls', '--limit', '50']);
    if (!r.ok) throw new Error(r.stderr || 'Could not read recent calls');
    return r.data;
  }
  throw Object.assign(new Error('Not found'), { status: 404 });
}

http.createServer(async (req, res) => {
  const send = (code, type, b) => {
    res.writeHead(code, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'self'; img-src https: data:; media-src https:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
    res.end(b);
  };
  try {
    // Refuse other hostnames (DNS rebinding) and requests made by other sites.
    if (!HOSTS.has(req.headers.host)) return send(403, 'text/plain', 'Forbidden');
    const url = new URL(req.url, 'http://' + req.headers.host);
    if (url.pathname.startsWith('/api/')) {
      if (req.headers['x-dashboard'] !== '1') return send(403, 'text/plain', 'Forbidden');
      return send(200, 'application/json', JSON.stringify(await api(req, url)));
    }
    const name = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
    const file = await readFile(path.join(PUB, name)).catch(() => null);
    if (!file) return send(404, 'text/plain', 'Not found');
    send(200, TYPES[path.extname(name)] || 'application/octet-stream', file);
  } catch (e) {
    send(e.status || 502, 'application/json', JSON.stringify({ error: e.message }));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`treg dashboard: http://localhost:${PORT}`));
