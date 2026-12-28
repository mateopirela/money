#!/usr/bin/env node
// Órdenes para el agente operador y para el dueño. La salida es pública (registros del repo): nunca
// lleva correos, dominios de clientes ni valores de variables.
import { realpathSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createContext } from './core/context.mjs';
import { addDays, esc, isEmail, normDomain, sha, weekKey } from './core/util.mjs';
import { call, dep, hoursSince, listAll, safeError } from './ops/common.mjs';
import { sendEmail } from './ops/email.mjs';
import { PRICE } from './ops/templates.mjs';
import { runTick, weeklyForecast } from './ops/tick.mjs';

const HELP = `Uso: node src/cli.mjs <orden>
  tick                         un ciclo completo (se puede repetir sin riesgo)
  status [--days 30]           clientes, ingresos, costes, captación y alertas
  preflight                    qué variables faltan y qué apaga cada una
  demo --store a.com --rivals b.com,c.com --out informe.html [--max-usd 0.18]
  send-test                    correo de prueba, solo a OWNER_ALERT_EMAIL`;

// Peor caso por tienda según engine/collect.mjs: catálogo en varias páginas, Meta, Google y reseñas.
const MAX_CALLS_PER_STORE = 12;

export async function status(ctx, days = 30) {
  const since = addDays(ctx.now(), -days).toISOString();
  const customers = await listAll(ctx, 'customers');
  const states = {};
  for (const c of customers) states[c.status] = (states[c.status] || 0) + 1;
  const sum = (rows) => rows.reduce((a, c) => a + (PRICE[c.plan] || PRICE.standard), 0);
  const treg = { customers: 0, shared: 0 };
  for (const x of await listAll(ctx, 'tregCalls')) {
    if (x.at < since) continue;
    treg[String(x.customerId).startsWith('cus_') ? 'customers' : 'shared'] += (x.costMicro ?? Math.round((x.costUsd || 0) * 1e6)) / 1e6;
  }
  const llm = (await listAll(ctx, 'llmUsage')).filter((x) => x.at >= since).reduce((a, x) => a + (x.costUsd || 0), 0);
  const health = (await ctx.store.list('health', { newestFirst: true, limit: 1 }))[0];
  let funnel;
  try { funnel = withoutForeignRefs(await call(ctx, 'growthMetrics', days)); } catch (e) { funnel = { unavailable: safeError(e) }; }
  const mail = {};
  for (const m of await listAll(ctx, 'outbox')) mail[m.status] = (mail[m.status] || 0) + 1;
  const usd = (n) => Number(n.toFixed(4));
  return {
    at: ctx.now().toISOString(),
    days,
    customers: states,
    mrrUsd: sum(customers.filter((c) => c.status === 'active')),
    mrrAtRiskUsd: sum(customers.filter((c) => c.status === 'past_due' || (c.status === 'active' && c.cancelAtPeriodEnd))),
    costsUsd: { tregCustomers: usd(treg.customers), tregShared: usd(treg.shared), llm: usd(llm) },
    forecast: await weeklyForecast(ctx),
    mail,
    reportsThisWeek: (await listAll(ctx, 'reports', { week: weekKey(ctx.now()) })).length,
    lastTick: health ? {
      at: health.at, hoursAgo: Math.round(hoursSince(ctx, health.at)), late: hoursSince(ctx, health.at) > 26,
      pending: health.pending, errors: health.errors, steps: health.steps,
    } : null,
    alerts: (await listAll(ctx, 'alerts', { status: 'open' }))
      .map((a) => ({ kind: a.kind, needsOwner: a.needsOwner, since: a.firstAt, count: a.count, message: a.message })),
    refundRequests: (await listAll(ctx, 'events', { type: 'refund_requested' })).length,
    funnel,
  };
}

/** `ref` llega en la dirección web y lo puede escribir cualquiera: solo se enseñan etiquetas simples. */
function withoutForeignRefs(funnel) {
  for (const ch of Object.values(funnel?.channels || {})) {
    if (ch.refs) ch.refs = Object.fromEntries(Object.entries(ch.refs).filter(([k]) => /^[a-z0-9-]{1,40}$/.test(k)));
  }
  return funnel;
}

/** Solo nombres y efectos; nunca valores. */
export function preflight(c) {
  const stripe = c.stripe.key && c.stripe.webhookSecret && c.stripe.priceStandard;
  const rows = [
    ['APP_SECRET', c.appSecret.length >= 32, 'altas y enlaces de gestión, baja y pago (mínimo 32 caracteres)', true],
    ['BASE_URL', c.baseUrl.startsWith('https://'), 'enlaces de los correos y baja en un clic (debe ser https)', true],
    ['SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY', c.store.supabaseUrl && c.store.supabaseKey, 'datos permanentes (sin ellas, SQLite local)', true],
    ['CRON_SECRET', c.cronSecret, 'el ciclo automático', true],
    ['TREG_TOKEN', c.treg.token, 'datos de los competidores (en la nube de Claude lo pone el proxy)', true],
    ['POSTAL_ADDRESS', c.postalAddress, 'informes, fin de prueba y captación (CAN-SPAM)', true],
    ['RESEND_API_KEY', c.email.resendKey, 'todo el correo: queda guardado sin enviar', true],
    ['EMAIL_FROM', c.email.from, 'todo el correo', true],
    ['EMAIL_WEBHOOK_SECRET', c.email.inboundSecret, 'soporte automático, rebotes y quejas', true],
    ['STRIPE_SECRET_KEY + STRIPE_WEBHOOK_SECRET + STRIPE_PRICE_STANDARD', stripe, 'el cobro: las pruebas quedan en espera', true],
    ['EMAIL_REPLY_TO', c.email.replyTo, 'que las respuestas lleguen al soporte automático', false],
    ['OWNER_ALERT_EMAIL', isEmail(c.email.ownerAlert), 'avisos al dueño (saldo, cuentas, legal)', false],
    ['STRIPE_PRICE_BUNDLE', c.stripe.priceBundle || !c.partnerCodes.length, 'el precio de $149 con código', false],
    ['ANTHROPIC_API_KEY', c.llm.key, 'textos pulidos y clasificación de correos (se usan textos fijos)', false],
    ['Proveedor de contacto en frío', c.outreach.transport && c.outreach.enabled && c.outreach.from, 'contacto en frío; Resend no lo permite y falta conectar otro proveedor', false],
  ];
  return rows.map(([name, ok, affects, required]) => ({ name, ok: Boolean(ok), affects, required }));
}

async function demo(ctx, { store, rivals, out, maxUsd }, confirm) {
  const own = normDomain(store);
  const list = [...new Set(String(rivals || '').split(',').map(normDomain).filter(Boolean))].filter((d) => d !== own);
  if (!own || !list.length || list.length > 5 || !out) throw new Error('demo necesita --store, de 1 a 5 --rivals y --out');
  const worst = (list.length + 1) * MAX_CALLS_PER_STORE * ctx.config.treg.maxCostPerCall;
  console.log(`Coste máximo: $${worst.toFixed(2)}. Lo normal es mucho menos.`);
  if (maxUsd !== undefined) {
    if (!(Number(maxUsd) >= worst)) throw new Error(`--max-usd no cubre el coste máximo: usa al menos ${worst.toFixed(2)} o menos rivales`);
  } else if (!(await confirm('¿Seguir? (s/N) '))) {
    throw new Error('cancelado, no se ha gastado nada (sin terminal usa --max-usd)');
  }
  const report = await call(ctx, 'buildReport', {
    customerId: 'demo', storeDomain: own, rivals: list.map((domain) => ({ domain, name: domain })), week: weekKey(ctx.now()),
  });
  const body = await (await dep(ctx, 'renderReportPage'))(report, { brand: ctx.config.brand });
  const css = 'body{font-family:system-ui,sans-serif;max-width:760px;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#1a1a1a}';
  writeFileSync(out, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(ctx.config.brand)}: competitor report</title><style>${css}</style></head><body>${body}</body></html>`);
  console.log(`Informe guardado. Coste real: $${Number(report.costUsd || 0).toFixed(4)}`);
}

async function askTerminal(question) {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^(s|si|sí|y|yes)$/i.test((await rl.question(question)).trim()); } finally { rl.close(); }
}

export async function main(argv, { ctx, confirm = askTerminal } = {}) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      days: { type: 'string' }, store: { type: 'string' }, rivals: { type: 'string' }, out: { type: 'string' }, 'max-usd': { type: 'string' },
    },
  });
  const cmd = positionals[0];
  if (!['tick', 'status', 'preflight', 'demo', 'send-test'].includes(cmd)) { console.log(HELP); return cmd ? 1 : 0; }
  ctx ||= await createContext();
  const print = (x) => console.log(JSON.stringify(x, null, 2));

  if (cmd === 'tick') {
    const r = await runTick(ctx);
    print(r);
    return r.errors ? 1 : 0;
  }
  if (cmd === 'status') {
    print(await status(ctx, Math.min(Math.max(Number(values.days) || 30, 1), 365)));
    return 0;
  }
  if (cmd === 'preflight') {
    const rows = preflight(ctx.config);
    for (const r of rows) console.log(`${r.ok ? 'OK   ' : r.required ? 'FALTA' : 'aviso'} ${r.name}${r.ok ? '' : ` -> apaga: ${r.affects}`}`);
    return rows.some((r) => r.required && !r.ok) ? 1 : 0;
  }
  if (cmd === 'demo') {
    await demo(ctx, { store: values.store, rivals: values.rivals, out: values.out, maxUsd: values['max-usd'] }, confirm);
    return 0;
  }
  const to = ctx.config.email.ownerAlert;
  if (!to) throw new Error('falta OWNER_ALERT_EMAIL');
  const r = await sendEmail(ctx, {
    key: `test:${sha(ctx.now().toISOString()).slice(0, 16)}`, to, kind: 'transactional',
    subject: `${ctx.config.brand}: test email`, text: 'Email is working.', html: '<p>Email is working.</p>',
  });
  print({ status: r.status, ...(r.reason ? { reason: r.reason } : {}) });
  return r.status === 'sent' ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(safeError(e)); process.exitCode = 1; });
}
