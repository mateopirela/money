// Servidor local: mismo handle() que en Vercel, con el almacén en un archivo.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { makeCtx } from '../core/util.mjs';
import { FileStore } from '../core/store.mjs';
import { handle } from './app.mjs';

const port = Number(process.env.PORT || 3000);
const store = new FileStore(process.env.LSE_STORE || new URL('../../.local/store.json', import.meta.url).pathname);
const STATIC = { '/archivo.woff2': 'font/woff2', '/favicon.svg': 'image/svg+xml', '/archivo-OFL.txt': 'text/plain' };

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (STATIC[url.pathname]) { res.writeHead(200, { 'content-type': STATIC[url.pathname] }); return res.end(await readFile(new URL(`public${url.pathname}`, import.meta.url))); }
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req);
    const headers = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
    const r = await handle(new Request(url, { method: req.method, headers, body, duplex: 'half' }), makeCtx({ store }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { console.error(e); res.writeHead(500); res.end('error'); }
}).listen(port, () => console.log(`http://localhost:${port}`));
