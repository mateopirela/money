import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'shop-'));
Object.assign(process.env, {
  APP_SECRET: 'x'.repeat(40), PUBLIC_URL: 'http://localhost:9', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', RESEND_API_KEY: 're_x',
  MAIL_FROM: 'Ads <ads@example.com>', MAIL_DRY_RUN: '', SAMPLE_DAILY_CAP: '3', NODE_ENV: 'test', TRUST_PROXY_HOPS: '1', STRIPE_PRICE_PACK10: '', STRIPE_PRICE_MONTHLY20: '',
});
const { db } = await import('../../src/core/db.mjs');
const { setDeps } = await import('../../src/shop/handlers.mjs');
const { createServer, probe } = await import('../../src/shop/server.mjs');
const { runOne } = await import('../../src/shop/worker.mjs');
export const O = await import('../../src/shop/orders.mjs');
export { db, runOne };

export const fixture = () => JSON.parse(readFileSync(new URL('../fixtures/brief.northpaw.json', import.meta.url), 'utf8'));
/** Lo que hace cada módulo ajeno en la prueba; cada test lo cambia a su gusto. */
export const world = {};
export function reset() {
  for (const t of ['jobs', 'messages', 'orders', 'customers', 'events', 'kv', 'suppressions', 'prospects']) db().exec(`PRAGMA foreign_keys=OFF; DELETE FROM ${t}; PRAGMA foreign_keys=ON;`);
  Object.assign(world, { ads: Infinity, researchCalls: [], creativeCalls: [], research: null, mails: [], stripe: [], stripeFail: null, refunds: [], mailStatus: 200, referrals: 0 });
  process.env.SAMPLE_DAILY_CAP = '3';
}
setDeps({
  researchStore: async (a) => { world.researchCalls.push(a); if (world.research) return world.research(a); return fixture(); },
  createAds: async ({ count, outDir, avoid, brief }) => {
    world.creativeCalls.push({ count, avoid, brief }); mkdirSync(outDir, { recursive: true });
    const n = Math.min(count, world.ads); const round = world.creativeCalls.length;
    return { rejected: [], writer: 'extractive', costUsd: 0, ads: Array.from({ length: n }, (_, i) => {
      const id = `ad${String(i + 1).padStart(2, '0')}`; const path = join(outDir, `${id}-4x5.png`); writeFileSync(path, `png-${round}-${id}`);
      return { id, concept: 'testimonial', headline: `Headline ${round}.${i + 1} <b>`, body: '', cta: 'Shop', primaryText: '=cmd', metaHeadline: 'mh', why: 'why',
        claims: [{ text: 'like a treat', support: [{ kind: 'review', id: `r${i + 1}`, quote: 'She takes these like a treat' }] }],
        files: [{ format: '4x5', path, width: 1080, height: 1350 }], checks: { claims: 'pass', policy: 'pass', visual: 'pass' } };
    }) };
  },
  onReferralPaid: async () => { world.referrals++; }, onReferralRefunded: async () => {},
});
probe.fetch = async () => ({ status: 200, ok: true, text: () => 'shopify' });

const realFetch = globalThis.fetch;
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.hostname === '127.0.0.1') return realFetch(url, init);
  if (u.hostname === 'api.resend.com') {
    if (world.mailStatus !== 200) return reply({ name: 'x' }, world.mailStatus);
    const m = JSON.parse(init.body); if (!world.mails.some((x) => x.key === init.headers['idempotency-key'])) world.mails.push({ key: init.headers['idempotency-key'], ...m });
    return reply({ id: 'em_1' });
  }
  if (u.hostname === 'api.stripe.com') {
    const p = Object.fromEntries(new URLSearchParams(init.body || u.search)); const call = { method: init.method, path: u.pathname, p, key: init.headers['idempotency-key'] };
    world.stripe.push(call);
    if (world.stripeFail?.(call)) return reply({ error: { code: 'api_error', message: 'down' } }, 500);
    if (u.pathname === '/v1/checkout/sessions') return reply({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1', currency: 'usd', amount_total: p.mode === 'payment' ? 14900 : 39900 });
    if (u.pathname === '/v1/refunds' && init.method === 'GET') return reply({ data: world.refunds.filter((r) => r.payment_intent === p.payment_intent) });
    if (u.pathname === '/v1/refunds') {
      const r = { id: `re_${world.refunds.length + 1}`, amount: Number(p.amount), payment_intent: p.payment_intent, status: 'succeeded', metadata: { order_id: p['metadata[order_id]'], purpose: p['metadata[purpose]'] } };
      world.refunds.push(r);
      if (world.crashAfterRefund) { world.crashAfterRefund = false; throw new TypeError('socket closed'); }
      return reply(r);
    }
    if (u.pathname === '/v1/invoice_payments') return reply({ data: [{ invoice: p.invoice || 'in_1', payment: { type: 'payment_intent', payment_intent: `pi_${p.invoice}` } }] });
    if (u.pathname === '/v1/billing_portal/sessions') return reply({ url: 'https://billing.stripe.com/p/session/x' });
    return reply({ data: [] });
  }
  throw new Error(`unexpected network: ${u.hostname}`);
};

/** Ejecuta la cola hasta vaciarla; `now` adelanta los reintentos programados. */
export async function drain({ skipWaits = false, max = 200 } = {}) {
  for (let i = 0; i < max; i++) {
    if (skipWaits) db().prepare("UPDATE jobs SET run_after='2000' WHERE status='queued'").run();
    if (!await runOne()) return;
  }
  throw new Error('queue never drains');
}

const server = createServer(); await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); server.unref();
export const base = `http://127.0.0.1:${server.address().port}`;
let ip = 0;
export const get = (p, h = {}) => realFetch(base + p, { redirect: 'manual', headers: h });
export const post = (p, form, h = {}) => realFetch(base + p, { method: 'POST', redirect: 'manual', headers: { origin: base, 'x-forwarded-for': `10.0.${ip >> 8}.${ip++ & 255}`, ...h }, body: form instanceof FormData ? form : new URLSearchParams(form) });
export const local = (u) => new URL(u).pathname + new URL(u).search;

let ev = 0;
export function stripeEvent(type, object, { id = `evt_${++ev}`, secret = 'whsec_x', at = Date.now() } = {}) {
  const body = JSON.stringify({ id, type, data: { object } }); const t = Math.floor(at / 1000);
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return realFetch(`${base}/stripe/webhook`, { method: 'POST', body, headers: { 'stripe-signature': `t=${t},v1=${'0'.repeat(64)},v1=${v1},payload=ab`, 'content-type': 'application/json' } });
}
export const order = (sql = "revision_of IS NULL ORDER BY created_at DESC, rowid DESC") => { const r = db().prepare(`SELECT id FROM orders WHERE ${sql}`).get(); return r && O.getOrder(r.id); };
export async function buy(plan = 'pack10', store = 'northpaw.example') {
  const r = await post('/order', { plan, store, email: 'owner@northpaw.example', agree: 'yes' });
  return { r, o: order() };
}
export const paidSession = (o, extra = {}) => ({ id: 'cs_1', object: 'checkout.session', payment_status: 'paid', status: 'complete', customer: 'cus_1', amount_total: o.plan === 'pack10' ? 14900 : 39900, metadata: { order_id: o.id },
  ...(o.plan === 'pack10' ? { payment_intent: 'pi_1' } : { subscription: 'sub_1', invoice: 'in_1' }), ...extra });
export const invoice = (o, id, reason) => ({ id, customer: 'cus_1', amount_paid: 39900, billing_reason: reason, parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1', metadata: { order_id: o.id } } } });
