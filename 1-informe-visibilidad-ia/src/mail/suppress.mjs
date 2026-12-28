// Lista de supresión: permanente. No existe función para quitar a nadie.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { all, get, tx, logEvent } from '../db.mjs';
import { normalizeEmail, normalizeDomain, domainOf, baseAddress, isFreeDomain } from './address.mjs';

const FINAL_STATE = { bounced: 'bounced', not_interested: 'not_interested', wrong_person: 'not_interested' };

// Lo que no es una petición de silencio solo afecta a esa dirección. Todo lo demás es una baja del negocio entero.
const ONLY_ADDRESS = Object.keys(FINAL_STATE);

/** Direcciones y dominios del negocio al que pertenece v: los de sus prospectos y los de quien comparte dominio con ellos. */
function wholeBusiness(ctx, value) {
  const own = domainOf(normalizeEmail(ctx.config.mail.from) || 'x@localhost');
  const hostOf = (d) => normalizeDomain(d)?.replace(/^www\./, '');
  const usable = (d) => d && !isFreeDomain(d) && d !== own;
  const rows = all(ctx.db, 'SELECT p.id, lower(p.contact_email) AS email, b.domain FROM prospects p JOIN businesses b ON b.id=p.business_id')
    .map((r) => ({ id: r.id, email: normalizeEmail(r.email), site: hostOf(r.domain) }));
  const hosts = (r) => [r.site, r.email && domainOf(r.email)].filter(usable);
  const isEmail = value.includes('@');
  const written = isEmail ? new Set(all(ctx.db, "SELECT DISTINCT prospect_id AS id FROM messages WHERE direction='out' AND prospect_id IS NOT NULL AND lower(to_addr)=?", value).map((m) => m.id)) : new Set();
  const domains = new Set([hostOf(isEmail ? domainOf(value) : value)].filter(usable));
  for (const r of rows) if (isEmail && (written.has(r.id) || (r.email && baseAddress(r.email) === baseAddress(value)))) hosts(r).forEach((d) => domains.add(d));
  const members = rows.filter((r) => hosts(r).some((h) => [...domains].some((d) => matchesDomain(h, d))));
  return { ids: new Set(members.map((r) => r.id)), values: [...domains, ...members.map((r) => r.email).filter(Boolean)] };
}

/** Una baja vale para todo el negocio: su dominio, sus demás sedes y los buzones personales de sus contactos. */
export function suppress(ctx, emailOrDomain, reason) {
  const isEmail = String(emailOrDomain).replace(/^\s*@/, '').includes('@');
  const value = isEmail ? normalizeEmail(emailOrDomain) : normalizeDomain(emailOrDomain);
  if (!value) throw new TypeError('Ni correo ni dominio válido');
  const at = ctx.now().toISOString();
  const state = FINAL_STATE[reason] || 'unsubscribed';
  const optOut = !ONLY_ADDRESS.includes(reason);
  const own = isEmail ? [value, baseAddress(value)] : [value];
  const run = () => {
    const business = optOut ? wholeBusiness(ctx, value) : { ids: new Set(), values: [] };
    const values = [...new Set([...own, ...business.values])];
    // Una baja pesa más que un «no» o un «persona equivocada» ya anotados.
    const save = ctx.db.prepare(`INSERT INTO suppressions (value,reason,created_at) VALUES (?,?,?) ON CONFLICT(value) DO ${optOut ? "UPDATE SET reason=excluded.reason WHERE reason IN ('not_interested','wrong_person')" : 'NOTHING'}`);
    let added = 0;
    for (const v of values) added += Number(save.run(v, String(reason || 'unspecified'), at).changes);
    const rows = all(ctx.db, 'SELECT id, state, contact_email FROM prospects');
    for (const p of rows) {
      const email = normalizeEmail(p.contact_email);
      if (!business.ids.has(p.id) && !(email && (isEmail ? values.includes(baseAddress(email)) : matchesDomain(domainOf(email), value)))) continue;
      // Un cliente conserva su estado; una baja explícita pesa más que un rebote o un «no» anterior.
      const next = p.state === 'customer' || p.state === 'unsubscribed' ? p.state : state;
      ctx.db.prepare('UPDATE prospects SET state=?, next_touch_at=NULL, updated_at=? WHERE id=?').run(next, at, p.id);
    }
    if (added) logEvent(ctx, 'suppressed', null, { reason, kind: isEmail ? 'email' : 'domain' });
    return added > 0;
  };
  return ctx.db.isTransaction ? run() : tx(ctx.db, run);
}

const matchesDomain = (domain, parent) => domain === parent || domain.endsWith(`.${parent}`);

/** Motivos por los que no se escribe a esa dirección. Vacío si se puede. */
function reasons(ctx, email) {
  const value = normalizeEmail(email);
  if (!value) return ['invalid'];
  const labels = domainOf(value).split('.');
  const candidates = [value, baseAddress(value), ...labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'))];
  return all(ctx.db, `SELECT reason FROM suppressions WHERE value IN (${candidates.map(() => '?').join(',')})`, ...candidates).map((r) => r.reason);
}

/** Ante una dirección ilegible contesta true: no se escribe. */
export const isSuppressed = (ctx, email) => reasons(ctx, email).length > 0;

/** ¿Hay que callar ante este destinatario? Tras una baja, solo quien tiene un pedido sigue recibiendo correo. */
export function silenced(ctx, { to, prospectId, customerId, final }) {
  if (hasOrder(ctx, customerId)) return false;
  if (prospectId && get(ctx.db, "SELECT 1 FROM prospects WHERE id=? AND state='unsubscribed'", prospectId)) return true;
  // La despedida a quien dijo «no soy yo» sale aunque eso mismo lo haya suprimido.
  return reasons(ctx, to).some((r) => !(final && r === 'wrong_person'));
}
export const hasOrder = (ctx, customerId) => Boolean(customerId && get(ctx.db, 'SELECT 1 FROM orders WHERE customer_id=?', customerId));

function keys(config) {
  if (!/^[0-9a-f]{64}$/i.test(config.encryptionKey || '')) throw new Error('ENCRYPTION_KEY debe ser de 32 bytes en hex');
  const okm = Buffer.from(hkdfSync('sha256', Buffer.from(config.encryptionKey, 'hex'), '', 'unsubscribe-v1', 64));
  return { mac: okm.subarray(0, 32), enc: okm.subarray(32) };
}
const ivFor = (mac, email) => createHmac('sha256', mac).update(email).digest().subarray(0, 12);

/** Token estable por dirección y cifrado: la URL no deja ver el correo. No caduca. */
export function unsubscribeToken(ctx, email) {
  const value = normalizeEmail(email);
  if (!value) throw new TypeError('Correo no válido');
  const { mac, enc } = keys(ctx.config);
  const iv = ivFor(mac, value);
  const cipher = createCipheriv('aes-256-gcm', enc, iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function verifyUnsubscribeToken(ctx, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,600}$/.test(token)) return null;
  const { mac, enc } = keys(ctx.config);
  const raw = Buffer.from(token, 'base64url');
  try {
    const d = createDecipheriv('aes-256-gcm', enc, raw.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(raw.subarray(12, 28));
    const email = Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
    return timingSafeEqual(ivFor(mac, email), raw.subarray(0, 12)) ? email : null;
  } catch { return null; }
}

export const unsubscribeUrl = (ctx, email) => `${ctx.config.baseUrl}/u/${unsubscribeToken(ctx, email)}`;
