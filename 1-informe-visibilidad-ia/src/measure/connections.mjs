// Credenciales de la web del cliente: cifradas con AES-256-GCM y atadas a su identificador.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { get, logEvent } from '../db.mjs';
import { assertPublicUrl, safeFetch } from './safefetch.mjs';

function keyOf(config) {
  if (!/^[0-9a-f]{64}$/i.test(config.encryptionKey || '')) throw new Error('ENCRYPTION_KEY debe tener 32 bytes en hexadecimal');
  return Buffer.from(config.encryptionKey, 'hex');
}
export function encrypt(config, text, aad) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(config), iv).setAAD(Buffer.from(aad));
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), data].map((x) => (typeof x === 'string' ? x : x.toString('base64url'))).join('.');
}
export function decrypt(config, blob, aad) {
  const [v, iv, tag, data] = String(blob).split('.');
  if (v !== 'v1') throw new Error('Formato cifrado desconocido');
  const d = createDecipheriv('aes-256-gcm', keyOf(config), Buffer.from(iv, 'base64url'), { authTagLength: 16 }).setAAD(Buffer.from(aad)).setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}

const slot = (customerId) => `connection:${customerId}`;
const userError = (message, code) => Object.assign(new Error(message), { code, public: true });
export const basicAuth = (c) => `Basic ${Buffer.from(`${c.username}:${c.password}`).toString('base64')}`;

/** Guarda el acceso a WordPress (contraseña de aplicación). Los errores con `public` se pueden enseñar al cliente. */
export async function saveConnection(ctx, customerId, { type, url, username, appPassword, applicationPassword, app_password: snake, password } = {}) {
  if (!get(ctx.db, 'SELECT 1 FROM customers WHERE id=?', customerId)) throw new Error('No existe el cliente');
  if (type !== 'wordpress') throw userError('We can only connect to WordPress sites for now.', 'unsupported');
  const secret = String(appPassword || applicationPassword || snake || password || '').trim();
  const user = String(username || '').trim();
  if (!user || !secret || user.includes(':') || user.length > 200 || secret.length > 200) throw userError('Enter your WordPress username and an application password.', 'missing');
  const typed = /^[a-z][a-z0-9+.-]*:/i.test(String(url || '').trim()) ? String(url).trim() : `https://${String(url || '').trim()}`;
  const start = await assertPublicUrl(ctx, typed, { httpsOnly: true }).catch((e) => { throw Object.assign(e, { public: true }); });
  let base = `${start.origin}${start.pathname.replace(/\/(?:wp-admin|wp-login\.php|wp-json).*$/, '').replace(/\/+$/, '')}`;
  keyOf(ctx.config);

  // Se resuelve antes la redirección a www (sin credenciales): nunca se envían a otro dominio.
  const bare = (h) => h.replace(/^www\./, '');
  try {
    const r = await safeFetch(ctx, `${base}/wp-json/`, { httpsOnly: true, maxBytes: 200_000 });
    if (bare(new URL(r.url).hostname) === bare(start.hostname) && /\/wp-json\/?$/.test(new URL(r.url).pathname)) base = r.url.replace(/\/wp-json\/?(?:[?#].*)?$/, '');
  } catch { /* se comprueba a continuación */ }
  const conn = { type, url: base, username: user, password: secret };
  let verified = false;
  try {
    const me = await safeFetch(ctx, `${base}/wp-json/wp/v2/users/me?context=edit`, { httpsOnly: true, credentials: true, headers: { authorization: basicAuth(conn), accept: 'application/json' } });
    if (me.status === 401 || me.status === 403) throw userError('WordPress did not accept that username and application password.', 'refused');
    if (me.status === 200) {
      const caps = JSON.parse(me.text).capabilities || {};
      if (!caps.publish_pages) throw userError('That WordPress user cannot publish pages. Use an Editor or Administrator account.', 'no_permission');
      verified = true;
    }
  } catch (err) { if (err.public) throw err; }
  ctx.db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(slot(customerId), encrypt(ctx.config, JSON.stringify(conn), slot(customerId)));
  logEvent(ctx, 'connection.saved', `customer:${customerId}`, { type, verified });
  return { ok: true, type, url: base, verified };
}

export function loadConnection(ctx, customerId) {
  const row = customerId == null ? null : get(ctx.db, 'SELECT value FROM settings WHERE key=?', slot(customerId));
  return row ? JSON.parse(decrypt(ctx.config, row.value, slot(customerId))) : null;
}
export function removeConnection(ctx, customerId) { ctx.db.prepare('DELETE FROM settings WHERE key=?').run(slot(customerId)); }
