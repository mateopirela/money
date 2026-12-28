import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const newId = (prefix) => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
export const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
export const normEmail = (e) => String(e || '').trim().toLowerCase();
export const isEmail = (e) => /^[^\s@<>"',;]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(e || '') && e.length <= 254;

/** "https://www.Zesty.com/x" -> "zesty.com". Devuelve null si no es un dominio público con nombre. */
export function normDomain(input) {
  let s = String(input || '').trim().toLowerCase();
  if (!s || s.length > 300) return null;
  try { s = new URL(/^https?:\/\//.test(s) ? s : `https://${s}`).hostname; } catch { return null; }
  s = s.replace(/^www\./, '').replace(/\.$/, '');
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,60}[a-z]$/.test(s)) return null;
  if (/\.(local|internal|localhost|test|example|invalid|arpa|onion)$/.test(s)) return null;
  return s;
}

/** Lunes (UTC) de la semana de `d`, como YYYY-MM-DD. Es la clave de semana en todo el producto. */
export function weekKey(d = new Date()) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}
export const addDays = (d, n) => new Date(new Date(d).getTime() + n * 86400000);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Solo deja pasar enlaces https; lo demás se vuelve '#'. Úsalo con esc() en atributos. */
export const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : '#'; } catch { return '#'; } };

/** Token firmado: propósito + id, con caducidad opcional en ms. */
export function signToken(secret, purpose, id, expiresAt = 0, issuedAt = 0) {
  if (!secret) throw new Error('falta APP_SECRET');
  const body = Buffer.from(JSON.stringify([purpose, id, expiresAt, issuedAt])).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
export const verifyToken = (secret, purpose, token, now) => readToken(secret, purpose, token, now)?.id ?? null;
/** Como verifyToken, pero devuelve también cuándo se emitió, para poder anular enlaces anteriores a una fecha. */
export function readToken(secret, purpose, token, now = Date.now()) {
  if (!secret) return null;
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac) return null;
  if (!safeEqual(mac, createHmac('sha256', secret).update(body).digest('base64url'))) return null;
  try {
    const [p, id, exp, issuedAt] = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p === purpose && (!exp || exp > now) ? { id, issuedAt: issuedAt || 0 } : null;
  } catch { return null; }
}
export function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
