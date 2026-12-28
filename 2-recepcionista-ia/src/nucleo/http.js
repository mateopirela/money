// Enrutador mínimo. Cada módulo exporta rutas = [[metodo, '/patron/:param', manejador]].
// manejador(ctx, req) -> { estado?, cabeceras?, html?|json?|texto?, redirigir? }
import { ErrorHttp } from './util.js';

const MAX_CUERPO = 1_000_000;
const SEGURAS = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'self' https://checkout.stripe.com https://billing.stripe.com; frame-ancestors 'none'; base-uri 'none'",
};

function casar(patron, ruta) {
  const a = patron.split('/'), b = ruta.split('/');
  if (a.length !== b.length) return null;
  const p = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] === ':') { try { p[a[i].slice(1)] = decodeURIComponent(b[i]); } catch { return null; } }
    else if (a[i] !== b[i]) return null;
  }
  return p;
}

export async function despachar(ctx, { metodo, url, cabeceras, crudo = Buffer.alloc(0), ip = '' }) {
  const u = new URL(url, ctx.config.urlPublica);
  const ruta = u.pathname.length > 1 ? u.pathname.replace(/\/$/, '') : '/';
  const buscado = metodo === 'HEAD' ? 'GET' : metodo;
  for (const [m, patron, manejador] of ctx.rutas) {
    if (m !== buscado) continue;
    const params = casar(patron, ruta);
    if (!params) continue;
    const req = {
      metodo, ruta, params, query: Object.fromEntries(u.searchParams), cabeceras, crudo, ip,
      json() { try { return JSON.parse(crudo.toString('utf8')); } catch { throw new ErrorHttp(400, 'JSON no válido'); } },
      formulario() { return Object.fromEntries(new URLSearchParams(crudo.toString('utf8'))); },
      cookies: Object.fromEntries((cabeceras.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((c) => c.length === 2)),
    };
    try { return normalizar(await manejador(ctx, req)); } catch (e) {
      if (e instanceof ErrorHttp || (e.estado >= 400 && e.estado < 500)) return normalizar({ estado: e.estado, json: { error: e.message } });
      console.error(`${metodo} ${patron}:`, e.message); // el patrón, nunca la URL: puede llevar tokens
      return normalizar({ estado: 500, json: { error: 'internal error' } });
    }
  }
  return normalizar({ estado: 404, texto: 'Not found' });
}

function normalizar(r = {}) {
  const cabeceras = { ...SEGURAS, ...(r.cabeceras ?? {}) };
  let cuerpo = '', estado = r.estado ?? 200;
  if (r.redirigir) { estado = r.estado ?? 303; cabeceras.location = r.redirigir; }
  else if (r.html !== undefined) { cabeceras['content-type'] ??= 'text/html; charset=utf-8'; cuerpo = r.html; }
  else if (r.json !== undefined) { cabeceras['content-type'] ??= 'application/json; charset=utf-8'; cuerpo = JSON.stringify(r.json); }
  else { cabeceras['content-type'] ??= 'text/plain; charset=utf-8'; cuerpo = r.texto ?? ''; }
  return { estado, cabeceras, cuerpo };
}

// Adaptador para node:http y para funciones de Vercel (misma firma req, res).
export function manejadorNode(obtenerCtx) {
  return async (req, res) => {
    const trozos = []; let total = 0;
    for await (const t of req) {
      total += t.length;
      if (total > MAX_CUERPO) { res.writeHead(413).end(); return; }
      trozos.push(t);
    }
    const r = await despachar(await obtenerCtx(), {
      metodo: req.method, url: req.url, cabeceras: req.headers, crudo: Buffer.concat(trozos),
      ip: String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? '').split(',')[0].trim(),
    });
    res.writeHead(r.estado, r.cabeceras).end(req.method === 'HEAD' ? undefined : r.cuerpo);
  };
}
