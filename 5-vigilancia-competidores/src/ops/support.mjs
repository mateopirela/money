// Atención por correo sin personas. Primero reglas fijas; solo lo que no encaja pasa por Claude, que
// elige una acción de una lista cerrada. Los textos son siempre nuestros.
// El remitente de un correo se falsifica: con él solo se hace algo inofensivo (dejar de escribirle y
// contestar a ese mismo buzón). Todo lo demás exige un enlace firmado o un código que solo ve el buzón real.
import { isEmail, newId, normEmail, sha } from '../core/util.mjs';
import { raiseAlert } from './alerts.mjs';
import { call, customerByEmail, dayKey, hoursSince, recordEvent, safeError } from './common.mjs';
import { sendEmail, suppress } from './email.mjs';
import { FAQ, FAQ_IDS } from './faq.mjs';
import { writeWithClaude } from './llm.mjs';
import { layout } from './templates.mjs';

const MAX_REPLIES_PER_DAY = 3; // por dirección, que incluye cualquier hilo suyo
const MAX_REPLIES_TOTAL = 200; // un ataque con remitentes falsos no nos convierte en emisores de spam
const REFUND_DAYS = 7;

const ACTIONS = ['manage_link', 'cancel', 'change_rivals', 'billing', 'refund', 'product_question', 'stop', 'legal', 'privacy', 'out_of_scope'];

const RULES = {
  legal: /\b(lawyers?|attorneys?|legal (action|notice|department|counsel|team)|lawsuit|sue|suing|cease (and|&) desist|subpoena|court order|small claims|trademark infring\w*|copyright infring\w*|dmca)\b/i,
  privacy: /\b(gdpr|ccpa|cpra|right to (be forgotten|erasure|know)|(delete|erase|remove) (all )?(of )?(my|our) (personal )?(data|information|info|account|records)|do not sell|data (deletion|access|subject) request)\b/i,
  refund: /\b(refund(ed|s)?|money back|charge ?back|dispute (the|this|a) charge)\b/i,
  stop: /\b(unsubscribe|opt(ing)? ?out|remove me|take me off|stop (e-?mailing|contacting|writing|messaging)|stop sending( me| us)?( any| all| your| these| this| the)*( e-?mails?| messages?| reports?| newsletters?|(?<= these| this))|(don'?t|do not|never) (e-?mail|contact|write|message) (me|us)|no more e-?mails?)\b/i,
  cancel: /\b(cancel(l?ing|l?ed|lation)?|end my (plan|subscription|trial)|close my account)\b/i,
};
const SHORT_STOP = /^\W*(please\W+)?(stop|end|quit|remove|unsubscribe)\W*(please|thanks|thank you)?\W*$/i;
const AUTO_SUBJECT = /^\s*(auto(matic)?[ -]?(reply|response)|autoreply|out of (the )?office|undeliver\w*|delivery (status|has failed|failure)|mail delivery|returned mail|failure notice|away from)/i;
const ROBOT = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?|abuse|auto-?reply)([+.\-@]|$)/i;

export function parseFrom(from) {
  const s = String(from || '').trim();
  const m = s.match(/<([^<>]+)>\s*$/);
  const email = normEmail(m ? m[1] : s);
  return isEmail(email) ? email : null;
}

/** Quita lo citado: nuestros propios correos llevan "unsubscribe" y "cancel" al pie. */
export function ownWords(text) {
  const out = [];
  const lines = String(text || '').slice(0, 20000).split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*(-{2,}\s*(original|forwarded) message|_{10,}|From: .+@)/i.test(line)) break;
    // Gmail parte a veces la cabecera de la cita en dos líneas.
    if (/^\s*On .{5,}/.test(line) && /wrote:\s*$/.test(`${line} ${/wrote:\s*$/.test(line) ? '' : lines[i + 1] || ''}`.trim())) break;
    out.push(line);
  }
  return out.join('\n').trim().slice(0, 4000);
}

export async function handleInbound(ctx, { messageId, from, subject = '', text = '', headers = {} }) {
  if (!messageId) throw new Error('handleInbound necesita messageId');
  const id = sha(messageId);
  if (!(await claimInbound(ctx, id))) return { action: 'duplicate' };
  const email = parseFrom(from);
  const finish = async (action, extra = {}) => {
    await ctx.store.update('inbound', id, (d) => ({ ...d, status: 'done', action, ...extra }));
    ctx.log('inbound', { action });
    return { action };
  };
  try {
    if (!email || isAutomatic(ctx, email, subject, headers)) return await finish('ignored_automatic');
    const body = ownWords(text);
    const customer = await customerByEmail(ctx, email);
    await ctx.store.update('inbound', id, (d) => ({
      ...d, from: email, fromHash: sha(email), subject: String(subject).slice(0, 300), text: body, ...(customer ? { customerId: customer.id } : {}),
    }));

    const code = body.match(/^\W*(DELETE-[A-Z0-9]{10})\W*$/im)?.[1];
    if (code) return await finish(await confirmErase(ctx, { id, email, code: code.toUpperCase(), customer, headers, messageId, subject }));

    const plain = `${/^re:/i.test(subject) ? '' : subject}\n${body}`;
    // Pedir la baja se cumple siempre, diga lo que diga el resto del mensaje.
    const wantsStop = SHORT_STOP.test(body) || (!body && SHORT_STOP.test(subject)) || RULES.stop.test(plain);
    if (wantsStop) await suppress(ctx, email, 'unsubscribe');
    let action = ['legal', 'privacy', 'refund'].find((k) => RULES[k].test(plain))
      || (wantsStop ? 'stop' : RULES.cancel.test(plain) ? 'cancel' : null);
    let faqId = null;
    if (!action) ({ action, faqId } = await classify(ctx, { subject: String(subject).slice(0, 300), message: body, isCustomer: Boolean(customer) }));
    if (action === 'stop' && !wantsStop) await suppress(ctx, email, 'unsubscribe');

    const reply = await respond(ctx, { action, faqId, id, email, customer });
    if (!reply) return await finish(action);
    const sent = await replyTo(ctx, { id, email, customer, messageId, subject, reply });
    return await finish(sent ? action : `${action}_no_reply`);
  } catch (e) {
    // Se libera para que el reintento del webhook lo complete; la respuesta tiene clave propia y no se repite.
    await ctx.store.update('inbound', id, (d) => ({ ...d, status: 'error', error: safeError(e) }));
    ctx.log('inbound_error', { error: safeError(e) });
    throw e;
  }
}

async function claimInbound(ctx, id) {
  let mine = false;
  await ctx.store.update('inbound', id, (d) => {
    mine = !d || d.status === 'error' || !d.status || (d.status === 'working' && hoursSince(ctx, d.claimedAt) > 0.1);
    const at = ctx.now().toISOString();
    return mine ? { ...d, status: 'working', claimedAt: at, at: d?.at || at } : undefined;
  });
  return mine;
}

function isAutomatic(ctx, email, subject, headers) {
  const h = Object.fromEntries((Array.isArray(headers) ? headers.map((x) => [x.name, x.value]) : Object.entries(headers || {}))
    .map(([k, v]) => [String(k).toLowerCase(), String(v).toLowerCase()]));
  if (h['auto-submitted'] && h['auto-submitted'] !== 'no') return true;
  if (/bulk|list|junk|auto_reply/.test(h.precedence || '') || h['x-autoreply'] || h['x-autorespond'] || h['return-path'] === '<>') return true;
  const own = [ctx.config.email.from, ctx.config.email.replyTo, ctx.config.outreach.from].map(parseFrom);
  return ROBOT.test(email) || AUTO_SUBJECT.test(subject) || own.includes(email);
}

async function classify(ctx, input) {
  const r = input.message ? await writeWithClaude(ctx, {
    system: `You sort emails sent to a small company that emails US online stores a weekly report about their competitors. Pick the one action that fits what the sender wants. You don't write the reply.

Actions:
- manage_link: wants to see or change their account, or you are unsure what a customer needs
- cancel: wants to end their plan
- change_rivals: wants to add, remove or swap the competitors we follow
- billing: asks about a charge, invoice, card or payment
- refund: wants money back
- product_question: asks something one of the listed answers covers. Set faq_id to that answer
- stop: wants no more email from us
- legal: threatens or announces legal action, or claims we broke the law
- privacy: asks what data we hold, or asks to delete it
- out_of_scope: sales pitches, spam, or anything else

Set faq_id to null unless the action is product_question. If no listed answer truly covers the question, use manage_link.

Answers:
${FAQ_IDS.map((k) => `- ${k}: ${FAQ[k]}`).join('\n')}`,
    input,
    schema: {
      type: 'object', additionalProperties: false, required: ['action', 'faq_id'],
      properties: { action: { type: 'string', enum: ACTIONS }, faq_id: { anyOf: [{ type: 'string', enum: FAQ_IDS }, { type: 'null' }] } },
    },
    maxTokens: 200,
  }) : null;
  if (!r) return { action: 'manage_link', faqId: null };
  if (r.action === 'product_question' && !r.faq_id) return { action: 'manage_link', faqId: null };
  return { action: r.action, faqId: r.faq_id };
}

/** Devuelve { paragraphs, link? } o null si lo correcto es no contestar. */
async function respond(ctx, { action, faqId, id, email, customer }) {
  const { baseUrl } = ctx.config;
  // Va al buzón de la ficha, que es la misma dirección que escribió: un remitente falso no recibe nada.
  const link = customer
    ? { label: 'Open my account', url: await call(ctx, 'manageUrl', customer.id) }
    : { label: 'Visit our site', url: baseUrl };
  const noAccount = "We couldn't find an account under this email address. If you signed up with a different one, please write to us from there.";
  const live = customer && ['active', 'past_due'].includes(customer.status);

  switch (action) {
    case 'stop':
      // A un cliente que paga hay que decirle que el cobro sigue; a los demás, silencio.
      if (live) await ctx.store.update('customers', customer.id, (c) => ({ ...c, ops: { ...c.ops, pausedNoticeAt: ctx.now().toISOString() } })); // el ciclo no lo repite
      return live ? { paragraphs: ["Done. We won't email you any more reports.", "This doesn't cancel your plan, and you're still being billed. To stop paying, cancel on your account page."], link } : null;
    case 'cancel':
      return customer
        ? { paragraphs: ['You can cancel on your account page. It takes one click, and nobody will ask you to call or explain.', "We don't cancel from an email alone, because anyone can fake a sender address."], link }
        : { paragraphs: [noAccount], link };
    case 'change_rivals':
      return customer
        ? { paragraphs: ['You can change your competitors on your account page. The new list applies from your next report.'], link }
        : { paragraphs: [noAccount], link };
    case 'billing':
      return customer
        ? { paragraphs: ['Your account page shows your plan. You can update your card and download invoices there too.', `If you were charged and want that payment back, you can refund it there too. We refund the latest charge in full within ${REFUND_DAYS} days of it.`], link }
        : { paragraphs: [noAccount], link };
    case 'refund':
      return refund(ctx, { id, customer, link, noAccount });
    case 'privacy':
      return privacy(ctx, { id, email, customer, link });
    case 'legal':
      if (!customer) await suppress(ctx, email, 'legal');
      await raiseAlert(ctx, {
        id: `legal:${id}`, kind: 'legal', needsOwner: true, data: { inboundId: id, handOver: true },
        message: 'A legal message came in. We only acknowledged it. Please read it and decide what to answer.',
      });
      return { paragraphs: ["We've received your message and flagged it for the owner of the business.", ...(customer ? [] : ["We've also stopped sending marketing email to this address."])] };
    case 'product_question':
      return { paragraphs: [FAQ[faqId]], link };
    case 'out_of_scope':
      return null;
    default:
      return { paragraphs: ['Thanks for writing. This inbox is answered automatically.', customer
        ? 'On your account page you can see your plan, change your competitors, update your card or cancel.'
        : 'You can read how the reports work and start a free trial on our site.'], link };
  }
}

/** El correo solo da el enlace: la devolución se pide en la página firmada, porque un remitente se puede falsificar. */
async function refund(ctx, { id, customer, link, noAccount }) {
  if (!customer) return { paragraphs: [noAccount], link };
  if (!customer.stripeCustomerId) return { paragraphs: ["We don't have any charge on record for your account, so there's nothing to refund. The trial is free and we never asked for your card."], link };
  await recordEvent(ctx, 'refund_requested', { id: `refund_requested:${id}`, customerId: customer.id });
  return {
    paragraphs: [`You can refund your latest charge yourself on your account page if it's ${REFUND_DAYS} days old or less. Press "Refund and end my plan" at the bottom.`,
      'The full amount goes back to the card you paid with and your plan ends right away. Older charges aren\'t refundable, but you can cancel there so nothing else is charged.'],
    link,
  };
}

/** Borrar exige responder con un código enviado al buzón: es la prueba de que quien lo pide es su dueño. */
async function privacy(ctx, { id, email, customer, link }) {
  if (!customer) await suppress(ctx, email, 'privacy');
  await raiseAlert(ctx, { id: `privacy:${id}`, kind: 'privacy', message: 'Privacy request received and handled automatically.', data: { inboundId: id } });
  if (!customer) {
    return { paragraphs: ["We don't have an account under this email address.", "We've stopped all marketing email to it. To honor that, we keep a coded version of the address that can't be read back, and nothing else from this request after 30 days."] };
  }
  const code = `DELETE-${newId('x').slice(2, 12).toUpperCase()}`;
  await ctx.store.put('pendingActions', `erase:${customer.id}`, { type: 'erase', customerId: customer.id, codeHash: sha(code), at: ctx.now().toISOString(), status: 'awaiting_code' });
  return {
    paragraphs: [
      'We hold your email address, your store address, the competitors you picked, your past reports and your messages to us. Card details stay with Stripe, and we never see them.',
      `To delete all of it, reply with only this code: ${code}. That proves the request comes from this inbox. The code works for 7 days.`,
      'Deleting your data also cancels your plan. If you have already paid for the current period, your data is deleted when that period ends.',
      'If you only wanted to know what we hold, there is nothing else to do.',
    ],
    link,
  };
}

async function confirmErase(ctx, { id, email, code, customer, messageId, subject }) {
  const pend = customer && (await ctx.store.get('pendingActions', `erase:${customer.id}`));
  const ok = pend?.status === 'awaiting_code' && pend.codeHash === sha(code) && hoursSince(ctx, pend.at) <= 7 * 24;
  if (!ok) return 'erase_code_rejected';
  // La marca va antes: si la baja en Stripe falla, el reintento la completa.
  await ctx.store.update('customers', customer.id, (c) => (c ? { ...c, ops: { ...c.ops, erase: true } } : undefined));
  const r = await call(ctx, 'cancelCustomer', customer.id, 'privacy request');
  await replyTo(ctx, {
    id, email, customer, messageId, subject,
    reply: { paragraphs: [r?.status === 'ends_at_period'
      ? "Your plan is canceled and won't renew. We'll delete your data when the period you already paid for ends."
      : "Your plan is canceled, and we'll delete your data within a day. This is the last email you'll get from us."] },
  });
  await ctx.store.update('pendingActions', `erase:${customer.id}`, (p) => (p ? { ...p, status: 'confirmed' } : undefined));
  return 'erase_confirmed';
}

async function takeSlot(ctx, id, max) {
  let ok = false;
  await ctx.store.update('supportCounters', id, (d) => {
    ok = (d?.n || 0) < max;
    return ok ? { n: (d?.n || 0) + 1, at: ctx.now().toISOString() } : undefined;
  });
  return ok;
}

async function replyTo(ctx, { id, email, customer, messageId, subject, reply }) {
  const day = dayKey(ctx.now());
  if (!(await takeSlot(ctx, `${sha(email)}:${day}`, MAX_REPLIES_PER_DAY)) || !(await takeSlot(ctx, `all:${day}`, MAX_REPLIES_TOTAL))) {
    ctx.log('support_reply_capped');
    return false;
  }
  const s = String(subject || 'your message').replace(/^(\s*re:\s*)+/i, '').slice(0, 150);
  const r = await sendEmail(ctx, {
    key: `support:${id}`, to: email, customerId: customer?.id, kind: 'transactional',
    ...layout(ctx.config.brand, `Re: ${s}`, reply.paragraphs, reply.link),
    headers: { 'Auto-Submitted': 'auto-replied', 'In-Reply-To': messageId, References: messageId },
  });
  return r.status !== 'suppressed' && !r.dead;
}
