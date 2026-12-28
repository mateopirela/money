import { createContext } from '../../src/core/context.mjs';
import { loadConfig } from '../../src/core/config.mjs';
import { sqliteStore } from '../../src/core/store.mjs';
import { handleRequest } from '../../src/web/app.mjs';

export const NOW = new Date('2026-12-30T15:00:00Z'); // miércoles; semana del 2026-12-28
export const ENV = {
  BASE_URL: 'https://app.test', APP_SECRET: 'secreto-de-prueba', CRON_SECRET: 'cron-secreto', PARTNER_CODES: 'PARTNER3', POSTAL_ADDRESS: '1 Main St, Austin, TX',
};
export const STRIPE_ENV = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_PRICE_STANDARD: 'price_std', STRIPE_PRICE_BUNDLE: 'price_bun' };

export const snapshot = (domain, over = {}) => ({
  domain, week: '2026-12-28', takenAt: NOW.toISOString(), costUsd: 0.003,
  sources: {
    products: { status: 'ok', complete: true, items: [
      { handle: 'a', title: 'A', url: 'https://x.com/a', price: 10, priceMax: 10, available: true, type: '', tags: [] },
      { handle: 'b', title: 'B', url: 'https://x.com/b', price: 24.5, priceMax: 30, available: false, type: '', tags: [] },
      { handle: 'c', title: 'C', url: 'https://x.com/c', price: 80, priceMax: 80, available: true, type: '', tags: [] }] },
    metaAds: { status: 'ok', complete: false, pageName: 'X', items: Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, url: `https://www.facebook.com/ads/library/?id=${i}`, startDate: i ? '2026-12-01T00:00:00Z' : '2026-08-01T00:00:00Z', title: 't', body: i ? 'nuevo' : 'The scoop your dog <b>asks</b> for.', active: true })) },
    ...over,
  },
});

/** Contexto con dobles. ctx.calls guarda lo que se pidió a los módulos hermanos. */
export async function makeCtx({ env = {}, deps = {}, fetch } = {}) {
  const calls = { email: [], collect: [], tick: 0, suppressed: [], inbound: [], bg: [], log: [] };
  let now = NOW;
  const store = await sqliteStore(':memory:');
  const ctx = await createContext({
    config: loadConfig({ ...ENV, ...env }), store, now: () => now,
    fetch: fetch || (async () => { throw new Error('sin red en las pruebas'); }), log: (event, data) => calls.log.push({ event, ...data }),
  });
  ctx.setNow = (d) => { now = new Date(d); };
  ctx.calls = calls;
  ctx.waitUntil = (p) => calls.bg.push(p);
  ctx.deps = {
    sleep: async () => {},
    sendEmail: async (_, m) => { calls.email.push(m); return { status: 'sent' }; },
    collectSnapshot: async (c, domain, o) => { calls.collect.push({ domain, ...o }); const s = snapshot(domain); await c.store.put('snapshots', `${domain}:${s.week}`, s); return s; },
    renderReportPage: (r) => `<section><style>.x{color:red}</style><h1>${r.headline}</h1></section>`,
    runTick: async () => { calls.tick += 1; return { status: 'done' }; },
    suppress: async (c, email, reason) => { calls.suppressed.push({ email, reason }); },
    handleInbound: async (_, m) => { calls.inbound.push(m); return { action: 'manage_link' }; },
    handleGrowthRequest: async () => null,
    nichePages: async () => ({ niches: [], paths: ['/reports', '/reports/pet', '/reports/pet/2026-12-28'] }),
    ...deps,
  };
  return ctx;
}

export const get = (ctx, path, headers = {}) => handleRequest(ctx, new Request(new URL(path, 'https://app.test'), { headers: { 'x-client-ip': '1.2.3.4', ...headers } }));
export const post = (ctx, path, data, headers = {}) => handleRequest(ctx, new Request(new URL(path, 'https://app.test'), {
  method: 'POST', body: typeof data === 'string' ? data : new URLSearchParams(data).toString(),
  headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'x-client-ip': '1.2.3.4', ...headers },
}));
export const tokenIn = (href) => new URL(href, 'https://app.test').searchParams.get('t');
export const SIGNUP = [['email', 'Ana@Shop.com'], ['store', 'https://www.shop.com/x'], ['rival', 'rival-one.com'], ['rival', 'www.rival-two.com'], ['rival', '']];
export const linkIn = (mail) => /https:\/\/app\.test\/\S+/.exec(mail.text)[0];

/** Alta + confirmación completas. */
export async function signedUp(ctx) {
  await post(ctx, '/signup', SIGNUP);
  const t = tokenIn(linkIn(ctx.calls.email.at(-1)));
  const res = await post(ctx, '/confirm', { t });
  const [customer] = await ctx.store.list('customers');
  return { customer, manage: new URL(res.headers.get('location')) };
}
