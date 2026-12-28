import { loadConfig } from '../../src/core/config.mjs';
import { sqliteStore } from '../../src/core/store.mjs';

export const NICHE = {
  slug: 'dog-chews', name: 'Dog chews', noun: 'dog chew', start: 'active', country: 'US', include: '', exclude: 'mug',
  brands: ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => ({ domain: `brand${x}.com`, name: `Brand ${x.toUpperCase()}` })), peers: [{ domain: 'peerone.com', name: 'Peer One' }],
};
export const QUEUED = { ...NICHE, slug: 'cat-treats', name: 'Cat treats', noun: 'cat treat', start: 'queued', brands: NICHE.brands.map((b) => ({ domain: `cat${b.domain}`, name: `Cat ${b.name}` })), peers: [] };

export const LIVE_ENV = {
  APP_SECRET: 'x'.repeat(40), BASE_URL: 'https://rival.example.com', POSTAL_ADDRESS: '1 Main St, Austin, TX 78701', OUTREACH_ENABLED: 'true',
  OUTREACH_FROM: 'Rival Monday <hello@rivalmail.com>', EMAIL_FROM: 'reports@rivalmonday.com', EMAIL_REPLY_TO: 'help@rivalmonday.com',
  EMAIL_WEBHOOK_SECRET: 'whsec_x', RESEND_API_KEY: 're_test', PARTNER_CODES: 'ADS-7K2', SQLITE_PATH: ':memory:',
};
export async function makeCtx({ env = LIVE_ENV, at = '2026-12-28T12:30:00Z', deps = {} } = {}) {
  const ctx = {
    config: loadConfig(env), store: await sqliteStore(':memory:'), at: new Date(at), now() { return new Date(this.at); },
    fetch: async (u) => { throw new Error(`red no permitida: ${u}`); }, logs: [], mails: [], alerts: [],
  };
  ctx.config.outreach.transport = 'prueba'; // el envío real aún no existe; aquí se prueba el resto del canal
  ctx.log = (event, data = {}) => ctx.logs.push({ event, ...data });
  ctx.now = ctx.now.bind(ctx);
  ctx.deps = {
    niches: [NICHE, QUEUED], diffSnapshots: () => [],
    raiseAlert: async (_, a) => { ctx.alerts.push(a); },
    sendEmail: async (_, m) => { ctx.mails.push(m); return { status: 'sent' }; },
    isSuppressed: async () => false, unsubscribeUrl: async (_, e) => `https://rival.example.com/unsubscribe?t=${e.length}`, ...deps,
  };
  return ctx;
}
export const item = (n, price, extra = {}) => ({ handle: `p${n}`, title: `Chew ${n}`, url: `https://x.com/products/p${n}`, price, priceMax: price, available: true, type: 'Dog', tags: [], variants: 1, ...extra });
export const products = (n = 20, price = 20) => Array.from({ length: n }, (_, i) => item(i, price + i));
export const snap = (domain, week, items, { complete = true, ads = null, costUsd = 0.002 } = {}) => ({
  domain, week, takenAt: `${week}T12:00:00Z`, costUsd,
  sources: { products: items ? { status: 'ok', complete, items } : { status: 'error', complete: false, items: [] }, metaAds: ads || { status: 'empty', complete: true, items: [] } },
});
/** Motor falso: guarda la foto como el de verdad. `make(domain, week)` devuelve los productos o null. */
export const collector = (make, opts = {}) => async (ctx, domain) => {
  const { weekKey } = await import('../../src/core/util.mjs');
  const week = weekKey(ctx.now());
  ctx.calls = (ctx.calls || 0) + 1;
  const s = snap(domain, week, make(domain, week), typeof opts === 'function' ? opts(domain, week) : opts);
  await ctx.store.put('snapshots', `${domain}:${week}`, s);
  return s;
};
