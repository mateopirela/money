import { get } from '../db.mjs';

export const HOUR = 3.6e6;
export const DAY = 24 * HOUR;
export const parse = (s, d = {}) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const slugify = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const E = 'America/New_York', C = 'America/Chicago', M = 'America/Denver', P = 'America/Los_Angeles', A = 'America/Phoenix';
// Estados con dos husos llevan ambos: el horario tiene que valer en los dos.
const STATES = {
  AL: ['Alabama', C], AK: ['Alaska', 'America/Anchorage'], AZ: ['Arizona', A], AR: ['Arkansas', C], CA: ['California', P], CO: ['Colorado', M],
  CT: ['Connecticut', E], DE: ['Delaware', E], DC: ['District of Columbia', E], FL: ['Florida', E, C], GA: ['Georgia', E], HI: ['Hawaii', 'Pacific/Honolulu'],
  ID: ['Idaho', M, P], IL: ['Illinois', C], IN: ['Indiana', E, C], IA: ['Iowa', C], KS: ['Kansas', C, M], KY: ['Kentucky', E, C], LA: ['Louisiana', C],
  ME: ['Maine', E], MD: ['Maryland', E], MA: ['Massachusetts', E], MI: ['Michigan', E, C], MN: ['Minnesota', C], MS: ['Mississippi', C], MO: ['Missouri', C],
  MT: ['Montana', M], NE: ['Nebraska', C, M], NV: ['Nevada', P], NH: ['New Hampshire', E], NJ: ['New Jersey', E], NM: ['New Mexico', M], NY: ['New York', E],
  NC: ['North Carolina', E], ND: ['North Dakota', C, M], OH: ['Ohio', E], OK: ['Oklahoma', C], OR: ['Oregon', P, M], PA: ['Pennsylvania', E], RI: ['Rhode Island', E],
  SC: ['South Carolina', E], SD: ['South Dakota', C, M], TN: ['Tennessee', C, E], TX: ['Texas', C, M], UT: ['Utah', M], VT: ['Vermont', E], VA: ['Virginia', E],
  WA: ['Washington', P], WV: ['West Virginia', E], WI: ['Wisconsin', C], WY: ['Wyoming', M],
};
const BY_NAME = Object.fromEntries(Object.entries(STATES).map(([k, v]) => [v[0].toLowerCase(), k]));
/** 'Florida' o 'fl' → 'FL'; null si no es un estado de EE. UU. */
export function stateCode(s) {
  const v = String(s || '').trim();
  return STATES[v.toUpperCase()] ? v.toUpperCase() : BY_NAME[v.toLowerCase()] || null;
}
export const timezonesOf = (state) => STATES[stateCode(state)]?.slice(1) || [];

const SHARED = /(^|\.)(facebook|instagram|google|goo|linktr|wixsite|squarespace|weebly|wordpress|blogspot|godaddysites|business|yelp|linkedin|youtube|tiktok|x|twitter|healthgrades|zocdoc|webflow|square)\.(com|ee|gl|site|io|net)$|\.(wixsite|square)\.\w+$/;
/** Dominio propio de una web, sin www. null si es una página dentro de una plataforma ajena. */
export function ownDomain(website) {
  try {
    const host = new URL(/^https?:/i.test(website) ? website : `https://${website}`).hostname.toLowerCase().replace(/^www\d?\./, '').replace(/\.$/, '');
    return !host.includes('.') || SHARED.test(host) || /^[\d.]+$/.test(host) ? null : host;
  } catch { return null; }
}
export const FREEMAIL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|comcast|verizon|att|bellsouth|sbcglobal|protonmail|proton|gmx|zoho|earthlink|cox|charter)\.(com|net|me)$/;
/** ¿El buzón pertenece al negocio? Vale el mismo dominio o el dominio padre de un subdominio propio. */
export function sameCompany(emailDomain, domain) {
  if (!emailDomain || !domain || FREEMAIL.test(emailDomain)) return false;
  return emailDomain === domain || (emailDomain.split('.').length >= 2 && domain.endsWith(`.${emailDomain}`)) || emailDomain.endsWith(`.${domain}`);
}
export const EMAIL = /^[a-z0-9](?:[a-z0-9._%+'-]{0,62}[a-z0-9_+-])?@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/;
export const normEmail = (e) => String(e || '').trim().toLowerCase();

/** Mira la tabla directamente: correo, dominio (y sus padres) o 'business:<id>'. */
export function suppressedRow(ctx, { email, domain, businessId } = {}) {
  const values = [];
  for (const d of [normEmail(email).split('@')[1], domain].filter(Boolean)) {
    const parts = d.toLowerCase().split('.');
    for (let i = 0; i < parts.length - 1; i++) values.push(parts.slice(i).join('.'), `@${parts.slice(i).join('.')}`, `domain:${parts.slice(i).join('.')}`);
  }
  if (email) values.push(normEmail(email), `email:${normEmail(email)}`);
  if (businessId) values.push(`business:${businessId}`);
  if (!values.length) return null;
  return get(ctx.db, `SELECT value, reason FROM suppressions WHERE lower(value) IN (${values.map(() => '?').join(',')}) LIMIT 1`, ...values) || null;
}

export const getSetting = (ctx, key, d = null) => { const r = get(ctx.db, 'SELECT value FROM settings WHERE key=?', key); return r ? parse(r.value, d) : d; };
export const setSetting = (ctx, key, value) => ctx.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));

/** Intervalo de Wilson al 95 %. */
export function wilson(k, n) {
  if (!n) return { low: 0, high: 1 };
  const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), s = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return { low: Math.max(0, (c - s) / d), high: Math.min(1, (c + s) / d) };
}
