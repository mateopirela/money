// Servidor propio (Docker o local): adapta node:http a handleRequest.
// Con TRUST_PROXY=true toma la dirección del visitante del último salto de X-Forwarded-For; úsalo solo detrás de un proxy.
// Detrás de un proxy y sin la variable, todos los visitantes comparten los límites diarios: el registro lo avisa.
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { createContext } from './core/context.mjs';
import { handleRequest } from './web/app.mjs';

export function makeServer(ctx, { trustProxy = ctx.config.trustProxy } = {}) {
  let warned = false;
  ctx.waitUntil ??= () => {}; // el proceso sigue vivo: basta con dejar correr la promesa
  return createServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const forwarded = trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() : '';
      if (!trustProxy && !warned && req.headers['x-forwarded-for']) { warned = true; ctx.log('server.proxy_not_trusted', { hint: 'TRUST_PROXY' }); }
      headers.set('x-client-ip', forwarded || req.socket.remoteAddress || 'unknown');
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      // El origen es siempre el configurado; la cabecera Host la controla el visitante.
      const request = new Request(new URL(req.url.replace(/^\/+/, '/'), ctx.config.baseUrl), {
        method: req.method, headers, ...(hasBody ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
      });
      const response = await handleRequest(ctx, request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).pipe(res); else res.end();
    } catch (e) {
      ctx.log('server.error', { error: e?.name });
      if (!res.headersSent) res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Bad request');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ctx = await createContext();
  const server = makeServer(ctx);
  server.requestTimeout = 60_000;
  server.listen(ctx.config.port, () => ctx.log('server.ready', { port: ctx.config.port }));
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 10_000).unref(); });
}
