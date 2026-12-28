import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/core/store.mjs';
import { niche } from '../src/core/util.mjs';
import { buildIssues, discover, latestIssue, volume } from '../src/pipeline/index.mjs';
import { fetchBoard } from '../src/pipeline/ats.mjs';
import { openTreg } from '../src/pipeline/treg.mjs';
import { candidates, query } from '../src/pipeline/discover.mjs';
import { edit } from '../src/pipeline/editor.mjs';
import { analyse, polish } from '../src/pipeline/analyst.mjs';
import { matchTitle, signs, usLocation, vendorReason } from '../src/pipeline/match.mjs';

const NOW = '2026-11-18T12:00:00Z', WEEK = '2026-W47';
const json = (b, status = 200, headers = {}) => new Response(JSON.stringify(b), { status, headers });
const gh = (id, title, o = {}) => ({ id, title, first_published: o.at ?? '2026-11-16T12:00:00Z', location: { name: o.loc ?? 'Austin, TX' }, company_name: o.co, absolute_url: 'https://acme.com/careers' });

// boards: { slug: [vacantes] | status }; texts: { id: html }
function world({ boards = {}, texts = {}, now = NOW, env = {}, extra = null, seed = null } = {}) {
  const calls = [], logs = [];
  const ctx = {
    env, now: () => new Date(now), log: (...a) => logs.push(a.join(' ')), store: new MemoryStore(), sleep: async () => {},
    seedBoards: seed ?? Object.keys(boards).map((slug) => ({ ats: 'greenhouse', slug, company: slug, site: null })),
    fetch: async (u, init) => {
      const url = new URL(u); calls.push({ url: String(u), init });
      const x = extra?.(url, init); if (x) return x;
      const [, slug, id] = url.pathname.match(/^\/v1\/boards\/([^/]+)\/jobs(?:\/(\w+))?$/) ?? [];
      const b = boards[slug];
      if (typeof b === 'number') return json({}, b);
      if (!b) return json({}, 404);
      return id ? json({ content: texts[id] ?? '&lt;p&gt;Zendesk.&lt;/p&gt;' }) : json({ jobs: b.map((j) => ({ ...j, company_name: j.company_name ?? slug })) });
    },
  };
  return { ctx, calls, logs, boards };
}
const items = async (ctx, n = 'support') => (await latestIssue(ctx, n)).items;

test('publica una fila por empresa, sin texto de la vacante ni campos de más', async () => {
  const { ctx, calls } = world({
    boards: { acme: [gh(1, 'Customer Support Specialist'), gh(2, 'Senior Customer Support Specialist'), gh(3, 'Accountant')], quiet: [gh(9, 'Accountant')] },
    texts: { 1: '&lt;p&gt;SECRETPHRASE uses Zendesk. Write to jane@acme.com&lt;/p&gt;' },
  });
  const r = await buildIssues(ctx);
  assert.deepEqual(r.find((x) => x.niche === 'support'), { niche: 'support', week: WEEK, published: 1 });
  const [s] = await items(ctx);
  assert.equal(s.relatedOpenRoles, 1); assert.equal(s.openRoles, 3);
  assert.equal(s.url.startsWith('https://job-boards.greenhouse.io/acme/jobs/'), true);
  assert.deepEqual(Object.keys(s).sort(), ['angle', 'ats', 'company', 'location', 'lookFor', 'openRoles', 'publishedAt', 'reasons', 'relatedOpenRoles', 'remote', 'role', 'score', 'site', 'slug', 'tools', 'url', 'why']);
  assert.doesNotMatch(JSON.stringify([...ctx.store.m].map(([, v]) => [...v])), /SECRETPHRASE|jane@/);
  assert.equal(calls.some((c) => c.url.includes('/quiet/jobs/')), false, 'no se pide texto a tableros sin señales');
  assert.equal(calls.some((c) => /content=true/.test(c.url)), false);
});

test('una vacante publicada no reaparece, y una semana perdida se recupera', async () => {
  const w = world({ boards: { acme: [gh(1, 'Customer Support Specialist')], beta: [gh(5, 'Help Desk Analyst')] } });
  await buildIssues(w.ctx);
  assert.equal((await items(w.ctx)).length, 2);
  // Se salta una semana entera: la ventana llega hasta el último número.
  w.ctx.now = () => new Date('2026-12-02T12:00:00Z');
  w.boards.acme.push(gh(2, 'Customer Support Specialist', { at: '2026-12-01T00:00:00Z' })); // mismo puesto con otro enlace
  w.boards.beta.push(gh(6, 'Call Center Agent', { at: '2026-11-20T00:00:00Z' }));
  await buildIssues(w.ctx);
  const it = await items(w.ctx);
  assert.deepEqual(it.map((s) => s.role), ['Call Center Agent']);
  assert.deepEqual(await volume(w.ctx, 'support'), { weeks: 3, avg: 1 }); // 2, ninguna, 1
});

test('repetir la semana no cambia lo publicado salvo force', async () => {
  const w = world({ boards: { acme: [gh(1, 'Customer Support Specialist')] } });
  await buildIssues(w.ctx);
  w.boards.beta = [gh(2, 'Help Desk Analyst')]; w.ctx.seedBoards.push({ ats: 'greenhouse', slug: 'beta', company: 'beta', site: null });
  const n = w.calls.length;
  await buildIssues(w.ctx);
  assert.equal(w.calls.length, n); assert.equal((await items(w.ctx)).length, 1);
  await buildIssues(w.ctx, { force: true });
  assert.equal((await items(w.ctx)).length, 2);
});

test('empresas suprimidas y fuentes no permitidas quedan fuera', async () => {
  const w = world({ boards: { acme: [gh(1, 'Customer Support Specialist')], beta: [gh(2, 'Help Desk Analyst')], ok: [gh(3, 'Call Center Agent')] } });
  w.ctx.seedBoards[1].site = 'beta.com';
  w.ctx.seedBoards.push({ ats: 'smartrecruiters', slug: 'x', company: 'x', site: null });
  await w.ctx.store.put('suppressed', 'greenhouse:acme', { at: NOW });
  await w.ctx.store.put('suppressed', 'beta.com', { at: NOW });
  await buildIssues(w.ctx);
  assert.deepEqual((await items(w.ctx)).map((s) => s.slug), ['ok']);
  assert.equal(w.calls.some((c) => /smartrecruiters/.test(c.url)), false);
});

test('un barrido flojo no publica nada', async () => {
  const w = world({ boards: { a: [gh(1, 'Customer Support Specialist')], b: 403, c: 500 } });
  await assert.rejects(buildIssues(w.ctx), /no se publica/);
  assert.equal(await latestIssue(w.ctx, 'support'), null);
});

test('un 404 cuenta una vez por semana y a la tercera se deja de leer', async () => {
  const w = world({ boards: { a: [], b: [], c: [], gone: 404 } });
  for (const d of ['2026-11-18', '2026-11-18', '2026-11-25', '2026-12-02', '2026-12-09']) {
    w.ctx.now = () => new Date(`${d}T12:00:00Z`);
    await buildIssues(w.ctx, { force: true });
  }
  assert.equal(w.calls.filter((c) => c.url.includes('/gone/')).length, 4);
});

test('429: espera lo que pide el servidor y reintenta; 404 no se reintenta', async () => {
  let n = 0; const waits = [];
  const ctx = { sleep: async (ms) => { waits.push(ms); }, fetch: async () => (++n < 3 ? json({}, 429, { 'retry-after': '7' }) : json({ jobs: [gh(1, 'X')] })) };
  assert.equal((await fetchBoard(ctx, { ats: 'greenhouse', slug: 'a' })).length, 1);
  assert.deepEqual(waits.slice(0, 2), [7000, 7000]);
  let m = 0;
  await assert.rejects(fetchBoard({ sleep: async () => {}, fetch: async () => { m++; return json({}, 404); } }, { ats: 'greenhouse', slug: 'a' }), (e) => e.status === 404);
  assert.equal(m, 1);
});

test('Greenhouse va de 4 en 4 y Lever de una en una con un segundo de pausa', async () => {
  for (const [ats, max, pause] of [['greenhouse', 4, 60], ['lever', 1, 1000]]) {
    let live = 0, peak = 0; const waits = new Set();
    const ctx = { sleep: async (ms) => { waits.add(ms); }, fetch: async () => { peak = Math.max(peak, ++live); await new Promise((r) => setTimeout(r, 2)); live--; return json(ats === 'lever' ? [] : { jobs: [] }); } };
    await Promise.all(Array.from({ length: 12 }, (_, i) => fetchBoard(ctx, { ats, slug: `s${i}` })));
    assert.equal(peak, max); assert.deepEqual([...waits], [pause]);
  }
});

test('solo Estados Unidos o remoto en Estados Unidos', () => {
  const at = (loc, o = {}, text = null) => usLocation({ locations: [loc], country: null, remote: false, ...o }, text);
  for (const l of ['Austin, TX', 'New York', 'US - Remote', 'United States', 'Remote - North Carolina', 'San Francisco, CA, USA', 'New Mexico']) assert.equal(at(l), l);
  for (const l of ['Toronto, ON', 'London, UK', 'Berlin, DE, Germany', 'Remote - Canada', 'Bangalore, IN, India', 'Vancouver, Canada', 'Remote, EMEA', 'Tbilisi, Georgia', 'Australia']) assert.equal(at(l), null, l);
  assert.equal(at('Toronto, ON; Denver, CO - Hybrid'), 'Denver, CO - Hybrid');
  assert.equal(at('Remote', { country: 'Germany' }), null);
  assert.equal(at('Remote', {}, 'Join us from home.'), null);
  assert.equal(at('Remote', {}, 'You must be based in the United States.'), 'Remote, US');
});

test('títulos: palabras enteras y sin falsos amigos', () => {
  const m = (n, t) => matchTitle(niche(n), t);
  assert.ok(m('support', 'Customer Support Specialist') && m('outbound', 'SDR, Mid-Market') && m('revops', 'Sr. RevOps Manager') && m('security-compliance', 'GRC Analyst'));
  for (const [n, t] of [['support', 'Staff Software Engineer, Customer Support Platform'], ['support', 'IT Support Specialist'], ['support', 'Customer Support Intern'], ['outbound', 'Outbound Warehouse Operator'], ['outbound', 'HSDRX Analyst'], ['security-compliance', 'Trade Compliance Manager'], ['paid-growth', 'Organic Growth Marketing Manager / SEO']]) assert.equal(m(n, t), false, t);
});

test('un responsable de cumplimiento sin seguridad de la información no entra', async () => {
  const w = world({ boards: { bank: [gh(1, 'Compliance Manager')], saas: [gh(2, 'Compliance Manager')] }, texts: { 1: 'State lending licences.', 2: 'Own SOC 2 and ISO 27001 audits.' } });
  await buildIssues(w.ctx);
  assert.deepEqual((await items(w.ctx, 'security-compliance')).map((s) => s.slug), ['saas']);
});

test('quien publica para otros o vende el mismo servicio se descarta', () => {
  assert.equal(vendorReason('Acme Staffing', ''), 'staffing');
  assert.equal(vendorReason('Jobgether', ''), 'staffing');
  assert.equal(vendorReason('Acme', 'We are a full-service performance marketing agency. You will manage our clients.'), 'agency');
  assert.equal(vendorReason('Acme', 'You will manage agency partners.'), null);
});

const signal = (o = {}) => ({ company: 'Acme', slug: 'acme', ats: 'greenhouse', site: 'acme.com', role: 'Customer Support Specialist', url: 'https://job-boards.greenhouse.io/acme/jobs/1', publishedAt: NOW, location: 'Austin, TX', remote: false, score: 50, reasons: ['12 openings in total'], relatedOpenRoles: 0, openRoles: 12, tools: [], why: 'Why.', angle: 'Angle.', lookFor: 'COO', ...o });

test('editor: datos personales, enlaces, campos y duplicados', () => {
  const bad = [
    [{ role: 'Support - write jane@acme.com' }, 'personal-data'], [{ why: 'Call (512) 555-0101 now' }, 'personal-data'], [{ angle: 'See linkedin.com/in/jane' }, 'personal-data'],
    [{ url: 'http://job-boards.greenhouse.io/acme/jobs/1' }, 'link'], [{ url: 'https://evil.com/1' }, 'link'], [{ url: 'https://jobs.lever.co.evil.com/1' }, 'link'], [{ why: '' }, 'missing-field'], [{ publishedAt: 'x' }, 'missing-field'],
  ];
  for (const [o, why] of bad) assert.deepEqual(edit([{ signal: signal(o) }]).dropped, { [why]: 1 }, JSON.stringify(o));
  assert.equal(edit([{ signal: signal({ url: 'https://careers.acme.com/1' }) }]).kept.length, 1);
  assert.deepEqual(edit([{ signal: signal() }, { signal: signal({ url: 'https://job-boards.greenhouse.io/acme/jobs/2' }) }]).dropped, { duplicate: 1 });
  assert.deepEqual(edit([{ signal: signal(), facts: { vendor: 'staffing' } }]).dropped, { staffing: 1 });
});

test('editor: una cifra inventada por el modelo devuelve la fila al texto de reglas', () => {
  const rules = { why: 'Rules why.', angle: 'Rules angle.' };
  const r = edit([{ signal: signal({ why: 'They lost 40% of customers.' }), rules }]);
  assert.equal(r.kept[0].why, 'Rules why.'); assert.equal(r.reverted, 1);
  assert.equal(edit([{ signal: signal({ why: 'Among 12 openings.' }), rules }]).kept[0].why, 'Among 12 openings.');
});

const facts = (o = {}) => ({ company: 'Acme', role: 'Customer Support Specialist', location: 'Austin, TX', remote: false, openRoles: 12, others: 0, postedAt: NOW, ageDays: 1, oldestDays: 0, only: true, temp: false, leaderOpen: false, isLeader: false, tools: ['Zendesk'], signs: {}, ...o });

test('analista: un tablero pequeño puntúa más que uno grande y nada se exagera', () => {
  const n = niche('support');
  assert.ok(analyse(n, facts()).score > analyse(n, facts({ openRoles: 300 })).score + 30);
  const shapes = [{}, { only: false }, { others: 1, only: false }, { others: 5, only: false, oldestDays: 90 }, { isLeader: true }, { temp: true }, { tools: [], signs: { scratch: true } }];
  for (const id of ['support', 'outbound', 'revops', 'paid-growth', 'security-compliance']) for (const o of shapes) for (const company of ['Ace', 'Bee', 'Corp', 'Delta']) {
    const a = analyse(niche(id), facts({ company, ...o })), t = `${a.why} ${a.angle} ${a.lookFor} ${a.reasons.join(' ')}`;
    assert.ok(a.score >= 0 && a.score <= 100 && a.why && a.angle && a.lookFor);
    assert.doesNotMatch(t, /undefined|\bNaN\b|first ever|\ba [aeioAEIO]/);
    if (o.only === false) assert.doesNotMatch(t, /\bonly (customer|sales|RevOps|paid|security)/);
  }
  assert.deepEqual(signs('outbound', 'You will build pipeline from scratch.'), {});
  assert.deepEqual(signs('support', 'Build the support function from the ground up.'), { scratch: true });
});

test('analista: el modelo solo recibe hechos y cualquier fallo deja las reglas', async () => {
  const n = niche('support'), row = () => ({ signal: signal(), facts: facts() });
  let sent;
  const reply = (body, status = 200) => ({ env: { ANTHROPIC_API_KEY: 'k' }, log() {}, fetch: async (u, i) => { sent = JSON.parse(i.body); return json(body, status); } });
  const ok = { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ items: [{ i: 0, why: 'New why.', angle: 'New angle.' }] }) }] };
  let r = row(); assert.equal(await polish(reply(ok), n, [r]), 1);
  assert.equal(r.signal.why, 'New why.'); assert.equal(r.rules.why, 'Why.'); assert.match(sent.model, /haiku/);
  for (const c of [reply({}, 500), reply({}, 401), reply({ stop_reason: 'refusal', content: [] }), reply({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{' }] })]) {
    r = row(); assert.equal(await polish(c, n, [r]), 0); assert.equal(r.signal.why, 'Why.');
  }
});

const tregCtx = (reply, env = {}) => { const seen = []; return { seen, ctx: { env, fetch: async (u, i) => { seen.push({ url: u, h: i.headers }); return reply(u, seen.length); } } }; };

test('treg: gratis primero, luego de pago solo dentro del presupuesto', async () => {
  const { ctx, seen } = tregCtx((u) => (u.endsWith(':free') ? json({}, 429) : json({ output: 1 }, 200, { 'x-treg-cost-micro': '4000', 'x-treg-call-id': 'c' })), { TREG_TOKEN: 't' });
  const t = openTreg(ctx, { maxUsd: 0.015, perCallUsd: 0.01, maxCalls: 20 });
  assert.equal((await t.call('x', { q: 1 })).ok, true);
  assert.equal((await t.call('x', { q: 2 })).ok, true);
  assert.equal((await t.call('x', { q: 3 })).ok, false); // 0.008 + 0.01 > 0.015
  assert.deepEqual([t.usage.free, t.usage.paid, t.usage.callIds.length], [3, 2, 2]);
  assert.ok(Math.abs(t.usage.usd - 0.008) < 1e-9);
  assert.equal(seen[0].h['x-treg-route-max-cost'], '0'); assert.equal(seen[0].h['x-treg-meta'], undefined);
  assert.equal(seen[1].h['x-treg-route-max-cost'], '0.01'); assert.equal(seen[1].h['x-treg-meta'], 'customer=internal');
  assert.ok(seen.every((s) => s.h['idempotency-key'] && s.h['x-treg-token'] === 't'));
});

test('treg: 402 para, 202 y 4xx no se repiten, y hay tope de llamadas', async () => {
  for (const [status, more] of [[402, 0], [202, 1], [422, 1], [401, 0]]) {
    const { ctx, seen } = tregCtx(() => json({}, status));
    const t = openTreg(ctx, { maxUsd: 1 });
    await t.call('x', {}); assert.equal(seen.length, 1, String(status));
    await t.call('x', {}); assert.equal(seen.length, 1 + more, String(status));
  }
  const { ctx, seen } = tregCtx(() => json({ output: 1 }));
  const t = openTreg(ctx, { maxCalls: 2 });
  await Promise.all([1, 2, 3, 4].map((q) => t.call('x', { q })));
  assert.equal(seen.length, 2);
});

test('candidatos: saca el tablero del enlace o del título y descarta otras webs', () => {
  const c = candidates([
    { url: 'http://job-boards.greenhouse.io/Acme/jobs/1' }, { link: 'https://jobs.lever.co/beta/uuid' }, { url: 'https://jobs.ashbyhq.com/Gamma%20Co/uuid' },
    { url: 'https://www.google.com/goto?url=abc', title: 'Support Lead @ Delta Labs' }, { url: 'https://www.indeed.com/x', title: 'Rep at Nope' }, { url: 'https://boards.greenhouse.io/embed/job_board?for=eps' },
  ], 'ashby');
  assert.deepEqual(c.map((x) => `${x.ats}:${x.slug}`), ['greenhouse:acme', 'lever:beta', 'ashby:deltalabs', 'greenhouse:eps']);
  assert.equal(new Set(Array.from({ length: 3000 }, (_, i) => query(i))).size, 3000);
});

test('discover: comprueba en el ATS, guarda solo el tablero y sigue donde lo dejó', async () => {
  const asked = [];
  const w = world({ boards: { known: [], fresh: [gh(1, 'X')], empty: [] }, extra: (url, init) => {
    if (url.host === 'treg.to') { asked.push(JSON.parse(init.body).q); return json({ output: { results: ['known', 'fresh', 'empty', 'dead'].map((s) => ({ url: `https://job-boards.greenhouse.io/${s}/jobs/1`, title: 'SNIPPET', snippet: 'SNIPPET' })) } }, 200, { 'x-treg-cost-micro': '0' }); }
    if (url.pathname === '/v1/boards/fresh') return json({ name: 'Fresh Foods, Inc.' });
  } });
  w.ctx.seedBoards = [{ ats: 'greenhouse', slug: 'known', company: 'Known', site: null }];
  assert.deepEqual(await discover(w.ctx, { maxCalls: 2 }), { calls: 2, usd: 0, found: 3, added: 1 });
  const saved = await w.ctx.store.list('boards');
  assert.equal(saved[0].data.company, 'Fresh Foods, Inc.'); assert.doesNotMatch(JSON.stringify(saved), /SNIPPET/);
  await discover(w.ctx, { maxCalls: 2 });
  assert.equal(new Set(asked).size, 4);
});

test('volumen: una semana sin número cuenta 0 y una lista vieja no se vende', async () => {
  const { ctx } = world({ now: '2027-01-05T13:00:00Z' }), v = () => volume(ctx, 'support'); // 2027-W01
  const put = (week, n) => ctx.store.put('issues', `support:${week}`, { week, items: Array(n).fill({}) });
  assert.deepEqual(await v(), { weeks: 0, avg: 0 });
  await put('2026-W53', 30);
  assert.deepEqual(await v(), { weeks: 1, avg: 30 });
  await put('2026-W51', 30);
  assert.deepEqual(await v(), { weeks: 3, avg: 20 });
  ctx.now = () => new Date('2027-01-12T13:00:00Z');
  assert.deepEqual(await v(), { weeks: 0, avg: 0 });
});

test('una respuesta 200 con otra forma no se publica como semana vacía', async () => {
  const { ctx } = world({ boards: { acme: [] }, extra: () => new Response('{}') });
  await assert.rejects(buildIssues(ctx), /barrido incompleto/);
  assert.equal(await latestIssue(ctx, 'support'), null);
});

test('explorador: una consulta que siempre falla no bloquea las siguientes', async () => {
  const { ctx } = world({ boards: {}, extra: (u) => (u.host === 'treg.to' ? new Response('{}', { status: 422 }) : null) });
  await discover(ctx, { maxCalls: 9 });
  assert.equal((await ctx.store.get('flags', 'discover')).cursor, 3);
});
