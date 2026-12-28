import { createHmac, timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const readJson = (rel) => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8'));
export const niches = () => readJson('config/niches.json');
export const niche = (id) => niches().find((n) => n.id === id) ?? null;

// Semana ISO: 2026-W53. Ordena bien como texto.
export function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const w = Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(w).padStart(2, '0')}`;
}

export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const newId = () => randomBytes(12).toString('hex');
export const normEmail = (s) => {
  const e = String(s ?? '').trim().toLowerCase();
  return e.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(e) ? e : null;
};

// Enlaces firmados: el propósito forma parte de la firma, así un enlace de baja no abre una lista.
const mac = (secret, purpose, body) => createHmac('sha256', secret).update(`${purpose}.${body}`).digest('base64url');
export function sign(secret, purpose, payload, expiresAt = null) {
  if (!secret || secret.length < 32) throw new Error('LSE_SECRET debe tener 32 caracteres o más');
  const body = Buffer.from(JSON.stringify({ p: payload, e: expiresAt })).toString('base64url');
  return `${body}.${mac(secret, purpose, body)}`;
}
export function verify(secret, purpose, token, now = Date.now()) {
  const [body, m, extra] = String(token ?? '').split('.');
  if (!body || !m || extra !== undefined) return null;
  const want = Buffer.from(mac(secret, purpose, body)), got = Buffer.from(m);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const { p, e } = JSON.parse(Buffer.from(body, 'base64url').toString());
  return e && now > e ? null : p;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function pool(items, n, fn) {
  const q = items.entries(), out = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { for (const [i, x] of q) out[i] = await fn(x, i); }));
  return out;
}

// Dependencias que reciben todos los agentes. Las pruebas pasan las suyas.
export function makeCtx(over = {}) {
  return { env: process.env, fetch: globalThis.fetch, now: () => new Date(), log: (...a) => console.log(...a), ...over };
}
