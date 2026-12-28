// Piezas HTTP: lectura con tope, cabeceras de seguridad, mismo origen y límites de uso.
import { createHash, createHmac } from 'node:crypto';
import { safeEqual } from '../core/util.mjs';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.name = 'HttpError'; this.status = status; }
}

/** Lee el cuerpo sin pasar del tope, aunque Content-Length mienta o falte. */
export async function readBody(request, max) {
  if (Number(request.headers.get('content-length') || 0) > max) throw new HttpError(413, 'too large');
  if (!request.body) return '';
  const chunks = []; let size = 0;
  for await (const c of request.body) {
    size += c.byteLength;
    if (size > max) throw new HttpError(413, 'too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readForm(request) {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get('content-type') || '')) throw new HttpError(415, 'form expected');
  return new URLSearchParams(await readBody(request, 16 * 1024));
}

/**
 * Formularios solo desde nuestras páginas. Las páginas privadas llevan no-referrer y el navegador
 * manda entonces "Origin: null", por eso manda Sec-Fetch-Site cuando existe.
 */
export function sameOrigin(ctx, request) {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  return Boolean(origin) && [new URL(ctx.config.baseUrl).origin, new URL(request.url).origin].includes(origin);
}

/** x-client-ip lo ponen solo nuestros adaptadores (server.mjs y api/index.mjs), que borran el que venga de fuera. */
export function visitorKey(ctx, request) {
  let ip = request.headers.get('x-client-ip') || 'unknown';
  if (ip.includes(':') && !ip.startsWith('::ffff:')) ip = ip.split(':').slice(0, 4).join(':'); // en IPv6 cuenta la red /64
  const day = ctx.now().toISOString().slice(0, 10);
  return createHmac('sha256', ctx.config.appSecret || 'dev').update(`${day}|${ip}`).digest('hex').slice(0, 32);
}

/** Suma un uso. true si cabe en el tope del día; ante un fallo del almacén, false: nunca gastar sin contar. */
export async function hit(ctx, kind, who, limit) {
  const day = ctx.now().toISOString().slice(0, 10);
  let ok = false;
  try {
    await ctx.store.update('rateLimits', `${day}:${kind}:${who}`, (c) => {
      const count = (c?.count || 0) + 1;
      ok = count <= limit;
      return ok ? { day, kind, count } : undefined;
    });
  } catch { return false; }
  return ok;
}

/** Borra contadores de hace días. Lo llama el ciclo diario. */
export async function sweepLimits(ctx) {
  for (let back = 2; back <= 5; back++) {
    const day = new Date(ctx.now().getTime() - back * 86400000).toISOString().slice(0, 10);
    for (const r of await ctx.store.list('rateLimits', { where: { day }, limit: 300 })) await ctx.store.delete('rateLimits', r.id);
  }
}

/** Resend firma con Svix: HMAC-SHA256 en base64 de `${id}.${timestamp}.${cuerpo}`. */
export function verifySvix(secret, headers, rawBody, nowMs) {
  const id = headers.get('svix-id'); const ts = headers.get('svix-timestamp'); const sig = headers.get('svix-signature');
  if (!secret || !id || !sig || !/^\d+$/.test(ts || '') || Math.abs(nowMs / 1000 - Number(ts)) > 300) return false;
  const good = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${rawBody}`).digest('base64');
  return sig.split(' ').some((s) => s.startsWith('v1,') && safeEqual(s.slice(3), good));
}

export const styleHashes = (body) => [...String(body || '').matchAll(/<style>([\s\S]*?)<\/style>/g)]
  .map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);

const csp = (styles) => [
  "default-src 'none'", ["style-src 'self'", ...new Set(styles)].join(' '), "script-src 'self'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'",
  // Chrome aplica form-action también a la redirección que sigue al envío.
  "form-action 'self' https://checkout.stripe.com https://billing.stripe.com",
  "base-uri 'none'", "frame-ancestors 'none'",
].join('; ');

/** Última capa de toda respuesta, también de las que construye captación. */
export function secure(response, { isPrivate = false, https = true, styles = [] } = {}) {
  const h = new Headers(response.headers);
  const set = (k, v) => { if (!h.has(k)) h.set(k, v); };
  h.set('Content-Security-Policy', csp(styles));
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (https) h.set('Strict-Transport-Security', 'max-age=31536000');
  if (isPrivate) {
    h.set('Referrer-Policy', 'no-referrer');
    h.set('X-Robots-Tag', 'noindex, nofollow');
    h.set('Cache-Control', 'no-store');
  } else {
    set('Referrer-Policy', 'strict-origin-when-cross-origin');
    set('Cache-Control', response.status === 200 ? 'public, max-age=0, s-maxage=300' : 'no-store');
  }
  return new Response(response.body, { status: response.status, headers: h });
}

export const html = (body, status = 200, headers = {}) => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers } });
export const text = (body, type = 'text/plain') => new Response(body, { headers: { 'Content-Type': `${type}; charset=utf-8` } });
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export const redirect = (to) => new Response(null, { status: 303, headers: { Location: to } });
