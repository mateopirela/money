// Contacto uno a uno por señal: solo a una marca cuyo competidor directo hizo esta semana un cambio
// de gravedad 3 que vimos en nuestros datos de nicho, y con ese hecho y su enlace en el mensaje.
// Apagado de fábrica y sin proveedor de envío: Resend prohíbe el correo en frío. Un mensaje y como mucho un recordatorio en la vida de cada marca.
import { addDays, esc, normEmail, sha, weekKey } from '../core/util.mjs';
import { alert, call, dayOf, errName, listAll } from './deps.mjs';
import { findContact } from './contacts.mjs';
import { nicheList } from './niches.mjs';

export const HARD_DAILY_MAX = 10;
export const FOLLOW_UP_DAYS = 5;
const FOLLOW_UP_LIMIT_DAYS = 21; // después ya no viene a cuento
export const RETENTION_DAYS = 90;
export const MAX_BOUNCE_RATE = 0.03;
export const MAX_NEGATIVE = 3;
const PER_SIGNAL = 2; // el mismo hecho no se convierte en un envío masivo
const MAX_LOOKUPS = 3;
const NEGATIVE_ACTIONS = new Set(['stop', 'legal', 'privacy']);
const STATE = ['growthState', 'outreach'];
const EMPTY = { sent: 0, bounced: 0, complained: 0, negative: 0, replied: 0, unsubscribed: 0, stopped: null, day: null, dayCount: 0 };

const hostOf = (from) => normEmail(/<([^<>]+)>\s*$/.exec(from || '')?.[1] || from).split('@')[1] || '';
const root = (host) => host.split('.').slice(-2).join('.');

/** Lo que falta para poder escribir a alguien. Sin webhook de correo no veríamos bajas, quejas ni respuestas. */
export function outreachBlockers({ outreach, email, postalAddress, baseUrl }) {
  const out = [];
  if (!outreach.enabled) out.push('disabled');
  if (!outreach.transport) out.push('no_provider');
  if (!postalAddress) out.push('postal_address');
  if (!hostOf(outreach.from)) out.push('outreach_from');
  else if (root(hostOf(outreach.from)) === root(hostOf(email.from))) out.push('separate_domain');
  if (!email.resendKey) out.push('resend_key');
  if (!email.replyTo || !email.inboundSecret) out.push('inbound_email');
  if (!baseUrl.startsWith('https://')) out.push('https_base_url');
  return out;
}

export async function runOutreachDay(ctx) {
  // El borrado de datos y la lectura de bajas se hacen siempre, también con el canal apagado.
  const purged = await purgeProspects(ctx);
  const blockers = outreachBlockers(ctx.config);
  await reconcile(ctx);
  if (blockers.length) return { status: blockers.includes('disabled') ? 'disabled' : 'not_ready', blockers, purged };
  const state = await checkKillSwitch(ctx);
  if (state.stopped) return { status: 'stopped', reason: state.stopped.reason, purged };
  if ([0, 6].includes(ctx.now().getUTCDay())) return { status: 'weekend', purged };

  const out = { status: 'done', sent: 0, followUps: 0, noContact: 0, costUsd: 0, purged };
  for (const p of await dueFollowUps(ctx)) if (!(await followUp(ctx, p, out))) return out;
  await firstMessages(ctx, out);
  ctx.log('outreach_day', { sent: out.sent, followUps: out.followUps, noContact: out.noContact, costUsd: out.costUsd });
  return out;
}

// ---------- freno ----------
const readState = async (ctx) => ({ ...EMPTY, ...(await ctx.store.get(...STATE)) });
const bump = (ctx, fields) => ctx.store.update(...STATE, (s) => {
  const d = { ...EMPTY, ...s };
  for (const f of fields) d[f] += 1;
  return d;
});

export function stopReason(s) {
  if (s.complained > 0) return 'spam_complaint';
  if (s.sent > 0 && s.bounced / s.sent > MAX_BOUNCE_RATE) return 'bounces';
  if (s.negative >= MAX_NEGATIVE) return 'negative_replies';
  return null;
}
async function checkKillSwitch(ctx) {
  const s = await readState(ctx);
  const reason = s.stopped ? null : stopReason(s);
  if (!reason) return s;
  const after = await ctx.store.update(...STATE, (d) => ({ ...EMPTY, ...d, stopped: { reason, at: ctx.now().toISOString() } }));
  ctx.log('outreach_stopped', { reason });
  await alert(ctx, {
    id: 'outreach-stopped', kind: 'growth', needsOwner: true,
    message: `Outreach stopped itself (${reason}): ${s.sent} sent, ${s.bounced} bounced, ${s.complained} spam complaints, ${s.negative} negative replies. It stays off until someone decides to restart it.`,
  });
  return after;
}
/** Vuelta a empezar tras un freno. Solo a mano y con contadores nuevos; quien ya recibió un mensaje no recibe otro. */
export const resumeOutreach = (ctx) => ctx.store.update(...STATE, (s) => ({ ...EMPTY, day: s?.day || null, dayCount: s?.dayCount || 0 }));

/** Reserva un hueco del día antes de enviar. */
async function takeSlot(ctx) {
  const day = dayOf(ctx.now());
  const max = Math.min(ctx.config.outreach.dailyMax, HARD_DAILY_MAX);
  let ok = false;
  await ctx.store.update(...STATE, (s) => {
    const d = { ...EMPTY, ...s };
    const used = d.day === day ? d.dayCount : 0;
    ok = used < max && !d.stopped;
    return ok ? { ...d, day, dayCount: used + 1 } : undefined;
  });
  return ok;
}

// ---------- respuestas, rebotes y bajas ----------

/** Apunta lo que pasó con un contacto y lo cierra para siempre. Repetirlo no cuenta dos veces. */
export async function recordOutcome(ctx, domain, outcome) {
  const field = { reply: 'replied', negative: 'negative', bounce: 'bounced', complaint: 'complained', unsubscribe: 'unsubscribed' }[outcome];
  if (!field) throw new Error('resultado desconocido');
  let first = false;
  await ctx.store.update('prospects', domain, (p) => {
    first = Boolean(p) && !(p.outcomes || []).includes(outcome);
    if (!first) return undefined;
    const { email, name, title, ...rest } = p; // cerrado: los datos de la persona ya no hacen falta
    return { ...rest, status: 'closed', outcomes: [...(p.outcomes || []), outcome], closedAt: p.closedAt || ctx.now().toISOString() };
  });
  if (first) await bump(ctx, [field]);
  return first;
}

/** Lee lo que ya guardaron el webhook de correo y soporte. */
async function reconcile(ctx) {
  const people = (await listAll(ctx, 'prospects')).filter((p) => p.emailHash);
  if (!people.length) return;
  const inbound = await ctx.store.list('inbound', { newestFirst: true, limit: 1000 });
  for (const p of people) {
    const reason = (await ctx.store.get('suppressions', p.emailHash))?.reason;
    if (reason) await recordOutcome(ctx, p.domain, reason === 'bounce' || reason === 'complaint' ? reason : 'unsubscribe');
    for (const m of inbound) {
      // También vale la respuesta de otra persona de la misma empresa.
      const theirs = m.fromHash === p.emailHash || normEmail(m.from).endsWith(`@${p.domain}`);
      if (theirs && m.at >= p.createdAt) await recordOutcome(ctx, p.domain, NEGATIVE_ACTIONS.has(String(m.action).replace(/_no_reply$/, '')) ? 'negative' : 'reply');
    }
  }
}

/** A los 90 días se borra la ficha. Queda solo el dominio de la empresa, para no volver a escribirle. */
async function purgeProspects(ctx) {
  const limit = addDays(ctx.now(), -RETENTION_DAYS).toISOString();
  let n = 0;
  for (const p of await listAll(ctx, 'prospects')) {
    if (p.createdAt > limit) continue;
    if (p.contactedAt) await ctx.store.insert('outreachDone', p.domain, { at: p.contactedAt });
    await ctx.store.delete('prospects', p.domain);
    n += 1;
  }
  return n;
}

// ---------- envíos ----------
async function dueFollowUps(ctx) {
  const from = addDays(ctx.now(), -FOLLOW_UP_LIMIT_DAYS).toISOString();
  const to = addDays(ctx.now(), -FOLLOW_UP_DAYS).toISOString();
  return (await listAll(ctx, 'prospects', { status: 'contacted' })).filter((p) => p.email && p.contactedAt >= from && p.contactedAt <= to);
}

/** false cuando el día está lleno. */
async function followUp(ctx, p, out) {
  if (await call(ctx, 'isSuppressed', p.email)) { await recordOutcome(ctx, p.domain, 'unsubscribe'); return true; }
  if (!(await takeSlot(ctx))) return false;
  // Se marca antes de enviar: si algo se corta, mejor ningún recordatorio que dos.
  await ctx.store.update('prospects', p.domain, (d) => ({ ...d, status: 'followed_up', followedUpAt: ctx.now().toISOString() }));
  const r = await send(ctx, p, 2);
  if (r === 'sent') { out.followUps += 1; await bump(ctx, ['sent']); }
  return true;
}

async function firstMessages(ctx, out) {
  const week = weekKey(ctx.now());
  const max = Math.min(ctx.config.outreach.dailyMax, HARD_DAILY_MAX);
  let lookups = 0;

  // Fichas que quedaron a medias. Con otra semana encima, el hecho ya no es de esta semana.
  for (const p of await listAll(ctx, 'prospects')) {
    if (p.status === 'sending' && p.week !== week) await ctx.store.update('prospects', p.domain, (d) => ({ ...d, status: 'followed_up', contactedAt: d.createdAt }));
    else if (p.status === 'sending') { if (!(await deliverFirst(ctx, p, out))) return; }
    else if (p.status === 'looking' && p.week !== week) await ctx.store.delete('prospects', p.domain);
  }

  for (const { target, signal, niche } of await candidates(ctx, week)) {
    if (lookups >= max * 2) return;
    if ((await readState(ctx)).day === dayOf(ctx.now()) && (await readState(ctx)).dayCount >= max) return;
    const at = ctx.now().toISOString();
    const base = { domain: target.domain, brand: target.name, niche: niche.slug, noun: niche.noun, week, signal, status: 'looking', createdAt: at, tries: 0 };
    await ctx.store.insert('prospects', target.domain, base);
    lookups += 1;
    const c = await findContact(ctx, target.domain);
    out.costUsd = Math.round((out.costUsd + c.costUsd) * 1e6) / 1e6;
    if (!c.email || (await call(ctx, 'isSuppressed', c.email))) {
      out.noContact += 1;
      await ctx.store.update('prospects', target.domain, (d) => ({ ...d, tries: d.tries + 1, status: c.retry && d.tries + 1 < MAX_LOOKUPS ? 'looking' : 'no_contact' }));
      continue;
    }
    const p = await ctx.store.update('prospects', target.domain, (d) => ({ ...d, status: 'sending', email: c.email, emailHash: sha(c.email), name: c.name, title: c.title, via: c.via }));
    if (!(await deliverFirst(ctx, p, out))) return;
  }
}

async function deliverFirst(ctx, p, out) {
  if (!(await takeSlot(ctx))) return false;
  const r = await send(ctx, p, 1);
  if (r === 'retry') return true; // sigue en 'sending'; la misma clave impide que salga dos veces
  await ctx.store.update('prospects', p.domain, (d) => ({ ...d, status: r === 'sent' ? 'contacted' : 'no_contact', ...(r === 'sent' ? { contactedAt: ctx.now().toISOString() } : { email: null, name: null }) }));
  if (r === 'sent') { out.sent += 1; await bump(ctx, ['sent']); }
  return true;
}

/** Marcas a las que esta semana les pasó algo enfrente, sin repetir a nadie nunca. */
async function candidates(ctx, week) {
  const prospects = new Map((await listAll(ctx, 'prospects')).map((p) => [p.domain, p]));
  const customers = new Set((await listAll(ctx, 'customers')).map((c) => c.storeDomain));
  const out = [];
  for (const niche of nicheList(ctx)) {
    if (niche.country !== 'US') continue;
    const state = await ctx.store.get('niches', niche.slug);
    const report = await ctx.store.get('nicheReports', `${niche.slug}:${week}`);
    if (!report?.signals?.length) continue;
    const hidden = new Set((state?.hidden || []).map((h) => h.domain));
    const used = {};
    for (const p of prospects.values()) if (p.week === week && p.signal && p.status !== 'looking') used[p.signal.id] = (used[p.signal.id] || 0) + 1;
    for (const target of [...niche.brands, ...(niche.peers || [])]) {
      const known = prospects.get(target.domain);
      if ((known && known.status !== 'looking') || hidden.has(target.domain) || customers.has(target.domain)) continue;
      if (await ctx.store.get('outreachDone', target.domain)) continue;
      const signal = report.signals.find((s) => s.domain !== target.domain && !hidden.has(s.domain) && (used[s.id] || 0) < PER_SIGNAL);
      if (!signal) continue;
      used[signal.id] = (used[signal.id] || 0) + 1;
      out.push({ target, signal, niche });
    }
  }
  return out;
}

async function send(ctx, p, n) {
  let r;
  try {
    const mail = composeOutreach(p, n, { ...ctx.config, unsubscribeUrl: await call(ctx, 'unsubscribeUrl', p.email) });
    r = await call(ctx, 'sendEmail', { key: `outreach:${p.domain}:${n}`, to: p.email, kind: 'outreach', ...mail });
  } catch (e) { ctx.log('outreach_send_error', { error: errName(e) }); return 'retry'; }
  if (r.status === 'sent' || r.status === 'duplicate') return 'sent';
  if (r.status === 'suppressed' || r.dead) return 'dropped';
  return 'retry';
}

/** Puro. Cada frase sobre el competidor sale del cambio guardado; el resto dice quiénes somos y qué vendemos. */
export function composeOutreach(p, n, { brand, baseUrl, postalAddress, unsubscribeUrl }) {
  const s = p.signal;
  const hi = p.name ? `Hi ${p.name.split(' ')[0]},` : `Hi ${p.brand} team,`;
  const q = `src=outreach&ref=${p.niche}`;
  const check = `${baseUrl}/free-check?${q}`;
  const trial = `${baseUrl}/?${q}#start`;
  const dot = (t) => (/[.!?…]$/.test(t) ? t : `${t}.`);
  const why = p.via === 'website' ? 'This address is published on your website.' : 'Your address came from a business contact directory.';
  const paragraphs = n === 1 ? [
    hi,
    `This week at ${s.brand}: ${dot(s.title)}${s.evidence ? ` ${dot(s.evidence)}` : ''}`,
    { label: 'See it on their public page', url: s.url },
    { label: `Our weekly ${p.noun} report, with links to every source`, url: `${baseUrl}/reports/${p.niche}/${p.week}?${q}` },
    `I'm the automated assistant at ${brand}. We read the public pages of Shopify stores every week, and ${s.brand} is one of the ${p.noun} brands we follow. We have no connection with them.`,
    'You can check any competitor yourself for free, no email needed:',
    { label: 'Free competitor check', url: check },
    `If you'd like this every Monday for up to five competitors, it's $199 a month and starts with a free trial:`,
    { label: 'Start a free trial', url: trial },
    `${why} If this isn't useful, reply "no" and I won't write again.`,
  ] : [
    hi,
    `Last time I sent you a change we saw at ${s.brand}. If you want to keep an eye on them, the check is free and needs no email:`,
    { label: 'Free competitor check', url: check },
    "This is my last message. I won't write again.",
  ];
  const foot = `This is an advertisement from ${brand}, ${postalAddress}`;
  const text = `${paragraphs.map((x) => (typeof x === 'string' ? x : `${x.label}: ${x.url}`)).join('\n\n')}\n\n--\n${foot}\nUnsubscribe: ${unsubscribeUrl}\n`;
  const html = `<div style="font:16px/1.5 sans-serif;color:#14181c;max-width:36em">${paragraphs.map((x) => (typeof x === 'string' ? `<p>${esc(x)}</p>` : `<p><a href="${esc(x.url)}">${esc(x.label)}</a></p>`)).join('')}<p style="font-size:13px;color:#555">${esc(foot)}<br><a href="${esc(unsubscribeUrl)}">Unsubscribe</a></p></div>`;
  return { subject: n === 1 ? `${s.brand}: ${s.title}`.slice(0, 120) : `One more note about ${s.brand}`, html, text };
}
