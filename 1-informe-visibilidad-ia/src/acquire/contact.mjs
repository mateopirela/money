// Busca el correo de trabajo de quien decide: primero lo publicado en su web, luego búsqueda de personas. Siempre se verifica.
import { createHash } from 'node:crypto';
import { get, update, logEvent } from '../db.mjs';
import { EMAIL, FREEMAIL, normEmail, parse, sameCompany, suppressedRow } from './util.mjs';

const CAP_MICRO = 30_000; // 0,03 USD por prospecto
const COST = { extract: 0.002, search: 0.006, find: 0.014, verify: 0.003 };
const MAX_ATTEMPTS = 3;
const TITLES = {
  clinic: ['Owner', 'Founder', 'Practice Owner', 'Marketing Director', 'Marketing Manager', 'Practice Manager', 'Office Manager'],
  agency: ['Owner', 'Founder', 'CEO', 'President', 'Managing Director', 'Head of SEO'],
};
const TITLE_RANK = [/marketing|growth|seo/i, /owner|founder|president|\bceo\b|principal|managing/i, /practice (manager|administrator)|office manager|operations/i];
const BAD_LOCAL = /^(no-?reply|do-?not-?reply|privacy|legal|abuse|postmaster|webmaster|hostmaster|careers?|jobs?|hr|recruiting|records?|billing|accounting|claims|referrals?|hipaa|ada|accessibility|press|spam|support|noc|security)\b/;
const LOCAL_RANK = [/market/, /owner|founder|^dr|manager|admin/, /^(info|contact|hello|office|team|frontdesk|reception)/];
// 15 USC 7704(b)(1): si la web dice que no quiere ofertas, no se usa ninguna dirección suya.
const NO_SOLICIT = /no solicit(ation|ing|ors)|do not (use|send|contact|email)[^.]{0,80}(solicit|marketing|advertis|sales)|(addresses?|emails?)[^.]{0,60}(may|will) not be (used|shared|sold|given)[^.]{0,40}(marketing|solicit|unsolicited)|unsolicited (commercial )?(e-?mails?|offers|messages)[^.]{0,30}(not|prohibited)/i;

const strings = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
  return out;
};
const pageText = (data) => strings(data?.output?.pages ?? []).join('\n').slice(0, 400_000);

/** Correos publicados que pertenecen al negocio, el mejor primero. */
export function publishedEmails(text, domain) {
  const found = new Set((text.replace(/%20/g, ' ').match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi) || []).map((e) => normEmail(e).replace(/^[._%+-]+/, '')));
  return [...found].filter((e) => {
    const [local, host] = e.split('@');
    return EMAIL.test(e) && !BAD_LOCAL.test(local) && !/\.(png|jpe?g|gif|webp|svg|css|js)$/.test(host) && (sameCompany(host, domain) || FREEMAIL.test(host));
  }).map((email) => {
    const [local, host] = email.split('@');
    const r = LOCAL_RANK.findIndex((x) => x.test(local));
    return { email, rank: (FREEMAIL.test(host) ? 10 : 0) + (r < 0 ? LOCAL_RANK.length : r) };
  }).sort((a, b) => a.rank - b.rank).map((x) => x.email);
}

function contactLinks(text, site) {
  const home = new URL(site), out = [];
  for (const m of text.matchAll(/https?:\/\/[^\s)"'<>\]]+|\]\((\/[^\s)]*)\)/g)) {
    try {
      const u = new URL(m[1] || m[0], home);
      if (u.hostname.replace(/^www\./, '') !== home.hostname.replace(/^www\./, '') || !/contact|about|team|staff/i.test(u.pathname) || /\.\w{2,4}$/.test(u.pathname)) continue;
      out.push(`${home.origin}${u.pathname}`);
    } catch { /* enlace roto */ }
  }
  return [...new Set(out)].sort((a, b) => /contact/i.test(b) - /contact/i.test(a));
}

export function pickPeople(data, domain) {
  const rows = data?.output?.people;
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    const name = String(r.full_name || r.name || [r.first_name, r.last_name].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim();
    const title = String(r.title || r.job_title || r.headline || '').trim();
    const company = String(r.company_domain || r.domain || r.company_url || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    return { name, title, company, rank: TITLE_RANK.findIndex((x) => x.test(title)) };
  }).filter((p) => p.rank >= 0 && /^[\p{L}][\p{L}'’.-]*( [\p{L}'’.-]+){1,4}$/u.test(p.name) && !/\b(former|ex|retired|past)\b/i.test(p.title)
    && (!p.company || p.company === domain || sameCompany(p.company, domain))).sort((a, b) => a.rank - b.rank);
}

/** Solo 'valid' de verdad: ni catch-all, ni desconocido, ni una respuesta contradictoria. */
export function isValidVerdict(data) {
  const o = data?.output;
  return Boolean(o) && o.valid === true && ['valid', 'deliverable'].includes(String(o.status).toLowerCase()) && !o.catch_all && !o.accept_all;
}

/** Llamadas de pago con memoria en signal_json: treg guarda la clave 24 h; esto evita pagar dos veces para siempre. */
function wallet(ctx, prospect) {
  const signal = parse(prospect.signal_json);
  const memo = signal.contact ||= { steps: {}, spentMicro: 0 };
  const save = () => update(ctx.db, 'prospects', prospect.id, { signal_json: JSON.stringify(signal), updated_at: ctx.now().toISOString() });
  return {
    memo, save,
    async call(kind, endpoint, body, { salt = '' } = {}) {
      const key = `acq-${createHash('sha256').update(JSON.stringify([endpoint, body, salt])).digest('hex').slice(0, 40)}`;
      const step = memo.steps[key] ||= { kind, attempts: 0 };
      if (step.done) return step.data;
      const max = Math.min(COST[kind], (CAP_MICRO - memo.spentMicro) / 1e6);
      if (max < 0.0008) return null;
      if (step.attempts >= MAX_ATTEMPTS) return null;
      step.attempts++;
      save();
      try {
        const r = await ctx.treg.call(endpoint, { body, customer: 'house', feature: 'contact', maxCostUsd: max, idempotencyKey: key });
        memo.spentMicro += r.costMicro || 0;
        // De una página solo se guarda lo útil, no la web entera.
        step.data = kind === 'extract' ? { text: pageText(r.data).slice(0, 60_000) } : { output: r.data?.output ?? null };
        step.done = true;
        return step.data;
      } catch (err) {
        if (err.code === 'opted_out' || err.code === 'opted_out_answer' || err.status === 451) { step.done = true; step.data = { optedOut: true }; return step.data; }
        if (err.code === 'total_budget' || err.code === 'customer_budget' || err.status === 402) { step.attempts--; throw err; }
        if (err.code === 'network' || err.code === 'pending') memo.unsettled = true;
        if (err.retryable || err.code === 'pending') {
          // Agotados los intentos, la llamada pudo cobrarse: se cuenta entera.
          if (step.attempts >= MAX_ATTEMPTS) { memo.spentMicro += Math.ceil(max * 1e6); return null; }
          throw err;
        }
        step.done = true; step.data = null;
        return null;
      } finally { save(); }
    },
  };
}

export async function findContact(ctx, prospectId) {
  const p = get(ctx.db, 'SELECT * FROM prospects WHERE id=?', prospectId);
  if (!p) throw new Error('Prospecto inexistente');
  if (p.state !== 'qualified') return { state: p.state };
  const biz = get(ctx.db, 'SELECT * FROM businesses WHERE id=?', p.business_id);
  const w = wallet(ctx, p);
  const finish = (state, reason, extra = {}) => {
    // La respuesta en bruto ya no hace falta; se conserva la clave para no repetir el gasto.
    for (const s of Object.values(w.memo.steps)) if (s.kind === 'extract') s.data = null;
    w.memo.reason = reason;
    w.save();
    const at = ctx.now().toISOString();
    update(ctx.db, 'prospects', p.id, { state, ...extra, updated_at: at });
    logEvent(ctx, state === 'ready' ? 'contact.found' : 'contact.none', `prospect:${p.id}`, { reason, costMicro: w.memo.spentMicro });
    return { state, reason };
  };
  if (!biz.domain || !biz.website) return finish('no_contact', 'no_website');
  if (suppressedRow(ctx, { domain: biz.domain, businessId: biz.id })) return finish('discarded', 'suppressed');

  const usable = (email) => !suppressedRow(ctx, { email }) && !get(ctx.db, 'SELECT 1 FROM prospects WHERE lower(contact_email)=? AND id<>?', email, p.id) && !get(ctx.db, 'SELECT 1 FROM customers WHERE lower(email)=?', email);
  const accept = async (email, who, source) => {
    if (!usable(email)) return null;
    const v = await w.call('verify', 'treg.people.email.verify', { email });
    if (!isValidVerdict(v)) return null;
    const at = ctx.now().toISOString();
    return finish('ready', source, { contact_name: who?.name || null, contact_title: who?.title || null, contact_email: email, email_status: 'valid', email_verified_at: at, next_touch_at: at });
  };

  const site = /^https?:/i.test(biz.website) ? biz.website : `https://${biz.website}`;
  const origin = new URL(site).origin;
  const tried = new Set();
  const queue = [`${origin}/`];
  for (let i = 0; i < queue.length && i < 3; i++) {
    const page = await w.call('extract', 'treg.web.extract', { url: queue[i] });
    const text = page?.text || '';
    if (NO_SOLICIT.test(text)) return finish('no_contact', 'site_refuses_solicitation');
    if (i === 0) {
      const links = contactLinks(text, site).filter((l) => l !== `${origin}/`);
      queue.push(...(links.length ? links : [`${origin}/contact`]).slice(0, 2));
    }
    for (const email of publishedEmails(text, biz.domain).filter((e) => !tried.has(e)).slice(0, 2)) {
      tried.add(email);
      const done = await accept(email, null, 'published');
      if (done) return done;
    }
  }

  const found = await w.call('search', 'treg.people.search', { company_domain: biz.domain, title: TITLES[p.channel] || TITLES.clinic, country: 'US', limit: 5 });
  if (found?.optedOut) return finish('no_contact', 'opted_out');
  for (const who of pickPeople(found, biz.domain).slice(0, 2)) {
    const hit = await w.call('find', 'treg.people.email.find', { domain: biz.domain, full_name: who.name });
    if (hit?.optedOut) return finish('no_contact', 'opted_out');
    const email = normEmail(hit?.output?.email);
    // Aquí no valen buzones personales: no los publicó el negocio.
    if (!EMAIL.test(email) || tried.has(email) || !sameCompany(email.split('@')[1], biz.domain)) continue;
    tried.add(email);
    const done = await accept(email, who, 'people_search');
    if (done) return done;
  }
  return finish('no_contact', 'nothing_valid');
}

/** Un correo comprobado hace más de 30 días se vuelve a comprobar antes de escribir. */
export async function reverify(ctx, prospectId) {
  const p = get(ctx.db, 'SELECT * FROM prospects WHERE id=?', prospectId);
  const month = ctx.now().toISOString().slice(0, 7);
  const w = wallet(ctx, p);
  // Presupuesto propio: el del hallazgo pudo agotarse y la comprobación es obligatoria.
  if (w.memo.reverifiedMonth !== month) { w.memo.reverifiedMonth = month; w.memo.spentMicro = Math.min(w.memo.spentMicro, CAP_MICRO - 3000); }
  const v = await w.call('verify', 'treg.people.email.verify', { email: p.contact_email }, { salt: `again-${ctx.now().toISOString().slice(0, 10)}` });
  const ok = isValidVerdict(v), at = ctx.now().toISOString();
  update(ctx.db, 'prospects', p.id, ok ? { email_status: 'valid', email_verified_at: at, updated_at: at } : { state: 'no_contact', email_status: 'stale', updated_at: at });
  logEvent(ctx, 'contact.reverified', `prospect:${p.id}`, { ok });
  return ok;
}
