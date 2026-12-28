// Correos a clientes (inglés) y resumen semanal del dueño (español, solo cifras).
import { get, all } from '../db.mjs';
import { PRICES } from '../config.mjs';
import { normalizeEmail } from './address.mjs';
import { REFUND_DAYS } from './facts.mjs';
import { isSuppressed, hasOrder, unsubscribeUrl } from './suppress.mjs';
import { fixedId, reserve, transmit } from './outbox.mjs';

const usd = (cents) => `$${(Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const day = (d) => new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const accountUrl = (ctx, customer) => `${ctx.config.baseUrl}/account/${customer.access_token}`;
const reportUrl = (ctx, d) => `${ctx.config.baseUrl}/r/${d.reportToken || get(ctx.db, 'SELECT token FROM reports WHERE id=?', d.reportId ?? 0)?.token}`;

const cents = (d) => d.cents ?? d.amountCents;
const list = (n) => (n === 1 ? 'One website fix is' : `${n || 'New'} website fixes are`);

// Los nombres son los que usan los trabajos `customer.mail` de src/web.
const TEMPLATES = {
  order_received: (c, d) => ({
    subject: `Order confirmed: ${PRICES[d.plan || d.kind]?.name || PRICES.report.name}`,
    text: `Thanks for your order${cents(d) ? ` (${usd(cents(d))})` : ''}.\n\nWe are now asking AI assistants the questions your customers would ask. You will get an email with the link as soon as the report is ready.\n\nYour account: ${c.account}\n\nIf it is not what you expected, you can get a full refund within ${REFUND_DAYS} days of payment. Just reply "refund" from this address.`,
  }),
  check_ready: (c, d) => ({
    subject: 'Your free AI visibility check is ready',
    text: `The check you asked for is ready:\n${c.report(d)}\n\nIt is a small sample, so treat the percentage as a first look. The full report asks more questions, repeats each one more times and includes a review of your website with specific fixes: ${c.pricing}`,
  }),
  report_ready: (c, d) => ({
    subject: 'Your AI visibility report is ready',
    text: `Your report is ready:\n${c.report(d)}\n\nIt shows how often AI assistants mentioned your business, who they named instead, and what to fix on your website first. The number of answers and the date are next to every figure.\n\nYour account: ${c.account}`,
  }),
  monthly_ready: (c, d) => ({
    subject: 'Your monthly AI visibility report is ready',
    text: `${d.reused ? 'Your plan is active. We are using the measurement from your recent report, so you do not have to wait for a new one' : "This month's measurement is done"}:\n${c.report(d)}\n\nAI answers vary from day to day, so look at the range as well as the percentage. Any website fixes we prepared are in your account, and nothing is published until you approve it.\n\nYour account: ${c.account}`,
  }),
  fixes_pending: (c, d) => ({
    subject: `${list(d.count)} waiting for your approval`,
    text: `${list(d.count)} waiting for you. Nothing is published until you approve it.\n\nReview and approve here: ${c.account}`,
  }),
  payment_failed: (c, d) => ({
    subject: 'Your payment did not go through',
    text: `We could not charge your card${cents(d) ? ` for ${usd(cents(d))}` : ''}. The payment provider may try the charge again.\n\nTo update your card, open your account: ${c.account}\n\nIf you would rather stop, reply "cancel" and the plan will end.`,
  }),
  refund_done: (c, d) => ({
    subject: 'Your refund is on its way',
    text: `${d.duplicate ? 'You were charged twice for the same plan, so we refunded the second payment. Your plan stays active.' : `We refunded ${cents(d) ? usd(cents(d)) : 'your payment'} to the card you paid with.`} Banks usually take 5 to 10 business days to show it.\n\nThere is nothing else you need to do.`,
  }),
  order_failed_refunded: (c, d) => ({
    subject: 'We could not complete your report, so we refunded you',
    text: `Something went wrong on our side and we could not finish your report. We refunded ${cents(d) ? usd(cents(d)) : 'your payment'} to the card you paid with. Banks usually take 5 to 10 business days to show it.\n\nSorry about that. There is nothing else you need to do.`,
  }),
  plan_canceling: (c, d) => ({
    subject: 'Your plan is cancelled',
    text: `Your monthly plan will not renew and you will not be charged again.${d.endsAt ? ` It stays active until ${day(d.endsAt)}.` : ''}\n\nYour past reports stay available here: ${c.account}`,
  }),
  plan_ended: (c) => ({
    subject: 'Your plan has ended',
    text: `Your monthly plan has ended and there will be no more charges.\n\nYour past reports stay available here: ${c.account}`,
  }),
};
export const TEMPLATE_NAMES = Object.keys(TEMPLATES);

const KEYS = ['dedupeKey', 'orderId', 'invoiceId', 'reportId', 'reportToken', 'subscriptionId', 'endsAt'];

/**
 * Un solo envío por cliente, plantilla y objeto (ver KEYS). Sin nada que lo distinga, uno al día.
 * No lanza si falla el correo: queda en cola y sale en la siguiente vuelta del buzón.
 */
export async function sendCustomerMail(ctx, customerId, template, data = {}) {
  if (!TEMPLATES[template]) throw new TypeError(`Plantilla desconocida: ${template}`);
  const key = KEYS.find((k) => data[k] !== undefined && data[k] !== null) || 'day';
  const value = key === 'day' ? ctx.now().toISOString().slice(0, 10) : data[key];
  const customer = get(ctx.db, 'SELECT * FROM customers WHERE id=?', customerId);
  const to = normalizeEmail(customer?.email);
  if (!to) throw new Error('Cliente sin correo');
  // Quien solo pidió la comprobación gratis no es cliente: su baja también corta estos correos.
  const lead = !hasOrder(ctx, customerId);
  if (lead && isSuppressed(ctx, to)) return { status: 'suppressed' };
  const { subject, text } = TEMPLATES[template]({ account: accountUrl(ctx, customer), report: (d) => reportUrl(ctx, d), pricing: `${ctx.config.baseUrl}/pricing` }, data);
  const messageId = fixedId(ctx, 'tx', customerId, template, key, value);
  const { brand } = ctx.config;
  const footer = `\n\n${brand.name}${brand.postalAddress ? `, ${brand.postalAddress}` : ''}\nQuestions? Reply to this email. Replies are answered by an automated assistant.${lead ? `\nUnsubscribe: ${unsubscribeUrl(ctx, to)}` : ''}`;
  const id = reserve(ctx, { messageId, kind: `tx:${template}`, customerId, to, subject, text: `Hi,\n\n${text}${footer}`, headers: { 'Auto-Submitted': 'auto-generated' } });
  if (id === null) return { status: 'duplicate', messageId };
  return { status: await transmit(ctx, id), messageId };
}

function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return `${d.getUTCFullYear()}-S${String(Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7)).padStart(2, '0')}`;
}

/** Cifras de los últimos 7 días. Se envía una vez por semana si hay OWNER_EMAIL; devuelve el texto en todo caso. */
export async function ownerSummary(ctx) {
  const since = new Date(ctx.now() - 7 * 864e5).toISOString();
  const n = (sql, ...a) => Number(Object.values(get(ctx.db, sql, ...a))[0] ?? 0);
  const event = (type) => n('SELECT COUNT(*) FROM events WHERE type=? AND created_at>=?', type, since);
  const inbound = (kinds) => n(`SELECT COUNT(*) FROM messages WHERE direction='in' AND kind IN (${kinds.map(() => '?').join(',')}) AND created_at>=?`, ...kinds, since);
  const money = (c) => `${(c / 100).toLocaleString('es-ES', { maximumFractionDigits: 2 })} USD`;
  const PAID = "status IN ('paid','working','fulfilled')";
  const active = n("SELECT COUNT(*) FROM customers WHERE plan='monthly' AND status IN ('active','past_due')");
  const states = all(ctx.db, 'SELECT state, COUNT(*) AS c FROM prospects GROUP BY state ORDER BY c DESC').map((r) => `${r.state} ${r.c}`).join(', ') || 'ninguno';
  const lines = [
    'Ventas',
    `- Pedidos cobrados: ${n(`SELECT COUNT(*) FROM orders WHERE ${PAID} AND created_at>=?`, since)} (${money(n(`SELECT COALESCE(SUM(amount_cents),0) FROM orders WHERE ${PAID} AND created_at>=?`, since))})`,
    `- Reembolsados, de los pedidos de esta semana: ${n("SELECT COUNT(*) FROM orders WHERE status='refunded' AND created_at>=?", since)}`,
    `- Planes mensuales activos: ${active} (${money(active * PRICES.monthly.cents)} al mes)`, '',
    'Captación por correo',
    `- Correos enviados: ${n("SELECT COUNT(*) FROM messages WHERE direction='out' AND kind='outreach' AND status='sent' AND created_at>=?", since)}`,
    `- Interesados: ${inbound(['interested'])}. Preguntas: ${inbound(['question'])}. No interesados: ${inbound(['not_interested', 'already_has_agency', 'wrong_person'])}`,
    `- Bajas: ${inbound(['unsubscribe'])} por correo. Rebotes: ${inbound(['bounce_hard', 'bounce_soft'])}. Quejas, insultos o amenazas: ${event('alert.legal') + event('alert.spam_complaint')}`,
    `- Contactos por estado, en total: ${states}`, '',
    'Funcionamiento',
    `- Informes creados: ${n('SELECT COUNT(*) FROM reports WHERE created_at>=?', since)}`,
    `- Gasto en treg: ${(n('SELECT COALESCE(SUM(COALESCE(cost_micro,reserved_micro)),0) FROM ledger WHERE created_at>=?', since) / 1e6).toFixed(2)} USD`,
    `- Trabajos fallidos: ${event('job.failed')}. Avisos: ${n("SELECT COUNT(*) FROM events WHERE type LIKE 'alert.%' AND created_at>=?", since)}. Correos sin confirmar: ${event('mail.not_confirmed')}`,
  ];
  const week = isoWeek(ctx.now());
  const subject = `Resumen semanal ${week}: ${ctx.config.brand.name}`;
  const text = `${lines.join('\n')}\n\nNo tienes que hacer nada.`;
  const to = normalizeEmail(ctx.config.ownerEmail);
  if (!to) return { subject, text, status: 'no_owner' };
  const id = reserve(ctx, { messageId: fixedId(ctx, 'owner', week), kind: 'tx:owner_summary', to, subject, text, headers: { 'Auto-Submitted': 'auto-generated' } });
  return { subject, text, status: id === null ? 'duplicate' : await transmit(ctx, id) };
}
