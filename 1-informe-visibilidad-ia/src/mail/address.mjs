// Direcciones y cabeceras. Compartido por el resto de src/mail.
import { domainToASCII } from 'node:url';

const FREE = new Set(('gmail.com googlemail.com yahoo.com ymail.com rocketmail.com aol.com outlook.com hotmail.com live.com msn.com icloud.com me.com mac.com '
  + 'proton.me protonmail.com pm.me gmx.com mail.com zoho.com comcast.net att.net sbcglobal.net bellsouth.net verizon.net cox.net charter.net '
  + 'spectrum.net earthlink.net frontier.com tampabay.rr.com roadrunner.com yahoo.es hotmail.es outlook.es').split(' '));

export const isFreeDomain = (d) => FREE.has(d);

export function normalizeDomain(value) {
  const d = domainToASCII(String(value || '').trim().toLowerCase().replace(/^@/, '').replace(/\.$/, ''));
  return /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null;
}

/** 'Ana <Ana@X.com>' → 'ana@x.com'. Null si no es una dirección. */
export function normalizeEmail(value) {
  let s = String(value || '').trim();
  const angle = s.match(/<([^<>]+)>[^<>]*$/);
  if (angle) s = angle[1];
  s = s.trim().replace(/^mailto:/i, '').toLowerCase();
  const at = s.lastIndexOf('@');
  if (at < 1 || at > 64 || /[\s,;"<>()\\]/.test(s)) return null;
  const domain = normalizeDomain(s.slice(at + 1));
  return domain ? `${s.slice(0, at)}@${domain}` : null;
}

export const domainOf = (email) => email.slice(email.lastIndexOf('@') + 1);
/** ana+web@x.com → ana@x.com */
export const baseAddress = (email) => email.replace(/^([^+@]+)\+[^@]*@/, '$1@');

export function header(msg, name) {
  const h = msg.headers;
  if (!h) return '';
  if (typeof h.get === 'function') return String(h.get(name) ?? '');
  const key = Object.keys(h).find((k) => k.toLowerCase() === name);
  return key ? String(h[key] ?? '') : '';
}

export const bareId = (id) => String(id || '').trim().replace(/^<|>$/g, '');
export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Texto plano propio → HTML sencillo con enlaces. */
export function textToHtml(text) {
  const body = escapeHtml(text).replace(/https?:\/\/[^\s<]+[^\s<.,)]/g, (u) => `<a href="${u}">${u}</a>`);
  return `<div style="font:15px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#1a1a1a;max-width:600px">${body.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('')}</div>`;
}
