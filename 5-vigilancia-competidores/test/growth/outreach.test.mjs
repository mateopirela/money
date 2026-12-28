import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../../src/core/config.mjs';
import { sha } from '../../src/core/util.mjs';
import { findContact, publishedRoleAddress } from '../../src/growth/contacts.mjs';
import { composeOutreach, outreachBlockers, recordOutcome, runOutreachDay, stopReason } from '../../src/growth/outreach.mjs';
import { LIVE_ENV, makeCtx } from './helpers.mjs';

const WEEK = '2026-12-28';
const SIGNAL = { id: 'chg_1', domain: 'branda.com', brand: 'Brand A', kind: 'price_drop', title: 'Chew 1 dropped 40% to $12', evidence: 'Was $20, now $12.', url: 'https://branda.com/products/p1' };
const tregOk = async (_, id, body) => {
  const output = id === 'treg.people.search' ? { people: [{ name: 'Sam Doe', title: 'Founder', company_domain: body.company_domain, title_match: 'current' }] }
    : id === 'treg.people.email.find' ? { email: `sam@${body.domain}` } : { status: 'valid' };
  return { data: { output }, costUsd: 0.001 };
};
async function ready(o = {}) {
  const ctx = await makeCtx({ ...o, deps: { tregCall: tregOk, ...o.deps } });
  await ctx.store.put('nicheReports', `dog-chews:${WEEK}`, { slug: 'dog-chews', week: WEEK, brands: [], signals: o.signals || [SIGNAL, { ...SIGNAL, id: 'chg_2' }, { ...SIGNAL, id: 'chg_3' }, { ...SIGNAL, id: 'chg_4' }] });
  return ctx;
}
const later = (ctx, days) => { ctx.at = new Date(ctx.at.getTime() + days * 86400000); };

test('apagado o a medio configurar: ni gasta ni escribe', async () => {
  for (const drop of ['OUTREACH_ENABLED', 'POSTAL_ADDRESS', 'OUTREACH_FROM', 'RESEND_API_KEY', 'EMAIL_WEBHOOK_SECRET']) {
    const ctx = await ready({ env: { ...LIVE_ENV, [drop]: '' }, deps: { tregCall: async () => assert.fail('no debía gastar') } });
    const r = await runOutreachDay(ctx);
    assert.ok(['disabled', 'not_ready'].includes(r.status), drop);
    assert.equal(ctx.mails.length, 0);
  }
  const ctx = await makeCtx({ env: { ...LIVE_ENV, OUTREACH_FROM: 'x@mail.rivalmonday.com' } });
  assert.deepEqual(outreachBlockers(ctx.config), ['separate_domain']);
});

test('con todas las variables puestas tampoco escribe mientras no haya proveedor que admita correo en frío', async () => {
  const ctx = await ready({ deps: { tregCall: async () => assert.fail('no debía gastar') } });
  ctx.config.outreach = loadConfig(LIVE_ENV).outreach;
  const r = await runOutreachDay(ctx);
  assert.deepEqual([r.status, r.blockers, ctx.mails.length], ['not_ready', ['no_provider'], 0]);
});

test('sin cambio de gravedad 3 esta semana no se escribe a nadie', async () => {
  const ctx = await ready({ signals: [] });
  assert.equal((await runOutreachDay(ctx)).sent, 0);
  const old = await ready(); later(old, 7);
  assert.equal((await runOutreachDay(old)).sent, 0);
});

test('tope diario, no se escribe a quien hizo el cambio ni dos veces a la misma marca', async () => {
  const ctx = await ready({ env: { ...LIVE_ENV, OUTREACH_DAILY_MAX: '3' } });
  assert.equal((await runOutreachDay(ctx)).sent, 3);
  assert.equal((await runOutreachDay(ctx)).sent, 0);
  later(ctx, 1); await runOutreachDay(ctx);
  later(ctx, 1); await runOutreachDay(ctx);
  const to = ctx.mails.map((m) => m.to);
  assert.equal(new Set(to).size, to.length);
  assert.equal(to.length, 6); // 5 marcas + 1 vecina
  assert.ok(!to.some((x) => x.endsWith('@branda.com')));
  assert.ok(ctx.mails.every((m) => m.kind === 'outreach'));
});

test('un mismo hecho llega como mucho a dos marcas, y el tope duro es 10', async () => {
  const ctx = await ready({ signals: [SIGNAL] });
  assert.equal((await runOutreachDay(ctx)).sent, 2);
  const cfg = await makeCtx({ env: { ...LIVE_ENV, OUTREACH_DAILY_MAX: '500' } });
  assert.equal(cfg.config.outreach.dailyMax, 10);
});

test('clientes, retiradas y contactos antiguos quedan fuera', async () => {
  const ctx = await ready();
  await ctx.store.put('customers', 'c1', { storeDomain: 'brandb.com' });
  await ctx.store.put('niches', 'dog-chews', { status: 'active', hidden: [{ domain: 'brandc.com', week: null }] });
  await ctx.store.put('outreachDone', 'brandd.com', { at: 'x' });
  await runOutreachDay(ctx);
  assert.deepEqual(ctx.mails.map((m) => m.to).sort(), ['sam@brande.com', 'sam@brandf.com', 'sam@peerone.com']);
});

test('un recordatorio a los 5 días, y nunca más', async () => {
  const ctx = await ready({ signals: [SIGNAL], env: { ...LIVE_ENV, OUTREACH_DAILY_MAX: '1' } });
  await runOutreachDay(ctx);
  assert.equal(ctx.mails.length, 1);
  await ctx.store.delete('nicheReports', `dog-chews:${WEEK}`);
  later(ctx, 4); await runOutreachDay(ctx);
  assert.equal(ctx.mails.length, 1);
  for (const d of [3, 1, 6, 7, 7]) { later(ctx, d); await runOutreachDay(ctx); }
  assert.equal(ctx.mails.length, 2);
  assert.match(ctx.mails[1].text, /last message/);
});

test('respuesta, baja o rebote cierran la ficha y borran a la persona', async () => {
  const ctx = await ready({ signals: [SIGNAL, { ...SIGNAL, id: 'chg_2' }], env: { ...LIVE_ENV, OUTREACH_DAILY_MAX: '3' } });
  await runOutreachDay(ctx);
  const [a, b, c] = ctx.mails.map((m) => m.to);
  await ctx.store.put('inbound', 'm1', { fromHash: sha(a), at: ctx.now().toISOString(), action: 'manage_link' });
  await ctx.store.put('inbound', 'm2', { from: `other@${b.split('@')[1]}`, at: ctx.now().toISOString(), action: 'stop' });
  await ctx.store.put('suppressions', sha(c), { reason: 'unsubscribe' });
  await ctx.store.delete('nicheReports', `dog-chews:${WEEK}`);
  later(ctx, 7); await runOutreachDay(ctx);
  assert.equal(ctx.mails.length, 3);
  for (const p of await ctx.store.list('prospects')) { assert.equal(p.status, 'closed'); assert.ok(!('email' in p) && !('name' in p)); }
  const s = await ctx.store.get('growthState', 'outreach');
  assert.deepEqual([s.sent, s.replied, s.negative, s.unsubscribed], [3, 1, 1, 1]);
});

test('freno: rebotes por encima del 3 %, una queja o respuestas negativas', async () => {
  assert.equal(stopReason({ sent: 100, bounced: 3, complained: 0, negative: 0 }), null);
  assert.equal(stopReason({ sent: 100, bounced: 4, complained: 0, negative: 0 }), 'bounces');
  assert.equal(stopReason({ sent: 100, bounced: 0, complained: 1, negative: 0 }), 'spam_complaint');
  assert.equal(stopReason({ sent: 100, bounced: 0, complained: 0, negative: 3 }), 'negative_replies');
  const ctx = await ready({ env: { ...LIVE_ENV, OUTREACH_DAILY_MAX: '1' } });
  await runOutreachDay(ctx);
  await ctx.store.put('suppressions', sha(ctx.mails[0].to), { reason: 'complaint' });
  later(ctx, 1);
  assert.equal((await runOutreachDay(ctx)).status, 'stopped');
  later(ctx, 1);
  assert.equal((await runOutreachDay(ctx)).status, 'stopped');
  assert.equal(ctx.mails.length, 1);
  assert.deepEqual(ctx.alerts.map((a) => [a.id, a.needsOwner]), [['outreach-stopped', true]]);
  assert.ok(!ctx.alerts[0].message.includes('@'));
});

test('a los 90 días se borra todo, también con el canal apagado, y la marca no se repite', async () => {
  const ctx = await ready({ signals: [SIGNAL] });
  await runOutreachDay(ctx);
  ctx.config.outreach.enabled = false;
  later(ctx, 91);
  assert.equal((await runOutreachDay(ctx)).purged, 2);
  assert.equal((await ctx.store.list('prospects')).length, 0);
  const done = await ctx.store.list('outreachDone');
  assert.equal(done.length, 2);
  assert.ok(!JSON.stringify(done).includes('@'));
});

test('contacto: solo valid y del mismo dominio; si no, dirección publicada y verificada', async () => {
  const answers = (o) => async (_, id, body) => ({ data: { output: id in o ? o[id] : tregOk(_, id, body).then((r) => r.data.output) }, costUsd: 0.001 });
  const page = (html) => async () => new Response(html, { headers: { 'content-type': 'text/html' } });
  const none = page('<p>hi</p>');
  const base = { 'treg.people.search': { people: [{ name: 'Sam Doe', company_domain: 'x.com', title_match: 'current' }] }, 'treg.people.email.find': { email: 'sam@x.com' }, 'treg.people.email.verify': { status: 'valid' } };
  const run = async (o, fetch = none) => { const ctx = await makeCtx({ deps: { tregCall: answers({ ...base, ...o }) } }); ctx.fetch = fetch; return findContact(ctx, 'x.com'); };
  assert.equal((await run({})).email, 'sam@x.com');
  for (const status of ['catch_all', 'risky', 'unknown', null]) assert.equal((await run({ 'treg.people.email.verify': { status } })).email, null);
  assert.equal((await run({ 'treg.people.email.find': { email: 'sam@gmail.com' } })).email, null);
  assert.equal((await run({ 'treg.people.search': { people: [{ name: 'Sam Doe', company_domain: 'other.com' }] } })).email, null);
  const role = await run({ 'treg.people.search': { people: [] } }, page('<a href="mailto:hello@x.com">'));
  assert.deepEqual([role.email, role.via, role.name], ['hello@x.com', 'website', null]);
  const ctx = await makeCtx();
  ctx.fetch = page('jane@x.com support@x.com hello@agency.com'); assert.equal(await publishedRoleAddress(ctx, 'x.com'), null);
  ctx.fetch = page('No unsolicited email. info@x.com'); assert.equal(await publishedRoleAddress(ctx, 'x.com'), null);
});

test('el mensaje lleva hecho, enlace, identidad, aviso de publicidad, dirección y baja, y escapa lo ajeno', () => {
  const p = { domain: 'brandb.com', brand: 'Brand B', niche: 'dog-chews', noun: 'dog chew', week: WEEK, name: 'Sam Doe', via: 'directory', signal: { ...SIGNAL, title: '<b>Chew</b> dropped 40%' } };
  const m = composeOutreach(p, 1, { brand: 'Rival Monday', baseUrl: 'https://r.com', postalAddress: '1 Main St', unsubscribeUrl: 'https://r.com/unsubscribe?t=1' });
  for (const s of ['Hi Sam,', SIGNAL.url, 'automated assistant at Rival Monday', 'advertisement', '1 Main St', 'https://r.com/unsubscribe?t=1', 'src=outreach', `/reports/dog-chews/${WEEK}`]) assert.ok(m.text.includes(s), s);
  assert.ok(!m.html.includes('<b>Chew'));
  assert.ok(m.subject.startsWith('Brand A:'));
});

test('recordOutcome no cuenta dos veces', async () => {
  const ctx = await makeCtx();
  await ctx.store.put('prospects', 'x.com', { domain: 'x.com', email: 'a@x.com', outcomes: [] });
  assert.equal(await recordOutcome(ctx, 'x.com', 'bounce'), true);
  assert.equal(await recordOutcome(ctx, 'x.com', 'bounce'), false);
  assert.equal((await ctx.store.get('growthState', 'outreach')).bounced, 1);
});
