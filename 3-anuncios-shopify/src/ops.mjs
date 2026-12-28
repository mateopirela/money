import { statfsSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config, ROOT } from './core/config.mjs';
import { db, now, kvGet, kvSet, logEvent } from './core/db.mjs';
import { tregSpentToday } from './core/treg.mjs';
import { switches, siteName, isProd, proxyHops, sampleDailyCap } from './shop/settings.mjs';
import { runOne, sweep, housekeeping, alertOnce } from './shop/worker.mjs';
import { reconcileStripe } from './shop/webhook.mjs';
import { requeueMail } from './shop/mailer.mjs';

const LOW_BALANCE = () => Number(process.env.TREG_LOW_BALANCE_USD) || 0.25;
const HOUR = 3600_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const all = (sql, ...a) => db().prepare(sql).all(...a);
const one = (sql, ...a) => db().prepare(sql).get(...a);
const usd = (n) => Math.round(n * 1e6) / 1e6;

/** Saldo de treg. La consulta es gratis; se guarda una hora. */
export async function tregBalance({ fresh = false } = {}) {
  const last = kvGet('treg_balance');
  if (!fresh && last && Date.now() - Date.parse(last.at) < HOUR) return last;
  try {
    const { token } = config().treg;
    const res = await fetch('https://treg.to/home', { headers: token ? { 'x-treg-token': token } : {}, signal: AbortSignal.timeout(15_000) });
    const micro = res.ok ? (await res.json()).balance_micro : null;
    if (!Number.isFinite(micro)) throw new Error(`http_${res.status}`);
    const b = { usd: micro / 1e6, at: now() };
    kvSet('treg_balance', b); return b;
  } catch (e) { return { usd: last?.usd ?? null, at: last?.at ?? null, error: String(e.message).slice(0, 100) }; }
}

/** Lo que va mal ahora mismo, calculado del estado real y no de avisos viejos. */
export function problems(balance = kvGet('treg_balance')) {
  const out = []; const add = (level, code, detail) => out.push({ level, code, detail });
  if (balance?.error) add('warn', 'treg_unreachable', balance.error);
  if (balance?.usd != null && balance.usd < LOW_BALANCE()) add(balance.usd < 0.02 ? 'critical' : 'warn', 'treg_low_balance', `$${balance.usd.toFixed(4)} left, warns below $${LOW_BALANCE()}`);
  const c = config();
  if (!c.chromiumPath || !existsSync(c.chromiumPath)) add('critical', 'no_chromium', 'set CHROMIUM_PATH: ads cannot be drawn');
  const studio = kvGet('studio');
  if (isProd() && studio?.ok === false) add('critical', 'cannot_draw', `${studio.error}. Sales and samples are off; paid orders wait up to 3 days`);
  if (!c.business.name || !c.business.postalAddress) add('warn', 'no_business_identity', 'BUSINESS_NAME and POSTAL_ADDRESS are empty: the legal pages do not say who sells');
  if (switches().payments.on && !switches().mail.on) add('warn', 'paid_without_mail', 'orders can be paid but no email goes out; buyers only have the order link');
  if (isProd() && !proxyHops() && one("SELECT 1 FROM kv WHERE key=?", `alert:${now().slice(0, 10)}:proxy_hops_unset`)) add('warn', 'proxy_hops_unset', 'requests arrive through a proxy but TRUST_PROXY_HOPS is 0: every visitor shares one rate limit');
  for (const r of all("SELECT key, value FROM kv WHERE key GLOB 'refund:*'").map((x) => ({ id: x.key.split(':')[1], ...JSON.parse(x.value) })).filter((x) => x.status === 'failed')) add('critical', 'refund_rejected', `${r.id}: $${(r.cents / 100).toFixed(2)} still owed, rejected ${r.tries}x (${r.reason || 'no reason given'})${r.retryAt ? ', one more try is scheduled' : ', pay it another way'}`);
  for (const e of all("SELECT json_extract(data,'$.refund') r FROM events WHERE kind='alert' AND ref='refund_failed' AND json_extract(data,'$.orderId') IS NULL AND created_at>?", ago(7 * 24 * HOUR))) add('critical', 'refund_failed', `${e.r}: made by hand in Stripe`);
  const badKey = one("SELECT COUNT(*) n, MAX(error) e FROM messages WHERE channel='transactional' AND status='blocked_no_provider' AND error GLOB '40[13]*' AND created_at>?", ago(7 * 24 * HOUR));
  if (badKey.n) add('critical', 'mail_key_rejected', `${badKey.n} emails wait for a valid RESEND_API_KEY and MAIL_FROM: ${badKey.e}`);
  const free = statfsSync(c.dataDir); const mb = Math.round((free.bavail * free.bsize) / 1e6);
  if (mb < 1000) add(mb < 200 ? 'critical' : 'warn', 'low_disk', `${mb} MB free`);
  const dead = all("SELECT kind, COUNT(*) n, MAX(last_error) e FROM jobs WHERE status='dead' AND created_at>? GROUP BY kind", ago(7 * 24 * HOUR));
  for (const d of dead) add(d.kind === 'order.refund' ? 'critical' : 'warn', 'dead_jobs', `${d.n} ${d.kind}: ${d.e}`);
  const stuck = all("SELECT id, status FROM orders WHERE amount_usd>0 AND status IN ('paid','queued','running') AND updated_at<?", ago(2 * HOUR));
  if (stuck.length) add('critical', 'stuck_paid_orders', stuck.map((o) => o.id).join(', '));
  for (const e of all("SELECT data->>'$.orderId' ref, ref kind FROM events WHERE kind='alert' AND ref IN ('dispute','stripe_price_mismatch','unmatched_invoice','unmatched_payment') AND created_at>?", ago(7 * 24 * HOUR))) add('critical', e.kind, e.ref || '');
  return out;
}

/** Lo de una vez al día, más vigilancia en cada pasada. El servidor la llama cada hora. */
export async function dailyTick({ force = false } = {}) {
  const out = {}; const day = now().slice(0, 10);
  const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = { error: String(e.code || e.message) }; logEvent('alert', 'tick_step_failed', { name, err: out[name].error }); } };
  await step('studio', async () => (await import('./creative/render.mjs')).checkStudio());
  out.swept = sweep();
  await step('stripe', reconcileStripe);
  await step('mail', requeueMail);
  const tries = kvGet(`daily:${day}`) || { n: 0, done: false };
  if (force || (!tries.done && tries.n < 3)) {
    kvSet(`daily:${day}`, { n: tries.n + 1, done: false });
    await step('housekeeping', housekeeping);
    await step('growth', async () => (await import('./growth/index.mjs')).growthTick());
    kvSet(`daily:${day}`, { n: tries.n + 1, done: !out.growth?.error && !out.housekeeping?.error });
  }
  const balance = await tregBalance({ fresh: true });
  out.treg = balance; out.problems = problems(balance);
  for (const p of out.problems) alertOnce(p.code, { level: p.level, detail: p.detail });
  return out;
}

export async function tick() {
  const daily = await dailyTick(); let jobs = 0; const end = Date.now() + 20 * 60_000;
  while (Date.now() < end && await runOne()) jobs++;
  return { jobs, ...daily };
}

export async function status() {
  const views = (p) => one("SELECT COALESCE(SUM(CAST(value AS INTEGER)),0) n FROM kv WHERE key GLOB ? AND substr(key,4,10)>=?", `pv:*:${p}`, ago(30 * 24 * HOUR).slice(0, 10)).n;
  const since = ago(30 * 24 * HOUR);
  const count = (where, ...a) => one(`SELECT COUNT(*) n FROM orders WHERE revision_of IS NULL AND (external_ref IS NULL OR external_ref NOT GLOB 'prospect:*') AND ${where}`, ...a).n;
  const paid = all("SELECT o.id, o.amount_usd a, o.plan, o.result_json r FROM orders o WHERE o.amount_usd>0");
  const refunds = all("SELECT value FROM kv WHERE key GLOB 'refund:*'").map((r) => JSON.parse(r.value)).filter((r) => r.status === 'done').reduce((s, r) => s + r.cents, 0) / 100;
  const produced = all("SELECT plan, json_extract(result_json,'$.costUsd') c FROM orders WHERE result_json IS NOT NULL AND revision_of IS NULL");
  const avg = (xs) => (xs.length ? usd(xs.reduce((s, x) => s + x, 0) / xs.length) : null);
  let growth = null;
  try { growth = (await import('./growth/index.mjs')).growthStatus?.(); } catch (e) { growth = { error: String(e.code || e.message).slice(0, 100) }; }
  const balance = await tregBalance();
  const subs = all("SELECT value FROM kv WHERE key GLOB 'sub:*'").map((r) => JSON.parse(r.value));
  return {
    at: now(), site: siteName(), url: config().publicUrl, production: isProd(),
    switches: { ...switches(), writer: config().anthropic.apiKey ? { on: true, reason: null } : { on: false, reason: 'ANTHROPIC_API_KEY is not set: the extractive writer is used' } },
    alerts: problems(balance),
    funnel30d: {
      viewsHome: views('/'), viewsFree: views('/free'), viewsOrder: views('/order'),
      samplesRequested: count("plan='sample' AND created_at>?", since), samplesConfirmed: count("plan='sample' AND status<>'pending_confirm' AND created_at>?", since),
      samplesDelivered: count("plan='sample' AND status='delivered' AND created_at>?", since), checkoutsStarted: count("plan<>'sample' AND created_at>? AND external_ref IS NULL", since), paidOrders: count('amount_usd>0 AND created_at>?', since),
    },
    orders: Object.fromEntries(all('SELECT status, COUNT(*) n FROM orders GROUP BY status').map((r) => [r.status, r.n])),
    revenue: { grossUsd: usd(paid.reduce((s, o) => s + o.a, 0)), refundedByUsUsd: refunds, activeSubscriptions: subs.filter((s) => s.status !== 'canceled').length, endingSubscriptions: subs.filter((s) => s.status !== 'canceled' && s.cancelAtPeriodEnd).length },
    treg: { balanceUsd: balance.usd, checkedAt: balance.at, spentTodayUsd: usd(tregSpentToday()), dailyCapUsd: config().treg.dailyCapUsd, avgCostPerOrderUsd: Object.fromEntries(['sample', 'pack10', 'monthly20'].map((p) => [p, avg(produced.filter((x) => x.plan === p && x.c != null).map((x) => x.c))])) },
    limits: { samplesPerDay: sampleDailyCap(), samplesReservedToday: kvGet(`sample_slots:${now().slice(0, 10)}`) || 0 },
    jobs: Object.fromEntries(all('SELECT status, COUNT(*) n FROM jobs GROUP BY status').map((r) => [r.status, r.n])),
    mail: Object.fromEntries(all("SELECT status, COUNT(*) n FROM messages WHERE channel='transactional' GROUP BY status").map((r) => [r.status, r.n])),
    growth,
  };
}

/** Recorrido completo con la tienda ficticia: sin red, sin cobros, sin correos. */
export async function demo() {
  Object.assign(process.env, { DATA_DIR: join(config().dataDir, 'demo'), MAIL_DRY_RUN: 'true' });
  for (const k of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'ANTHROPIC_API_KEY', 'OUTREACH_ENABLED']) process.env[k] = '';
  const [{ setDeps }, orders, { orderUrl }] = await Promise.all([import('./shop/handlers.mjs'), import('./shop/orders.mjs'), import('./shop/security.mjs')]);
  setDeps({ researchStore: async () => JSON.parse(readFileSync(resolve(ROOT, 'tests/fixtures/brief.northpaw.json'), 'utf8')), onReferralPaid: async () => {} });
  for (const { id } of orders.domainSamples('northpaw.example')) db().prepare("UPDATE orders SET status='failed', external_ref=?, updated_at=? WHERE id=?").run(`prospect:demo-old-${id}`, now(), id); // deja repetir la demo
  const r = orders.requestSample({ email: 'owner@northpaw.example', storeUrl: 'northpaw.example', productUrl: null, source: 'demo' });
  const confirmed = orders.confirmSample(r.orderId);
  while (await runOne()) { /* hasta vaciar la cola */ }
  const o = orders.getOrder(r.orderId);
  return {
    note: 'Fictional store. No network, payment or email was used.', confirmed, status: o.status, error: o.error,
    ads: (o.result?.ads || []).map((a) => ({ id: a.id, concept: a.concept, headline: a.headline, claims: a.claims.length, files: a.files.map((f) => join(config().dataDir, f.path)) })),
    page: orderUrl(o.id), outbox: join(config().dataDir, 'outbox'),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cmd = { tick, status, demo }[process.argv[2]];
  if (!cmd) { console.error('usage: node src/ops.mjs tick|status|demo'); process.exit(2); }
  const out = await cmd();
  console.log(JSON.stringify(out, null, 2));
  process.exit(process.argv[2] === 'demo' && out.status !== 'delivered' ? 1 : 0);
}
