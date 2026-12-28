// Sustituye a la persona que revisaba cada correo. Parte de que el borrador miente: vuelve a calcular lo fijo desde la
// base, exige que el resto sea copia aprobada letra por letra y aun así repasa lo prohibido. Ante la duda, no.
import { get, all } from '../db.mjs';
import { dep } from './deps.mjs';
import { messageParts, phraseBank, buildCopy, textToHtml, MAX_COMPOSED_TOUCHES } from './compose.mjs';
import { displayName, studyTable } from './facts.mjs';
import { inboxStale } from '../mail/alive.mjs';
import { DAY, EMAIL, FREEMAIL, HOUR, getSetting, normEmail, parse, suppressedRow, timezonesOf } from './util.mjs';

const BANNED = [
  ['guarantee', /guarant|promis|assur|risk[- ]?free|100\s?%|refund/i],
  ['rank', /\brank|\bposition|number one|#\s?1|\bno\.? ?1\b|\btop\b|first place|page one/i],
  ['medical', /\bcure|\btreat|\bheal|pain|safe|success rate|medical|patient|diagnos|board[- ]certified/i],
  ['urgency', /urgent|act now|hurry|limited|expires?|last chance|today only|deadline|final notice|immediately|before it'?s too late|asap|don'?t miss/i],
  ['disparage', /worse|worst|inferior|bad\b|poor|fake|scam|steal|losing|lose\b|undeserv|overrated|unqualified|beat(s|ing)?\b/i],
  ['familiarity', /as (we )?discussed|per (my|our) (last|previous)|following up on our (call|chat|conversation)|great (talking|meeting)|we met|long time|old friend|love what you/i],
  ['impersonation', /i('m| am) (a|your) patient|looking for (a|an) (dentist|implant)|typed this|wrote this myself|on behalf of (google|openai)|partner(ed|ship)? (of|with) (google|openai)/i],
];

const count = (s, part) => s.split(part).length - 1;

export async function reviewMessage(ctx, draft) {
  const problems = [];
  const bad = (code, detail) => problems.push(detail ? `${code}: ${detail}` : code);
  try {
    const { prospectId, touch } = draft || {};
    if (!Number.isInteger(prospectId) || !Number.isInteger(touch) || touch < 1 || touch > MAX_COMPOSED_TOUCHES) return { ok: false, problems: ['draft_shape'] };
    if (['subject', 'text', 'html', 'from', 'to'].some((k) => typeof draft[k] !== 'string' || !draft[k])) return { ok: false, problems: ['draft_shape'] };
    // messageParts lanza si los datos ya no sostienen la señal.
    const m = await messageParts(ctx, prospectId, touch);
    const { subject, text } = draft;

    if (draft.to !== m.to) bad('recipient');
    if (draft.from !== m.from) bad('sender');
    if (!ctx.config.brand.postalAddress || !ctx.config.brand.senderName) bad('brand_missing');
    const owner = await (await dep(ctx, 'verifyUnsubscribeToken'))(ctx, m.unsubscribeUrl.split('/u/')[1]);
    if (normEmail(owner) !== m.to) bad('unsubscribe_token');
    const headers = draft.headers || {};
    if (Object.keys(headers).length !== 2 || Object.entries(m.headers).some(([k, v]) => headers[k] !== v)) bad('headers');
    if ((draft.inReplyTo || null) !== m.inReplyTo) bad('in_reply_to');

    if (!text.endsWith(`\n\n${m.footer}`) || count(text, m.footer) !== 1) { bad('footer'); return { ok: false, problems }; }
    // El HTML no puede decir ni esconder nada distinto del texto.
    if (draft.html !== textToHtml(text)) bad('html_mismatch');

    let body = text.slice(0, -m.footer.length - 2);
    const bank = phraseBank(m, touch);
    if (!bank.subject.includes(subject)) bad('subject_not_approved');
    if (!bank.ask.some((_, ask) => buildCopy(m, touch, { subject: 0, ask }).body === body)) bad('copy_not_approved');
    const words = body.split(/\s+/).length;
    if (words > 130) bad('too_long', `${words} palabras`);
    if (/\n{3,}|[^\S\n ]| {3,}/.test(body)) bad('odd_spacing');

    // Se tacha lo comprobado; cada pieza, una sola vez y donde toca.
    const take = (piece, code, required) => {
      const n = count(body, piece);
      if (n > 1 || (required && n !== 1)) bad(code);
      body = body.replaceAll(piece, '\n');
    };
    if (!body.startsWith(`${m.greeting}\n`)) bad('greeting');
    body = body.slice(m.greeting.length);
    if (!body.endsWith(`\n\n${m.signature}`)) bad('signature');
    body = body.slice(0, -m.signature.length);
    take(m.lines.main, 'numbers_not_from_db', true);
    take(m.lines.measured, 'measured_line', touch === 2);
    take(m.offerLine, 'price_line', touch === 2);
    if (touch !== 2 && (text.includes(m.lines.measured) || text.includes(m.offerLine))) bad('misplaced_line');
    if (m.link) take(m.link, 'sample_link', true);
    if (touch === 1 && !/\?/.test(body)) bad('no_question');
    if (touch === 3 && !/\blast email\b/i.test(body)) bad('no_closing');

    const { vertical, city, state } = m.facts.table.study;
    const own = m.agency ? [] : [displayName(m.facts.me.business.name)];
    const others = m.agency ? m.facts.table.rows.map((r) => displayName(r.business.name)) : [displayName(m.facts.rival.business.name), m.facts.rival.business.name];
    for (const [where, raw] of [['subject', subject], ['body', body]]) {
      let rest = raw;
      for (const n of own) rest = rest.replaceAll(n, ' ');
      if (others.some((n) => rest.toLowerCase().includes(n.toLowerCase()))) bad('other_business_named', where);
      for (const n of [vertical, `${city}, ${state}`, city]) rest = rest.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
      rest = rest.replace(/[’]/g, "'");
      if (/[^\x20-\x7e\n]/.test(rest)) bad('odd_characters', where);
      if (/\d|[%$€£]/.test(rest)) bad('unverified_number', where);
      if (/https?:|www\.|\/\/|@|\b[a-z0-9-]+\.[a-z]{2,}\b/i.test(rest)) bad('unknown_link', where);
      for (const [code, re] of BANNED) if (re.test(rest)) bad(`banned_${code}`, where);
      if (/[!<>[\]{}*_=|\\`~^]|\?\?/.test(rest)) bad('odd_symbols', where);
    }
    if (/^\s*(re|fwd?|aw)\s*:/i.test(subject) || /\breply\b|\blast\b|\byour (email|question|report)\b/i.test(subject)) bad('misleading_subject');
    if (subject.length < 5 || subject.length > 70 || /[\r\n]/.test(subject)) bad('subject_length');
    // Sin las frases comprobadas, lo que queda tiene que ser breve: el correo es el dato, no el discurso.
    if (body.split(/\s+/).filter(Boolean).length > 60) bad('too_much_prose');

    // El texto del negocio no puede afirmar algo que solo sostiene un estudio a medias.
    const table = await studyTable(ctx, m.signal.studyId);
    if (!table || ctx.now() - new Date(table.study.completed_at) > 30 * DAY) bad('stale_study');
  } catch (err) { bad('review_error', err.message); }
  return { ok: problems.length === 0, problems };
}

export const OUT = "direction='out' AND kind='outreach' AND status IN ('sending','sent','unknown')";

function localParts(date, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value]));
  return { day: p.weekday, hour: Number(p.hour), date: `${p.year}-${p.month}-${p.day}` };
}
/** Martes a jueves, de 9 a 16, en todos los husos del estado. */
export function inBusinessHours(date, state) {
  const zones = timezonesOf(state);
  return zones.length > 0 && zones.every((z) => { const l = localParts(date, z); return ['Tue', 'Wed', 'Thu'].includes(l.day) && l.hour >= 9 && l.hour < 16; });
}

/** Rodaje: 3 al día la primera semana, 6 la segunda, luego el tope configurado. */
export function dailyLimit(ctx) {
  const max = Math.min(ctx.config.outreach.maxPerDay, 15);
  const start = getSetting(ctx, 'outreach.rampStart') || get(ctx.db, `SELECT MIN(created_at) AS t FROM messages WHERE ${OUT}`)?.t;
  const week = start ? Math.floor((ctx.now() - new Date(start)) / (7 * DAY)) : 0;
  return Math.min(max, week <= 0 ? 3 : week === 1 ? 6 : max);
}
export function sentToday(ctx) {
  const tz = ctx.config.outreach.timezone, today = localParts(ctx.now(), tz).date;
  return all(ctx.db, `SELECT created_at FROM messages WHERE ${OUT} AND created_at>=?`, new Date(ctx.now() - 2 * DAY).toISOString()).filter((r) => localParts(new Date(r.created_at), tz).date === today).length;
}

export async function canContact(ctx, prospectOrId) {
  const no = (reason) => ({ ok: false, reason });
  try {
    const { outreach, brand, mail, baseUrl } = ctx.config;
    if (!outreach.enabled) return no('outreach_disabled');
    if (!brand.name || !brand.senderName || brand.postalAddress.trim().length < 10 || !EMAIL.test(normEmail(mail.from)) || !/^https:\/\//.test(baseUrl)) return no('brand_not_configured');
    if (/[\r\n"<>]/.test(`${brand.name}${brand.senderName}`)) return no('brand_not_configured');
    if (getSetting(ctx, 'outreach.paused')) return no('paused');
    if (inboxStale(ctx)) return no('inbox_unread');
    const p = get(ctx.db, 'SELECT * FROM prospects WHERE id=?', typeof prospectOrId === 'object' ? prospectOrId?.id : prospectOrId);
    if (!p) return no('no_prospect');
    if (!['ready', 'contacted'].includes(p.state)) return no(`state_${p.state}`);
    const biz = get(ctx.db, 'SELECT * FROM businesses WHERE id=?', p.business_id);
    const email = normEmail(p.contact_email);
    if (!EMAIL.test(email)) return no('no_email');
    if (suppressedRow(ctx, { email, domain: biz.domain, businessId: biz.id }) || await (await dep(ctx, 'isSuppressed'))(ctx, email)) return no('suppressed');
    // Quien pidió la comprobación gratis ya habla con nosotros, pero solo un pedido lo hace cliente.
    const known = get(ctx.db, 'SELECT MAX(EXISTS (SELECT 1 FROM orders o WHERE o.customer_id=c.id)) AS buyer FROM customers c WHERE c.business_id=? OR lower(c.email)=?', biz.id, email).buyer;
    if (known !== null) return no(known ? 'already_customer' : 'free_lead');
    if (get(ctx.db, "SELECT 1 FROM messages WHERE prospect_id=? AND direction<>'out' AND kind NOT LIKE '%auto%' AND kind NOT LIKE '%bounce%'", p.id)) return no('has_replied');
    if (p.email_status !== 'valid') return no('email_not_valid');
    if (!p.email_verified_at || ctx.now() - new Date(p.email_verified_at) > 30 * DAY) return no('verification_stale');

    const mine = all(ctx.db, "SELECT * FROM messages WHERE prospect_id=? AND direction='out' AND status<>'failed' ORDER BY id", p.id);
    if (Math.max(p.touches, mine.length) >= Math.min(outreach.maxTouches, 4)) return no('max_touches');
    if (mine.some((x) => x.kind === 'outreach' && x.status !== 'sent')) return no('previous_unconfirmed');
    const last = Math.max(0, ...[p.last_touch_at, ...mine.map((x) => x.sent_at || x.created_at)].filter(Boolean).map((t) => +new Date(t)));
    if (ctx.now() - last < Math.max(outreach.minHoursBetweenTouches, 48) * HOUR) return no('too_soon');
    if (p.next_touch_at && new Date(p.next_touch_at) > ctx.now()) return no('not_due');

    // Varias sedes con la misma web son un solo negocio: una conversación cada vez, y ninguna más si ya contestó.
    const host = email.split('@')[1];
    const twins = all(ctx.db, `SELECT p.state FROM prospects p JOIN businesses b ON b.id=p.business_id WHERE p.id<>? AND p.state IN ('contacted','replied','interested','customer','not_interested','unsubscribed')
      AND (lower(b.domain) IN (?,?) OR substr(lower(p.contact_email), instr(p.contact_email,'@')+1)=?)`, p.id, biz.domain, FREEMAIL.test(host) ? null : host, FREEMAIL.test(host) ? null : host);
    if (twins.length) return no(twins.every((t) => t.state === 'contacted') ? 'domain_active' : 'domain_closed');

    const study = get(ctx.db, "SELECT * FROM studies WHERE id=? AND status IN ('complete','partial')", parse(p.signal_json).studyId ?? 0);
    if (!study?.completed_at || ctx.now() - new Date(study.completed_at) > 30 * DAY) return no('stale_study');
    if (!inBusinessHours(ctx.now(), biz.state)) return no('outside_hours');
    if (sentToday(ctx) >= dailyLimit(ctx)) return no('daily_cap');
    return { ok: true, reason: null };
  } catch (err) { return no(`error: ${err.message}`); }
}
