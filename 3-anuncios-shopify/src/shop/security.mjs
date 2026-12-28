import { createHmac, timingSafeEqual } from 'node:crypto';
import { db, now } from '../core/db.mjs';
import { config } from '../core/config.mjs';
import { appSecret, proxyHops } from './settings.mjs';

const mac = (s) => createHmac('sha256', appSecret()).update(s).digest('base64url');
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Token `<id>.<caducidad en base36, 0 = no caduca>.<firma>`; `purpose` impide usar uno donde va otro. */
export function signToken(purpose, id, ttlSec = 0) {
  const exp = ttlSec ? Math.floor(Date.now() / 1000 + ttlSec).toString(36) : '0';
  return `${id}.${exp}.${mac(`${purpose}|${id}|${exp}`)}`;
}
export function readToken(purpose, token) {
  const m = /^([a-z]+_[a-z0-9]{8,40})\.([a-z0-9]{1,9})\.([\w-]{43})$/.exec(token || '');
  if (!m || !same(m[3], mac(`${purpose}|${m[1]}|${m[2]}`))) return null;
  return { id: m[1], expired: m[2] !== '0' && parseInt(m[2], 36) * 1000 < Date.now() };
}
export const orderUrl = (orderId) => `${config().publicUrl}/o/${signToken('order', orderId)}`;
export const confirmUrl = (orderId) => `${config().publicUrl}/confirm/${signToken('confirm', orderId, 48 * 3600)}`;

/** Cuenta en SQLite con la clave hasheada: sobrevive a reinicios y no guarda IPs ni correos. */
export function allow(bucket, key, max, windowSec) {
  const slot = Math.floor(Date.now() / 1000 / windowSec);
  const k = `rl:${bucket}:${mac(`rl|${key}`).slice(0, 22)}:${slot}`;
  const r = db().prepare(`INSERT INTO kv VALUES(?,'1',?) ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+1, updated_at=excluded.updated_at RETURNING value`).get(k, now());
  return Number(r.value) <= max;
}

export function clientIp(req) {
  const hops = proxyHops();
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return (hops > 0 && xff[xff.length - hops]) || req.socket.remoteAddress || 'unknown';
}

/** Un navegador siempre manda Origin en un POST; si no viene o no es el nuestro, se rechaza. */
export function sameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  const o = req.headers.origin;
  if (!o) return false;
  if (o === new URL(config().publicUrl).origin) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}

export const securityHeaders = {
  'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; font-src 'self'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  // `no-referrer` haría que los formularios manden Origin: null
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};
