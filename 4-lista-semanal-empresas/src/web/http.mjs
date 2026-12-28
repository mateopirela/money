// Adapta node:http a handle(). Lo usan el servidor local y el de producción.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { makeCtx } from '../core/util.mjs';
import { handle } from './app.mjs';

const STATIC = { '/schibsted.woff2': 'font/woff2', '/favicon.svg': 'image/svg+xml', '/schibsted-OFL.txt': 'text/plain', '/scene.js': 'text/javascript; charset=utf-8', '/city.webp': 'image/webp', '/citym.webp': 'image/webp' };

export const makeServer = (store) => createServer(async (req, res) => {
  try {
    const url = new URL(req.url.replace(/^\/+/, '/'), `http://${req.headers.host}`);
    if (STATIC[url.pathname]) { res.writeHead(200, { 'content-type': STATIC[url.pathname], 'cache-control': url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=86400', 'x-content-type-options': 'nosniff' }); return res.end(await readFile(new URL(`public${url.pathname}`, import.meta.url))); }
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req);
    const headers = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
    const r = await handle(new Request(url, { method: req.method, headers, body, duplex: 'half' }), makeCtx({ store }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { console.error(e?.message); if (!res.headersSent) res.writeHead(500); res.end('error'); }
});
