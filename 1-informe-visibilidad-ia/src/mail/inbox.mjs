// Buzón sin personas: lee, clasifica y actúa. El modelo solo etiqueta; aquí se decide todo lo demás.
import { all, get, insert, tx, update, logEvent } from '../db.mjs';
import { enqueue } from '../ops/jobs.mjs';
import { classify, findOriginal, normalize, ownWords } from './classify.mjs';
import { inboxRead, inboxFailed } from './alive.mjs';
import { factText, REFUND_DAYS } from './facts.mjs';
import { accountUrl } from './templates.mjs';
import { fixedId, reserve, transmit, flush, parse } from './outbox.mjs';
import { suppress, isSuppressed, silenced, unsubscribeUrl } from './suppress.mjs';
import { normalizeEmail, normalizeDomain, domainOf, isFreeDomain, header, bareId } from './address.mjs';

const HOUR = 3.6e6, DAY = 24 * HOUR;
export const LIMITS = { hoursBetweenReplies: 12, repliesPerThread: 5, strangersPerDay: 20, sampleWaitHours: 6, deferDays: 14, attempts: 5, softBounces: 3 };
const ACTIVE = ['new', 'qualified', 'ready', 'contacted', 'replied', 'interested', 'exhausted', 'no_contact', 'discarded'];
const PAID = ['paid', 'working', 'fulfilled'];
// Quien pidió la comprobación gratis tiene fila en customers, pero no es cliente.
const BUYER = "(plan<>'free' OR EXISTS (SELECT 1 FROM orders o WHERE o.customer_id=c.id))";
const SAME_EMAIL = 'SELECT id FROM customers WHERE lower(email)=lower(?)';
const running = new WeakSet();
const iso = (d) => new Date(d).toISOString();

/** Lee lo nuevo, contesta y cierra lo pendiente. Un solo proceso a la vez por base. */
export async function inboxTick(ctx) {
  const stats = { fetched: 0, processed: 0, replies: 0, errors: 0 };
  if (running.has(ctx.db)) return stats;
  running.add(ctx.db);
  try {
    await flush(ctx);
    if (!ctx.mailer) return stats;
    if (!ctx.config.mail.imapUrl) { inboxFailed(ctx, 'IMAP_URL sin configurar'); return stats; }
    let fresh;
    try { fresh = await ctx.mailer.fetchNew(); } catch (err) { inboxFailed(ctx, `no se puede leer (${err.code || err.name})`); throw err; }
    for (const msg of fresh) {
      stats.fetched++;
      try {
        if (await receive(ctx, msg, stats)) await ctx.mailer.markSeen(msg.uid);
      } catch (err) {
        stats.errors++;
        ctx.log(`buzón: un mensaje no se pudo procesar (${err.code || err.name}); se reintentará`);
      }
    }
    inboxRead(ctx);
    for (const row of all(ctx.db, "SELECT * FROM messages WHERE direction='in' AND status='deferred' ORDER BY id")) {
      await answerPending(ctx, row, stats);
    }
    return stats;
  } finally { running.delete(ctx.db); }
}

/** Guarda y aplica un mensaje. true si ya se puede marcar como leído. */
async function receive(ctx, msg, stats) {
  const sender = normalizeEmail(msg.from);
  const messageId = bareId(msg.messageId) ? `<${bareId(msg.messageId)}>` : fixedId(ctx, 'in', msg.from, msg.date ? iso(msg.date) : '', msg.subject, msg.text);
  let row = get(ctx.db, 'SELECT * FROM messages WHERE message_id=?', messageId);
  if (row && (row.direction !== 'in' || row.status !== 'received')) return true; // repetido, o una copia de algo nuestro
  if (!row) {
    const id = insert(ctx.db, 'messages', {
      direction: 'in', kind: 'unclassified', from_addr: sender, to_addr: String(msg.to || '').slice(0, 500), subject: String(msg.subject || '').slice(0, 500),
      body_text: String(msg.text || '').slice(0, 20_000), message_id: messageId, in_reply_to: msg.inReplyTo || null, status: 'received', meta_json: '{}', created_at: iso(ctx.now()),
    });
    row = get(ctx.db, 'SELECT * FROM messages WHERE id=?', id);
  }
  const meta = parse(row.meta_json);
  if ((meta.attempts || 0) >= LIMITS.attempts) {
    finish(ctx, row.id, 'error', meta);
    logEvent(ctx, 'alert.inbox', `message:${row.id}`, { attempts: meta.attempts });
    return true;
  }
  meta.attempts = (meta.attempts || 0) + 1;
  update(ctx.db, 'messages', row.id, { meta_json: JSON.stringify(meta) });

  const ours = [ctx.config.mail.from, ctx.config.brand.supportEmail, ctx.config.ownerEmail].map(normalizeEmail).filter(Boolean);
  if (ours.includes(sender)) { finish(ctx, row.id, 'processed', { ...meta, skipped: 'own' }, 'own'); return true; }

  const original = findOriginal(ctx, msg);
  const c = await classify(ctx, msg);
  const customer = sender && !c.dsn ? get(ctx.db, `SELECT * FROM customers c WHERE lower(email)=? AND ${BUYER} ORDER BY (status IN ('active','past_due','canceling')) DESC, id DESC LIMIT 1`, sender) : null;
  const prospect = findProspect(ctx, sender, original);
  const references = [...new Set([...(msg.references || []), msg.inReplyTo, messageId].map(bareId).filter(Boolean))].slice(-20).map((x) => `<${x}>`);
  Object.assign(meta, {
    intent: c.intent, by: c.by, confidence: c.confidence, facts: c.facts, unanswered: c.unanswered, refund: c.refund, cancel: c.cancel, optOut: c.optOut, legal: c.legal, threat: c.threat,
    prospectId: prospect?.id, unverified: !verifiedSender(ctx, msg, sender), references, thread: references[0],
  });

  tx(ctx.db, () => {
    // Un automático no cuenta como respuesta: no se enlaza al contacto para que la secuencia pueda seguir.
    update(ctx.db, 'messages', row.id, { kind: c.auto && !c.intent.startsWith('bounce') ? `auto:${c.intent}` : c.intent, customer_id: customer?.id, prospect_id: c.auto ? null : prospect?.id, meta_json: JSON.stringify(meta) });
    logEvent(ctx, 'mail.in', `message:${row.id}`, { intent: c.intent, by: c.by, auto: c.auto });
    applyToDb(ctx, { c, sender, prospect, customer, original });
    update(ctx.db, 'messages', row.id, { status: c.auto || !wantsAnswer(ctx, c, { sender, prospect, customer }) ? 'processed' : 'deferred' });
  });
  stats.processed++;
  // Lo que pide respuesta queda en la base: inboxTick lo contesta ahora y lo repite si falla.
  return true;
}

async function answerPending(ctx, row, stats) {
  try { await answer(ctx, row, stats); } catch (err) {
    stats.errors++;
    ctx.log(`buzón: respuesta pendiente #${row.id} no resuelta (${err.code || err.name})`);
    const meta = parse(get(ctx.db, 'SELECT meta_json FROM messages WHERE id=?', row.id).meta_json);
    meta.answerErrors = (meta.answerErrors || 0) + 1;
    update(ctx.db, 'messages', row.id, { meta_json: JSON.stringify(meta) });
    if (meta.answerErrors === 3) logEvent(ctx, 'alert.inbox', `message:${row.id}`, { error: String(err.code || err.name) });
  }
}

function finish(ctx, id, status, meta, kind) {
  update(ctx.db, 'messages', id, { status, meta_json: JSON.stringify(meta), ...(kind && { kind }) });
}

function findProspect(ctx, sender, original) {
  if (original?.prospect_id) return get(ctx.db, 'SELECT * FROM prospects WHERE id=?', original.prospect_id);
  if (!sender) return null;
  const byEmail = get(ctx.db, 'SELECT * FROM prospects WHERE lower(contact_email)=?', sender);
  if (byEmail || isFreeDomain(domainOf(sender))) return byEmail || null;
  return get(ctx.db, "SELECT p.* FROM prospects p JOIN businesses b ON b.id=p.business_id WHERE lower(b.domain) IN (?,?)", domainOf(sender), `www.${domainOf(sender)}`) || null;
}

/**
 * ¿Nuestro servidor de correo comprobó que el remitente es quien dice ser? Sin prueba positiva, no.
 * Solo vale la cabecera de más arriba y con el nombre de nuestro servidor: las demás las puede escribir cualquiera.
 */
export function verifiedSender(ctx, msg, sender) {
  const domain = sender && domainOf(sender), server = ctx.config.mail.authServer;
  if (!domain || !server) return false;
  // Comentarios y textos entre comillas pueden llevar palabras del remitente.
  const top = header(msg, 'authentication-results').split('\n')[0].toLowerCase().replace(/"[^"]*"/g, '').replace(/\([^()]*\)/g, '');
  const [id, ...results] = top.split(';').map((x) => x.trim());
  if (id.split(/\s+/)[0] !== server) return false;
  const words = results.map((r) => r.split(/\s+/));
  const dmarc = words.filter(([r]) => r.startsWith('dmarc='));
  if (dmarc.length > 1 || dmarc.some(([r]) => r === 'dmarc=fail')) return false;
  if (dmarc.some(([r, ...props]) => r === 'dmarc=pass' && props.includes(`header.from=${domain}`))) return true;
  // Muchos negocios pequeños no publican DMARC: vale una firma DKIM de su propio dominio.
  return words.some(([r, ...props]) => r === 'dkim=pass' && props.some((p) => p === `header.d=${domain}` || (p.startsWith('header.i=') && p.endsWith(`@${domain}`))));
}

// ——— Lo que cambia en la base, sin enviar nada ———
function applyToDb(ctx, { c, sender, prospect, customer, original }) {
  const at = iso(ctx.now());
  const set = (state, nextTouch) => {
    const p = prospect && get(ctx.db, 'SELECT * FROM prospects WHERE id=?', prospect.id);
    if (!p || !ACTIVE.includes(p.state)) return;
    update(ctx.db, 'prospects', p.id, { state: state || p.state, next_touch_at: nextTouch ?? null, updated_at: at });
  };
  // suppress() extiende las bajas al negocio entero.
  const block = (reason) => {
    const values = new Set([sender, customer ? null : normalizeEmail(prospect?.contact_email), original?.prospect_id ? normalizeEmail(original.to_addr) : null]);
    const final = ['not_interested', 'wrong_person'].includes(reason);
    // El contacto pudo borrarse por antiguo; la web del negocio sigue ahí.
    if (!final && prospect && !customer) values.add(normalizeDomain(get(ctx.db, 'SELECT domain FROM businesses WHERE id=?', prospect.business_id)?.domain)?.replace(/^www\./, ''));
    for (const v of values) if (v) suppress(ctx, v, reason);
    if (prospect && !customer) {
      const state = final ? 'not_interested' : 'unsubscribed';
      if (!['customer', 'unsubscribed'].includes(prospect.state)) update(ctx.db, 'prospects', prospect.id, { state, next_touch_at: null, updated_at: at });
    }
  };

  if (c.dsn) return applyBounce(ctx, c.dsn, original);
  if (c.legal && !c.auto) {
    logEvent(ctx, 'alert.legal', prospect ? `prospect:${prospect.id}` : customer ? `customer:${customer.id}` : null, { threat: !!c.threat });
    return block(c.threat ? 'legal_threat' : 'angry');
  }
  if (c.optOut) return block('unsubscribe');
  switch (c.intent) {
    case 'cancel_request': return customer ? null : prospect ? block('unsubscribe') : null; // quien no es cliente y «cancela» se refiere a estos correos
    case 'complaint_legal': return block('angry');
    case 'not_interested': return block('not_interested');
    case 'wrong_person': return block('wrong_person');
    case 'out_of_office': {
      const until = c.until && c.until > ctx.now() ? +c.until + DAY : +ctx.now() + 7 * DAY;
      const p = prospect && get(ctx.db, 'SELECT state, next_touch_at FROM prospects WHERE id=?', prospect.id);
      if (p && ['ready', 'contacted'].includes(p.state) && p.next_touch_at) set(null, iso(Math.max(until, +new Date(p.next_touch_at))));
      return null;
    }
    case 'auto_reply': return null;
    case 'interested': return set(customer ? null : 'interested');
    default: return set(prospect?.state === 'interested' ? null : 'replied');
  }
}

function applyBounce(ctx, dsn, original) {
  // Solo cuentan direcciones a las que escribimos: un aviso falso no puede tocar a nadie más.
  let known = dsn.recipients.filter((r) => get(ctx.db, "SELECT 1 FROM messages WHERE direction='out' AND lower(to_addr)=?", r));
  // Si el buzón reenviaba, el aviso nombra otra dirección; cita nuestro mensaje, así que vale la que usamos.
  if (!known.length) known = [normalizeEmail(original?.to_addr)].filter(Boolean);
  for (const email of known) {
    const p = get(ctx.db, 'SELECT * FROM prospects WHERE lower(contact_email)=?', email);
    const entity = p ? `prospect:${p.id}` : null;
    if (dsn.kind === 'abuse') { suppress(ctx, email, 'spam_complaint'); logEvent(ctx, 'alert.spam_complaint', entity); continue; }
    if (dsn.kind === 'info') continue;
    logEvent(ctx, dsn.policy ? 'mail.blocked' : `mail.${dsn.kind}_bounce`, entity, { code: dsn.code });
    const softs = entity ? get(ctx.db, "SELECT COUNT(*) AS n FROM events WHERE type='mail.soft_bounce' AND entity=?", entity).n : 0;
    if (dsn.kind === 'hard' || softs >= LIMITS.softBounces) suppress(ctx, email, 'bounced');
    else if (p?.next_touch_at && ['ready', 'contacted'].includes(p.state)) {
      update(ctx.db, 'prospects', p.id, { next_touch_at: iso(Math.max(+new Date(p.next_touch_at), +ctx.now() + 3 * DAY)), updated_at: iso(ctx.now()) });
    }
  }
}

// ——— Respuestas ———
function wantsAnswer(ctx, c, { sender, prospect, customer }) {
  if (!sender) return false;
  if (customer) return true;
  if (c.optOut || c.legal || ['unsubscribe', 'complaint_legal', 'not_interested'].includes(c.intent)) return false;
  if (c.intent === 'cancel_request') return !prospect;
  if (c.intent === 'wrong_person') return !!prospect;
  if (isSuppressed(ctx, sender)) return false;
  // Sin intención clara, callar: puede ser una baja que nadie ha entendido.
  if (c.intent === 'other' || c.intent === 'out_of_office') return false;
  return true;
}

async function answer(ctx, row, stats) {
  const meta = parse(row.meta_json);
  const customer = row.customer_id ? get(ctx.db, 'SELECT * FROM customers WHERE id=?', row.customer_id) : null;
  const prospect = row.prospect_id ? get(ctx.db, 'SELECT * FROM prospects WHERE id=?', row.prospect_id) : null;
  const to = row.from_addr;
  const final = meta.intent === 'wrong_person';
  const done = (extra = {}, status = 'processed') => finish(ctx, row.id, status, { ...meta, ...extra });
  const messageId = fixedId(ctx, 'reply', row.message_id);
  if (get(ctx.db, 'SELECT 1 FROM messages WHERE message_id=?', messageId)) return done(); // ya se reservó antes de un corte

  if (silenced(ctx, { to, prospectId: prospect?.id, customerId: customer?.id, final })) return done({ skipped: 'suppressed' });
  if (ctx.now() - new Date(row.created_at) > LIMITS.deferDays * DAY) return done({ skipped: 'too_old' });

  // Reembolsos y cancelaciones se ejecutan aunque no toque contestar todavía.
  const action = customer ? await customerActions(ctx, customer, meta) : {};
  if (customer) { meta.action = action; update(ctx.db, 'messages', row.id, { meta_json: JSON.stringify(meta) }); }

  const verdict = canReply(ctx, { row, meta, prospect, customer });
  if (verdict === 'wait') return done({}, 'deferred');
  if (verdict !== 'ok') { logEvent(ctx, 'mail.no_reply', `message:${row.id}`, { reason: verdict }); return done({ skipped: verdict }); }

  const text = customer ? customerText(ctx, customer, meta, action) : await prospectText(ctx, row, meta, prospect);
  if (text === null) return done({}, 'deferred');

  const id = tx(ctx.db, () => {
    const subject = /^\s*re\s*:/i.test(row.subject) ? row.subject : `Re: ${row.subject || 'your message'}`;
    const unsub = customer ? null : unsubscribeUrl(ctx, to);
    const out = reserve(ctx, {
      messageId, kind: 'reply', prospectId: prospect?.id, customerId: customer?.id, to, subject, inReplyTo: row.message_id, references: meta.references,
      text: `Hi,\n\n${text}${footer(ctx, unsub)}`, meta: { final, thread: meta.thread, inbound: row.id },
      headers: { 'Auto-Submitted': 'auto-replied', ...(unsub && { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }) },
    });
    done();
    return out;
  });
  if (id !== null && await transmit(ctx, id) === 'sent') stats.replies++;
}

function canReply(ctx, { row, meta, prospect, customer }) {
  const { config } = ctx;
  const to = row.from_addr;
  // Sin interruptor o sin dirección postal no sale nada a contactos; la respuesta espera.
  if (prospect && !customer && !config.outreach.enabled) return 'wait';
  if (!customer && !config.brand.postalAddress) return 'wait';
  const rows = all(ctx.db, "SELECT created_at, meta_json FROM messages WHERE direction='out' AND kind='reply' AND status<>'failed' AND (lower(to_addr)=? OR prospect_id=? OR customer_id=?)", to, prospect?.id ?? -1, customer?.id ?? -1);
  // A un contacto se le cuentan todos; a un cliente, los de cada hilo.
  const counted = customer ? rows.filter((r) => parse(r.meta_json).thread === meta.thread) : rows;
  if (counted.length >= LIMITS.repliesPerThread) return 'thread_limit';
  if (meta.intent === 'wrong_person' && rows.some((r) => parse(r.meta_json).final)) return 'said_goodbye';
  // El mismo texto otra vez es una máquina que no se anuncia, o alguien a quien ya se contestó.
  const gist = (body) => normalize(ownWords(body)).replace(/\d+/g, '');
  const answered = all(ctx.db, "SELECT m.body_text FROM messages m JOIN messages o ON o.in_reply_to=m.message_id AND o.direction='out' WHERE m.direction='in' AND m.from_addr=? AND m.id<>?", to, row.id);
  if (answered.some((m) => gist(m.body_text) === gist(row.body_text))) return 'repeated';
  if (counted.some((r) => ctx.now() - new Date(r.created_at) < LIMITS.hoursBetweenReplies * HOUR)) {
    // Si después llegó otro mensaje, se contesta ese y no este.
    const newer = get(ctx.db, "SELECT id, meta_json FROM messages WHERE direction='in' AND status='deferred' AND from_addr=? AND id>? ORDER BY id DESC", to, row.id);
    if (!newer) return 'wait';
    const m = parse(newer.meta_json);
    update(ctx.db, 'messages', newer.id, { meta_json: JSON.stringify({ ...m, facts: [...new Set([...(meta.facts || []), ...(m.facts || [])])] }) });
    return 'superseded';
  }
  if (customer && rows.filter((r) => ctx.now() - new Date(r.created_at) < DAY).length >= LIMITS.repliesPerThread) return 'wait';
  if (!prospect && !customer) {
    const today = get(ctx.db, "SELECT COUNT(*) AS n FROM messages WHERE direction='out' AND kind='reply' AND prospect_id IS NULL AND customer_id IS NULL AND created_at>=?", iso(ctx.now() - DAY)).n;
    if (today >= LIMITS.strangersPerDay) return 'wait';
  }
  return 'ok';
}

function footer(ctx, unsub) {
  const { brand } = ctx.config;
  const lines = ['', '', brand.name, 'Replies to this address are read and answered by an automated assistant.'];
  if (unsub) lines.push('', `Commercial message from ${brand.name}, ${brand.postalAddress}`, `Unsubscribe: ${unsub}`);
  else if (brand.postalAddress) lines.push(brand.postalAddress);
  return lines.join('\n');
}

const NOT_FOUND = 'I could not find a purchase under this email address. For security I can only act on requests sent from the address used at checkout. Please write from that one, or open the account link in your order confirmation.';

/** Null = todavía no: el informe de muestra se está preparando. */
async function prospectText(ctx, row, meta, prospect) {
  const { baseUrl } = ctx.config;
  const facts = factText(ctx.config, meta.facts || []);
  switch (meta.intent) {
    case 'wrong_person': return 'Thanks for letting me know, and sorry for the mix-up. I will not write to this address again.';
    case 'refund_request': case 'cancel_request': case 'customer_support': return `${NOT_FOUND}${facts ? `\n\n${facts}` : ''}`;
    case 'already_has_agency':
      return `Good to know. The report works alongside an agency: it only measures how AI assistants talk about your business, and I can send it so you can forward it to them.${sampleLine(ctx, prospect)}\n\n${factText(ctx.config, ['agency'])}`;
    case 'interested': {
      const agency = prospect?.channel === 'agency';
      let link = agency ? '' : await ensureSample(ctx, prospect);
      if (link === null) {
        if (ctx.now() - new Date(row.created_at) < LIMITS.sampleWaitHours * HOUR) return null;
        logEvent(ctx, 'alert.sample_missing', `prospect:${prospect.id}`);
        link = '';
      }
      if (agency) link = `\n\n${factText(ctx.config, ['agency'])}`;
      link ||= `\n\nYou can run a free check for your business here: ${baseUrl}/check`;
      const rest = factText(ctx.config, ['price', ...(meta.facts || []).filter((f) => f !== 'price')]);
      return `Thanks for your interest.${link}\n\n${rest}\n\nYou can order from the pricing page. There is a full refund within ${REFUND_DAYS} days if it is not useful to you.`;
    }
    default:
      if (!facts) return `I do not have a confirmed answer to that, and I would rather say so than guess.\n\nWhat I can do: explain how we measure AI visibility, what the report includes, what it costs and how refunds work. You can also run a free check here: ${baseUrl}/check`;
      return `${facts}${meta.unanswered ? '\n\nFor the rest of your question I do not have a confirmed answer, so I would rather not guess.' : ''}${sampleLine(ctx, prospect)}`;
  }
}

function sampleLine(ctx, prospect) {
  const token = prospect?.report_id ? get(ctx.db, 'SELECT token FROM reports WHERE id=?', prospect.report_id)?.token : null;
  return token ? `\n\nHere is the sample report for your business: ${ctx.config.baseUrl}/r/${token}` : '';
}

/** '' si no hay a quién hacerle la muestra; null si aún no se pudo crear. */
async function ensureSample(ctx, prospect) {
  if (!prospect) return '';
  const ready = sampleLine(ctx, prospect);
  if (ready) return ready;
  const { studyId } = parse(prospect.signal_json);
  if (studyId) {
    try {
      const build = ctx.deps?.buildReport || (await import('../measure/report.mjs')).buildReport;
      const report = await build(ctx, { businessId: prospect.business_id, studyId, kind: 'sample' });
      update(ctx.db, 'prospects', prospect.id, { report_id: report.id, updated_at: iso(ctx.now()) });
      return `\n\nHere is the sample report for your business: ${ctx.config.baseUrl}/r/${report.token}`;
    } catch (err) { ctx.log(`buzón: muestra del contacto ${prospect.id} sin crear (${err.code || err.name})`); }
  }
  enqueue(ctx, 'sample.build', { prospectId: prospect.id }, { dedupeKey: `sample.build:${prospect.id}` });
  return null;
}

async function fulfill(ctx, name) {
  if (ctx.deps?.[name]) return ctx.deps[name];
  const fn = (await import('../web/fulfill.mjs'))[name];
  if (typeof fn !== 'function') throw new Error(`fulfill.mjs no exporta ${name}`);
  return fn;
}

/** Ejecuta lo que pide un cliente. Solo con palabras claras suyas, nunca por la etiqueta del modelo. */
async function customerActions(ctx, customer, meta) {
  if (meta.action?.done) return meta.action;
  const out = { done: true };
  if (meta.unverified && (meta.refund || meta.cancel)) return { ...out, unverified: true };
  if (meta.refund && (meta.intent === 'refund_request' || meta.legal)) {
    const orders = all(ctx.db, `SELECT * FROM orders WHERE customer_id IN (${SAME_EMAIL}) ORDER BY created_at DESC, id DESC`, customer.email);
    const order = orders.find((o) => PAID.includes(o.status) && o.amount_cents > 0 && ctx.now() - new Date(o.created_at) <= REFUND_DAYS * DAY);
    if (order) {
      const r = await (await fulfill(ctx, 'refundOrder'))(ctx, order.id, 'customer_request');
      logEvent(ctx, 'mail.refund', `order:${order.id}`, { ok: r?.ok !== false, reason: r?.reason });
      if (r?.ok === false) out.refund = r.reason === 'window_closed' ? 'late' : r.reason;
      else {
        out.refunded = { cents: order.amount_cents, at: order.created_at };
        if (order.kind === 'monthly') out.cancelled = 'done'; // devolver el plan también lo termina
      }
    } else out.refund = orders.some((o) => ['refunded', 'refunding'].includes(o.status)) ? 'already_refunded' : orders.some((o) => o.status === 'disputed') ? 'disputed' : orders.length ? 'late' : 'none';
  }
  if (meta.cancel) out.cancelled ??= await cancelPlan(ctx, customer);
  return out;
}

async function cancelPlan(ctx, customer) {
  const c = get(ctx.db, `SELECT * FROM customers WHERE id IN (${SAME_EMAIL}) AND stripe_subscription_id IS NOT NULL AND status<>'canceled' ORDER BY id DESC LIMIT 1`, customer.email);
  if (!c) return 'none';
  if (c.status === 'canceling') return 'done';
  const r = await (await fulfill(ctx, 'cancelSubscription'))(ctx, c.id);
  if (r?.ok === false) return 'none';
  logEvent(ctx, 'mail.cancel', `customer:${c.id}`);
  return 'done';
}

function customerText(ctx, customer, meta, action) {
  const account = accountUrl(ctx, customer);
  const parts = [];
  if (action.unverified) return `I received a request about your account that I could not verify as coming from you, so nothing has changed. To cancel or ask for a refund, please use your account page: ${account}`;
  if (action.refunded) parts.push(`Your refund of $${(action.refunded.cents / 100).toFixed(2)} for the order placed on ${action.refunded.at.slice(0, 10)} has been issued to the card you paid with. Banks usually take 5 to 10 business days to show it.`);
  if (action.refund === 'already_refunded') parts.push('The refund for your order is already on its way to the card you paid with. Banks usually take 5 to 10 business days to show it.');
  if (action.refund === 'late') parts.push(`Refunds are available within ${REFUND_DAYS} days of payment, and your last payment is older than that, so I cannot issue one. You can cancel a monthly plan at any time by replying "cancel my plan".`);
  if (action.refund === 'disputed') parts.push('Your bank is already handling a dispute for this payment, so the refund goes through them and I cannot issue a second one.');
  if (action.refund === 'credited_to_plan') parts.push('That payment was credited to your monthly plan, so there is nothing separate to refund.');
  if (action.refund === 'none') parts.push('I could not find a payment under this email address. If you paid from another address, please write from that one.');
  if (action.cancelled === 'done') parts.push('Your monthly plan is cancelled and it will not renew. Your past reports stay available.');
  if (action.cancelled === 'none' && !action.refunded) parts.push('There is no active monthly plan under this email address, so there is nothing left to cancel and you will not be charged.');
  if (meta.optOut && !action.cancelled) {
    parts.push('You are off our marketing list. You will still get emails about your orders and reports.');
    if (customer.stripe_subscription_id && ['active', 'past_due'].includes(customer.status)) parts.push('Your monthly plan is still active. If you want to end it too, reply "cancel my plan".');
  }
  if (!parts.length && meta.intent === 'refund_request') parts.push('If you want your money back, reply with the word "refund" and it will be processed automatically within the policy.');
  if (!parts.length && meta.intent === 'cancel_request') parts.push('If you want to end your monthly plan, reply "cancel my plan" and it will be done automatically.');
  const facts = factText(ctx.config, (meta.facts || []).filter((f) => !(f === 'refund' && parts.length)));
  if (facts && !action.refunded && !action.cancelled) parts.push(facts);
  if (!parts.length) {
    const report = get(ctx.db, 'SELECT token FROM reports WHERE customer_id=? ORDER BY id DESC LIMIT 1', customer.id);
    const pending = get(ctx.db, "SELECT 1 FROM orders WHERE customer_id=? AND fulfilled_at IS NULL AND status IN ('paid','working')", customer.id);
    parts.push('Thanks for your message.');
    if (report) parts.push(`Your latest report: ${ctx.config.baseUrl}/r/${report.token}`);
    if (pending) parts.push('Your order is paid and still being prepared. The link will arrive by email when it is ready.');
    parts.push('I can resend your report, process a refund or cancel a plan. For anything else I may not have a confirmed answer, and I would rather say so than guess.');
  }
  parts.push(`Your account: ${account}`);
  return parts.join('\n\n');
}
