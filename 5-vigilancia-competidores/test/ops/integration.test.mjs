// El ciclo con los módulos hermanos de verdad (informe, dibujo, enlaces, captación). Solo treg es falso.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { status } from '../../src/cli.mjs';
import { runTick } from '../../src/ops/tick.mjs';
import { world } from './helpers.mjs';

const catalog = readFileSync(new URL('../fixtures/shopify-nativepet.json', import.meta.url), 'utf8');

function real(w) {
  for (const k of ['buildReport', 'renderReportEmail', 'renderReportPage', 'tregBalanceUsd', 'runNicheWeek', 'runOutreachDay', 'growthMetrics']) delete w.ctx.deps[k];
  const before = w.ctx.fetch;
  w.treg = null;
  w.ctx.sleep = async () => {};
  w.ctx.fetch = async (url, init) => {
    const u = String(url);
    if (!u.startsWith('https://treg.to/')) return before(url, init);
    if (u.endsWith('/orgs')) return Response.json([{ org_id: 'o', active: true }]);
    if (u.endsWith('/balance')) return Response.json({ balance_usd: 20 });
    return w.treg(u);
  };
  return w;
}

test('informe real: sale con catálogo leído, enlaces y dirección', async () => {
  const w = real(await world({ start: '2026-11-25T10:00:00Z' }));
  w.treg = (u) => (u.includes('shopify.store.products') ? new Response(catalog, { headers: { 'x-treg-cost-micro': '1000' } }) : new Response('{}', { status: 424, headers: { 'x-treg-cost-micro': '0' } }));
  const id = await w.signup();
  const r = await runTick(w.ctx);
  assert.equal(r.steps.reports.sent, 1, JSON.stringify(r.steps.reports));
  const [m] = w.to('ann@shop.com');
  assert.match(m.html, /\/manage\?t=/);
  assert.match(m.html, /\/checkout\?t=/);
  assert.equal(m.html.split('1 Main St').length, 2, 'la dirección aparece una vez');
  assert.equal((await w.customer(id)).reportsSent, 1);
  const s = await status(w.ctx, 7);
  assert.ok(s.costsUsd.tregCustomers > 0);
  assert.equal(s.funnel.totals.confirmed, 1);
});

test('informe real con treg caído: espera un día y luego declara el hueco', async () => {
  const w = real(await world({ start: '2026-11-25T10:00:00Z' }));
  w.treg = () => new Response('{}', { status: 502 });
  await w.signup();
  assert.equal((await runTick(w.ctx)).steps.reports.deferred, 1);
  w.set('2026-11-26T10:00:00Z');
  await runTick(w.ctx);
  const [m] = w.to('ann@shop.com');
  assert.match(m.text, /couldn't (read|check)/i);
  assert.doesNotMatch(`${m.subject} ${m.text}`, /no (big )?changes|quiet week/i);
});
