// Contexto de prueba: almacén en memoria, reloj fijo y un treg simulado con respuestas reales guardadas.
import { readFileSync } from 'node:fs';
import { sqliteStore } from '../../src/core/store.mjs';
import { loadConfig } from '../../src/core/config.mjs';

export const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
export const fx = {
  shopify: { 'nativepet.com': () => read('../fixtures/shopify-nativepet.json'), 'zestypaws.com': () => read('../fixtures/shopify-zestypaws.json') },
  meta: { 'nativepet.com': () => read('../fixtures/meta-nativepet.json'), 'zestypaws.com': () => read('./fixtures/meta-zestypaws.json') },
  google: { 'nativepet.com': () => read('../fixtures/google-nativepet.json') },
  trustpilot: { 'nativepet.com': () => read('../fixtures/trustpilot-nativepet.json') },
};
export const json = (body, { status = 200, ...h } = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  status, headers: { 'x-treg-cost-micro': '1000', 'x-treg-call-id': `c${Math.random().toString(36).slice(2)}`, ...h },
});
const free = { 'x-treg-cost-micro': '0' };
/** Responde como treg según el endpoint; `over` sustituye fuentes: over.shopify(body) -> Response | datos. */
export function fakeTreg(over = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const id = String(url).split('/call/')[1]; const body = JSON.parse(init.body || '{}');
    calls.push({ id, body, headers: init.headers });
    const [kind, key] = id.startsWith('crawl4ai.shopify') ? ['shopify', body.store] : id.startsWith('crawl4ai.trustpilot') ? ['trustpilot', body.domain.replace('www.', '')]
      : id.startsWith('treg.meta') ? ['meta', body.company_domain || body.company_name] : ['google', body.company_domain];
    const custom = over[kind]?.(body, init);
    if (custom instanceof Response) return custom;
    if (custom) return json(custom);
    if (fx[kind][key]) return json(fx[kind][key]());
    if (kind === 'shopify') return json({ rows: [], data: { meta: { blocked: [], warnings: ['module: answered 404 origin-error:404'] } } }, free);
    if (kind === 'trustpilot') return json({ rows: [], data: { meta: { warnings: [`Trustpilot has no page for ${key} (404)`] } } }, free);
    return json({ output: { ads: [], count: 0 }, _treg: { outcome: 'miss' } }, free);
  };
  return { fetch, calls };
}
export async function testCtx({ fetch, at = '2026-12-28T18:00:00Z', env = {} } = {}) {
  const logs = [];
  const clock = { at: new Date(at) };
  return { config: loadConfig({ APP_SECRET: 'x', TREG_TOKEN: '', ...env }), store: await sqliteStore(':memory:'), fetch, now: () => clock.at, clock, logs,
    log: (event, data) => logs.push({ event, ...data }), sleep: async () => {}, writeWithClaude: async () => null };
}
