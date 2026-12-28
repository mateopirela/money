// Límite por IP, CSRF, lectura de cuerpos y cabeceras.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { get } from '../db.mjs';

/** Clave propia de la web, creada una vez y guardada en la base. */
function secret(ctx) {
  ctx.db.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)').run('web.secret', JSON.stringify(randomBytes(32).toString('hex')));
  return Buffer.from(JSON.parse(get(ctx.db, "SELECT value FROM settings WHERE key='web.secret'").value), 'hex');
}
export const mac = (ctx, purpose, value) => createHmac('sha256', secret(ctx)).update(`${purpose}\0${value}`).digest('base64url');
export function sameText(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Datos firmados con caducidad. El propósito impide usar un token de un sitio en otro. */
export function seal(ctx, purpose, value, ttlMs) {
  const body = Buffer.from(JSON.stringify([value, ctx.now().getTime() + ttlMs])).toString('base64url');
  return `${body}.${mac(ctx, purpose, body)}`;
}
export function unseal(ctx, purpose, token) {
  const [body, sig, extra] = String(token || '').split('.');
  if (!body || !sig || extra !== undefined || !sameText(sig, mac(ctx, purpose, body))) return null;
  try {
    const [value, exp] = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return exp > ctx.now().getTime() ? value : null;
  } catch { return null; }
}
const DAY = 86_400_000;
export const csrfToken = (ctx, scope) => seal(ctx, 'csrf', scope, DAY);
export const csrfOk = (ctx, scope, token) => unseal(ctx, 'csrf', token) === scope;

/** El navegador pone Origin y Sec-Fetch-Site; una página ajena no puede falsearlos. */
export function sameOrigin(ctx, req) {
  const site = req.headers['sec-fetch-site'];
  // El informe lleva «no-referrer», y con eso el navegador manda «Origin: null» también a su propio sitio.
  if (site) return site === 'same-origin' || site === 'none';
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(ctx.config.baseUrl).origin || (origin !== 'null' && new URL(origin).host === req.headers.host); } catch { return false; }
}

/** trustedProxies = cuántos proxies propios hay delante. Con 0 se ignora X-Forwarded-For, que cualquiera puede escribir. */
export function clientIp(ctx, req) {
  const hops = Number(ctx.config.trustedProxies) || 0;
  let ip = req.socket.remoteAddress || 'unknown';
  if (hops > 0) {
    const chain = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (chain.length >= hops) ip = chain[chain.length - hops];
  }
  ip = ip.replace(/^::ffff:/, '');
  // En IPv6 un solo usuario tiene un /64 entero.
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}

export function createLimiter(ctx, { maxKeys = 20_000 } = {}) {
  const hits = new Map();
  const allow = (key, limit, windowMs) => {
    const t = ctx.now().getTime();
    let h = hits.get(key);
    if (!h || h.until <= t) {
      if (hits.size >= maxKeys) {
        for (const [k, v] of hits) if (v.until <= t) hits.delete(k);
        while (hits.size >= maxKeys) hits.delete(hits.keys().next().value);
      }
      h = { n: 0, until: t + windowMs };
      hits.set(key, h);
    }
    return ++h.n <= limit;
  };
  /** Devuelve un uso: el que resultó legítimo no gasta límite. */
  allow.giveBack = (key) => { const h = hits.get(key); if (h?.n > 0) h.n--; };
  return allow;
}

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > limit) return reject(new HttpError(413, 'cuerpo demasiado grande'));
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { req.pause(); reject(new HttpError(413, 'cuerpo demasiado grande')); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    req.on('aborted', () => reject(new HttpError(400, 'petición cortada')));
  });
}

export async function readForm(req) {
  if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'tipo no admitido');
  const out = Object.create(null);
  for (const [k, v] of new URLSearchParams((await readBody(req, 16_384)).toString('utf8'))) if (!(k in out)) out[k] = v.replace(/\u0000/g, '');
  return out;
}

/** Sin JavaScript salvo en la portada, que carga la escena en 3D desde este mismo sitio. Los informes traen su hoja de estilo dentro, y solo ellos la pueden usar. */
export function headersFor(ctx, { inlineStyle = false, script = false } = {}) {
  return {
    // form-action incluye Stripe porque Chrome aplica la regla también a la redirección que sigue al formulario.
    'Content-Security-Policy': `default-src 'none'; script-src ${script ? "'self'" : "'none'"}; style-src 'self'${inlineStyle ? " 'unsafe-inline'" : ''}; img-src 'self' data:; font-src 'self'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com; base-uri 'none'; frame-ancestors 'none'`,
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    ...(ctx.config.baseUrl.startsWith('https:') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
}
