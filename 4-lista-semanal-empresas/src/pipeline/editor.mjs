// Agente editor: última puerta antes de publicar. Nada llega a `issues` sin pasar por aquí.
import { ATS_HOSTS } from './ats.mjs';
import { sameName } from './match.mjs';

const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
const PHONE = /(?:\+\d{1,3}[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\+\d{8,}/;
const PROFILE = /linkedin\.com\/(?:in|pub)\/|(?:x|twitter)\.com\/\w+|facebook\.com\/|instagram\.com\//i;
const LINK = /https?:\/\/|\bwww\./i;
const OVERCLAIM = /\b(?:first[- ]ever|very first|their first|its first|never had|no one in|nobody in|just raised|recently raised|funding)\b/i;

const FIELDS = ['company', 'slug', 'ats', 'site', 'role', 'url', 'publishedAt', 'location', 'remote', 'score', 'reasons', 'relatedOpenRoles', 'openRoles', 'tools', 'why', 'angle', 'lookFor'];
const NEEDED = ['company', 'slug', 'ats', 'role', 'url', 'publishedAt', 'location', 'why', 'angle', 'lookFor'];

const numbers = (s) => String(s).match(/\d+(?:[.,]\d+)*/g) ?? [];
// Cada cifra del texto reescrito tiene que estar en los hechos o en el texto de reglas.
function inventedNumber(row) {
  const s = row.signal;
  const known = new Set(numbers([row.rules.why, row.rules.angle, ...s.reasons, s.role, s.company, ...s.tools, s.openRoles, s.relatedOpenRoles, s.relatedOpenRoles + 1].join(' ')));
  return numbers(`${s.why} ${s.angle}`).some((n) => !known.has(n));
}
const badRewrite = (row) => {
  const t = `${row.signal.why} ${row.signal.angle}`;
  return inventedNumber(row) || LINK.test(t) || EMAIL.test(t) || PHONE.test(t) || PROFILE.test(t) || OVERCLAIM.test(t) || row.signal.why.length > 700 || row.signal.angle.length > 500;
};

function linkProblem(s) {
  let u; try { u = new URL(s.url); } catch { return 'link'; }
  if (u.protocol !== 'https:' || u.username || u.password) return 'link';
  const own = s.site && (u.hostname === s.site || u.hostname.endsWith(`.${s.site}`));
  return ATS_HOSTS.includes(u.hostname) || own ? null : 'link';
}

function problem(row, seen) {
  const s = row.signal;
  if (row.facts?.vendor) return row.facts.vendor;
  if (NEEDED.some((k) => typeof s[k] !== 'string' || !s[k].trim()) || !Array.isArray(s.reasons) || !s.reasons.length || !Array.isArray(s.tools)
    || !(s.score >= 0 && s.score <= 100) || Number.isNaN(Date.parse(s.publishedAt))) return 'missing-field';
  if (linkProblem(s)) return 'link';
  const text = [s.company, s.role, s.location, s.why, s.angle, s.lookFor, ...s.reasons, ...s.tools].join(' \n ');
  if (EMAIL.test(text) || PHONE.test(text) || PROFILE.test(`${text} ${s.url} ${s.site ?? ''}`)) return 'personal-data';
  if (LINK.test(text)) return 'link';
  if (seen.some((o) => o.url === s.url || (o.ats === s.ats && o.slug === s.slug) || sameName(o.company, s.company) && o.company.length === s.company.length)) return 'duplicate';
  return null;
}

// rows = [{ signal, facts, rules? }] ya ordenadas. Devuelve { kept:[Signal], dropped:{ motivo: n }, reverted }.
export function edit(rows) {
  const kept = [], dropped = {}; let reverted = 0;
  for (const row of rows) {
    const r = { ...row, signal: { ...row.signal } };
    if (r.rules && badRewrite(r)) { Object.assign(r.signal, r.rules); reverted++; }
    if (r.signal.site && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(r.signal.site)) r.signal.site = null;
    const why = problem(r, kept);
    if (why) { dropped[why] = (dropped[why] ?? 0) + 1; continue; }
    // Solo los campos del contrato: así no se cuela texto de la vacante.
    kept.push(Object.fromEntries(FIELDS.map((k) => [k, r.signal[k] ?? null])));
  }
  return { kept, dropped, reverted };
}
