import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx, seedStudy, seedBusinesses } from './helpers.mjs';
import { all, get, insert, update } from '../src/db.mjs';
import { scoutCity, scoutAgencies } from '../src/acquire/scout.mjs';
import { qualify } from '../src/acquire/qualify.mjs';
import { findContact, publishedEmails, isValidVerdict } from '../src/acquire/contact.mjs';
import { compose } from '../src/acquire/compose.mjs';
import { reviewMessage, canContact, inBusinessHours, dailyLimit } from '../src/acquire/guard.mjs';
import { outreachTick, decideExperiment, funnel } from '../src/acquire/outreach.mjs';
import { cityRanking, listCities } from '../src/acquire/ranking.mjs';
import { displayName } from '../src/acquire/facts.mjs';
import { getSetting, setSetting, stateCode, ownDomain, sameCompany } from '../src/acquire/util.mjs';

const place = (o) => ({ business_status: 'operational', city: 'Tampa', region: 'Florida', country: 'US', category: 'Dental implants provider', categories: ['Dentist'], rating: 4.8, review_count: 200, ...o });
const VALID = () => ({ output: { valid: true, status: 'valid' } });

/** Prospecto de Harbor listo para escribir, con informe de muestra. */
export async function ready(opts = {}) {
  const t = makeCtx(opts);
  const { studyId, ids } = seedStudy(t.ctx, opts.study);
  const at = t.ctx.now().toISOString();
  const pid = insert(t.ctx.db, 'prospects', { business_id: ids[0], channel: 'clinic', state: 'new', created_at: at, updated_at: at });
  await qualify(t.ctx, studyId);
  const report = insert(t.ctx.db, 'reports', { token: 'tok_sample', kind: 'sample', business_id: ids[0], study_id: studyId, data_json: '{}', created_at: at });
  update(t.ctx.db, 'prospects', pid, { state: 'ready', contact_email: 'office@harborimplant.example', email_status: 'valid', email_verified_at: at, next_touch_at: at, report_id: report });
  return { ...t, studyId, ids, pid, row: () => get(t.ctx.db, 'SELECT * FROM prospects WHERE id=?', pid) };
}

test('scout limpia, quita repetidos y no repite prospectos', async () => {
  const rows = [
    place({ place_id: 'a', name: 'Alpha Implants', website: 'https://www.alpha.example/x' }),
    place({ place_id: 'a', name: 'Alpha Implants', website: 'https://www.alpha.example/x' }),
    place({ place_id: 'a2', name: 'Alpha Implants South', website: 'https://alpha.example', review_count: 900 }),
    place({ place_id: 'b', name: 'Closed Dental', business_status: 'closed_permanently', website: 'https://b.example' }),
    place({ place_id: 'c', name: 'Lutz Dental', city: 'Lutz', website: 'https://c.example' }),
    place({ place_id: 'd', name: 'Tampa Georgia Dental', region: 'Georgia', website: 'https://d.example' }),
    place({ place_id: 'e', name: 'Dental Lab', category: 'Dental laboratory', website: 'https://e.example' }),
    place({ place_id: 'f', name: 'Small Dental', review_count: 9, website: 'https://f.example' }),
    place({ place_id: 'g', name: 'Facebook Only Dental', website: 'https://facebook.com/g' }),
  ];
  const { ctx, calls } = makeCtx({ treg: { 'treg.google.serp.maps': () => ({ output: { places: rows } }) } });
  const m = { vertical: 'dental implants', city: 'Tampa', state: 'FL' };
  const out = await scoutCity(ctx, m);
  assert.equal(out.prospects, 1);
  assert.deepEqual(all(ctx.db, 'SELECT name, reviews, state FROM businesses ORDER BY id').map((b) => b.name), ['Alpha Implants South', 'Small Dental', 'Facebook Only Dental']);
  assert.ok(out.dropped.closed && out.dropped.out_of_city && out.dropped.category && out.dropped.duplicate);
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map((c) => c.opts.idempotencyKey)).size, 3);
  assert.equal((await scoutCity(ctx, m)).prospects, 0);
});

test('scoutAgencies usa el canal agency', async () => {
  const { ctx } = makeCtx({ treg: { 'treg.google.serp.maps': () => ({ output: { places: [place({ place_id: 'z', name: 'Bay SEO', category: 'Marketing agency', categories: [], website: 'https://bayseo.example' })] } }) } });
  await scoutAgencies(ctx, { city: 'Tampa', state: 'FL' });
  assert.equal(get(ctx.db, 'SELECT channel FROM prospects').channel, 'agency');
});

test('qualify elige la señal, la explica y respeta el tope', async () => {
  const { ctx } = makeCtx();
  const { studyId, ids } = seedStudy(ctx);
  for (const id of ids) insert(ctx.db, 'prospects', { business_id: id, channel: 'clinic', state: 'new', created_at: 'x', updated_at: 'x' });
  await qualify(ctx, studyId);
  const p = get(ctx.db, 'SELECT * FROM prospects WHERE business_id=?', ids[0]);
  const s = JSON.parse(p.signal_json);
  assert.equal(p.state, 'qualified');
  assert.deepEqual([s.mentioned, s.answers, s.rivalId, s.rivalMentioned, s.nonOverlapping], [1, 10, ids[1], 10, true]);
  assert.equal(get(ctx.db, 'SELECT state FROM prospects WHERE business_id=?', ids[1]).state, 'discarded');

  const b = makeCtx({ env: { OUTREACH_MAX_PROSPECTS: '0' } });
  const two = seedStudy(b.ctx);
  insert(b.ctx.db, 'prospects', { business_id: two.ids[0], channel: 'clinic', state: 'new', created_at: 'x', updated_at: 'x' });
  assert.deepEqual(await qualify(b.ctx, two.studyId), { qualified: 0, discarded: 0, waiting: 1 });
});

test('una respuesta dudosa sobre el negocio impide citar su cifra', async () => {
  const { ctx } = makeCtx();
  const { studyId, ids } = seedStudy(ctx);
  const real = (await import('../src/measure/analyze.mjs')).analyzeStudy;
  ctx.deps = { analyzeStudy: (...a) => { const r = real(...a); r.businesses.find((x) => x.business.id === ids[0]).byEngine.forEach((e) => { e.unsure = 1; }); return r; } };
  insert(ctx.db, 'prospects', { business_id: ids[0], channel: 'clinic', state: 'new', created_at: 'x', updated_at: 'x' });
  assert.equal((await qualify(ctx, studyId)).qualified, 0);
});

async function contactCase(treg) {
  const t = makeCtx({ treg });
  const { ids } = seedStudy(t.ctx);
  const pid = insert(t.ctx.db, 'prospects', { business_id: ids[0], channel: 'clinic', state: 'qualified', created_at: 'x', updated_at: 'x' });
  return { ...t, pid, row: () => get(t.ctx.db, 'SELECT * FROM prospects WHERE id=?', pid) };
}
const page = (markdown) => () => ({ output: { pages: [{ markdown }] } });

test('contact: primero el correo publicado, y verificado', async () => {
  const t = await contactCase({ 'treg.web.extract': page('Write\ninfo@harborimplant.example or webdesign@vendor.example, logo@2x.png'), 'treg.people.email.verify': VALID });
  await findContact(t.ctx, t.pid);
  assert.equal(t.row().state, 'ready');
  assert.equal(t.row().contact_email, 'info@harborimplant.example');
  assert.equal(t.calls.length, 2);
  await findContact(t.ctx, t.pid);
  assert.equal(t.calls.length, 2);
});

test('contact: búsqueda de personas, dominio ajeno y catch-all no pasan', async () => {
  const people = () => ({ output: { people: [{ name: 'Pat Doe', title: 'Dental Assistant' }, { full_name: 'Ana Ruiz', title: 'Owner', company_domain: 'harborimplant.example' }] } });
  const base = { 'treg.web.extract': page('nothing'), 'treg.people.search': people, 'treg.people.email.verify': VALID };
  const ok = await contactCase({ ...base, 'treg.people.email.find': () => ({ output: { email: 'Ana@harborimplant.example' } }) });
  await findContact(ok.ctx, ok.pid);
  assert.deepEqual([ok.row().state, ok.row().contact_name], ['ready', 'Ana Ruiz']);
  for (const email of ['ana@gmail.com', 'ana@other.example']) {
    const t = await contactCase({ ...base, 'treg.people.email.find': () => ({ output: { email } }) });
    await findContact(t.ctx, t.pid);
    assert.equal(t.row().state, 'no_contact');
  }
  const c = await contactCase({ ...base, 'treg.web.extract': page('info@harborimplant.example'), 'treg.people.search': () => ({ output: { people: [] } }), 'treg.people.email.verify': () => ({ output: { valid: true, status: 'accept_all' } }) });
  await findContact(c.ctx, c.pid);
  assert.equal(c.row().state, 'no_contact');
  assert.ok(!isValidVerdict({ output: { valid: false, status: 'valid' } }));
});

test('contact: respeta la web que rechaza ofertas, y el tope de 0,03 USD', async () => {
  const no = await contactCase({ 'treg.web.extract': page('info@harborimplant.example. No solicitation please.') });
  await findContact(no.ctx, no.pid);
  assert.equal(JSON.parse(no.row().signal_json).contact.reason, 'site_refuses_solicitation');

  const t = await contactCase({ 'treg.web.extract': page('x'), 'treg.people.search': () => ({ output: { people: ['Ana Ruiz', 'Bo Lee', 'Cy Fox'].map((name) => ({ name, title: 'Owner' })) } }), 'treg.people.email.find': () => ({ output: { email: 'x@harborimplant.example' } }), 'treg.people.email.verify': () => ({ output: { valid: false, status: 'invalid' } }) });
  const real = t.ctx.treg.call;
  let spent = 0;
  t.ctx.treg.call = async (id, o) => { const r = await real(id, o); spent += o.maxCostUsd; return { ...r, costMicro: Math.round(o.maxCostUsd * 1e6) }; };
  await findContact(t.ctx, t.pid);
  assert.ok(spent <= 0.0300001, String(spent));
});

test('contact: un fallo temporal repite con la misma clave y no vuelve a pagar lo hecho', async () => {
  let fail = true;
  const t = await contactCase({ 'treg.web.extract': page('info@harborimplant.example'), 'treg.people.email.verify': () => { if (fail) throw Object.assign(new Error('x'), { code: 'network', retryable: true }); return VALID(); } });
  await assert.rejects(findContact(t.ctx, t.pid));
  fail = false;
  await findContact(t.ctx, t.pid);
  assert.equal(t.row().state, 'ready');
  assert.equal(t.calls.filter((c) => c.id === 'treg.web.extract').length, 1);
  const keys = t.calls.filter((c) => c.id.endsWith('verify')).map((c) => c.opts.idempotencyKey);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test('correos publicados: gmail solo al final', () => {
  assert.deepEqual(publishedEmails('a gmail: drx@gmail.com office@c.example noreply@c.example marketing@c.example', 'c.example'), ['marketing@c.example', 'office@c.example', 'drx@gmail.com']);
});

test('los tres mensajes pasan el revisor y dicen lo que hay en la base', async () => {
  const t = await ready();
  for (const touch of [1, 2, 3]) {
    const d = await compose(t.ctx, t.pid, touch);
    assert.deepEqual(await reviewMessage(t.ctx, d), { ok: true, problems: [] });
    assert.match(d.text, /ChatGPT for dental implants in Tampa, FL 10 times, across 2 questions\. Harbor Implant Center came up 1 time\. Palmetto Periodontics & Implant Dentistry came up 10 times, with fewer Google reviews \(310 vs\. 1,840\)\./);
    assert.equal(d.text.includes('/r/tok_sample'), touch > 1);
    assert.match(d.text, /advertisement[\s\S]*1 Test St[\s\S]*\/u\//);
    assert.doesNotMatch(d.subject, /re:/i);
  }
});

test('mensaje para agencias', async () => {
  const t = makeCtx();
  const ids = seedBusinesses(t.ctx);
  const at = t.ctx.now().toISOString();
  for (let i = 0; i < 5; i++) insert(t.ctx.db, 'businesses', { place_id: `x${i}`, name: `Zeta${i} Quorum Dental`, domain: `z${i}.example`, city: 'Tampa', state: 'FL', vertical: 'dental implants', reviews: 100, created_at: at });
  const { studyId } = seedStudy(t.ctx, { ids });
  const biz = insert(t.ctx.db, 'businesses', { place_id: 'ag', name: 'Bay SEO', domain: 'bayseo.example', city: 'Tampa', state: 'FL', vertical: 'seo agency', reviews: 30, created_at: at });
  const pid = insert(t.ctx.db, 'prospects', { business_id: biz, channel: 'agency', state: 'new', created_at: at, updated_at: at });
  await qualify(t.ctx, studyId);
  update(t.ctx.db, 'prospects', pid, { state: 'ready', contact_email: 'hi@bayseo.example', email_status: 'valid', email_verified_at: at });
  for (const touch of [1, 2, 3]) {
    const d = await compose(t.ctx, pid, touch);
    assert.deepEqual((await reviewMessage(t.ctx, d)).problems, []);
    assert.doesNotMatch(d.text, /Harbor|Palmetto|Quorum/);
  }
  assert.match((await compose(t.ctx, pid, 2)).text, /\$99 per clinic/);
});

test('LLM: elige entre frases aprobadas y, si falla o se sale, va la plantilla', async () => {
  let pick = { subject: 1, ask: 1 };
  const t = await ready({ llm: { json: async () => { if (!pick) throw new Error('caído'); return pick; } } });
  const d = await compose(t.ctx, t.pid, 1);
  assert.equal(d.source, 'llm');
  assert.match(d.text, /Would you like/);
  for (pick of [{ subject: 9, ask: 0 }, { subject: 0, ask: 'We guarantee it' }, {}, null]) assert.equal((await compose(t.ctx, t.pid, 1)).source, 'template');
});

test('todas las frases aprobadas pasan el revisor, con las dos ofertas', async () => {
  const picks = [];
  for (let subject = 0; subject < 3; subject++) for (let ask = 0; ask < 3; ask++) picks.push({ subject, ask });
  let pick;
  const t = await ready({ llm: { json: async () => pick } });
  for (const offer of ['A', 'B']) {
    setSetting(t.ctx, 'outreach.offer', offer);
    for (const touch of [1, 2, 3]) for (pick of picks) {
      const d = await compose(t.ctx, t.pid, touch);
      if (touch === 1 || pick.ask < 2) assert.equal(d.source, 'llm');
      if (touch === 2) assert.ok(d.text.includes(offer === 'A' ? 'is $149.' : 'is $399 a month.'));
    }
  }
});

test('canContact cierra ante cualquier duda', async () => {
  const cases = {
    outreach_disabled: (t) => { t.ctx.config.outreach.enabled = false; },
    brand_not_configured: (t) => { t.ctx.config.brand.postalAddress = ''; },
    paused: (t) => setSetting(t.ctx, 'outreach.paused', { reason: 'x' }),
    verification_stale: (t) => update(t.ctx.db, 'prospects', t.pid, { email_verified_at: '2026-12-01T00:00:00Z' }),
    email_not_valid: (t) => update(t.ctx.db, 'prospects', t.pid, { email_status: 'catch_all' }),
    stale_study: (t) => update(t.ctx.db, 'studies', t.studyId, { completed_at: '2026-12-01T00:00:00Z' }),
    has_replied: (t) => insert(t.ctx.db, 'messages', { prospect_id: t.pid, direction: 'in', kind: 'reply', status: 'received', created_at: 'x' }),
    state_unsubscribed: (t) => update(t.ctx.db, 'prospects', t.pid, { state: 'unsubscribed' }),
    too_soon: (t) => update(t.ctx.db, 'prospects', t.pid, { touches: 1, last_touch_at: '2027-01-11T15:00:00Z' }),
    max_touches: (t) => update(t.ctx.db, 'prospects', t.pid, { touches: 3 }),
    outside_hours: (t) => t.advance(9),
  };
  for (const [reason, break_] of Object.entries(cases)) {
    const t = await ready();
    assert.deepEqual(await canContact(t.ctx, t.row()), { ok: true, reason: null });
    break_(t);
    assert.equal((await canContact(t.ctx, t.pid)).reason, reason);
  }
  for (const value of ['office@harborimplant.example', 'harborimplant.example']) {
    const t = await ready();
    insert(t.ctx.db, 'suppressions', { value, reason: 'unsubscribe', created_at: 'x' });
    assert.equal((await canContact(t.ctx, t.pid)).reason, 'suppressed');
  }
  const t = await ready();
  t.ctx.deps = { isSuppressed: () => { throw new Error('roto'); } };
  assert.equal((await canContact(t.ctx, t.pid)).ok, false);
});

test('horario: martes a jueves en todos los husos del estado', () => {
  assert.ok(inBusinessHours(new Date('2027-01-12T15:00:00Z'), 'FL'));
  assert.ok(!inBusinessHours(new Date('2027-01-12T14:30:00Z'), 'FL')); // 8:30 en el oeste de Florida
  assert.ok(!inBusinessHours(new Date('2027-01-11T15:00:00Z'), 'FL'));
  assert.ok(!inBusinessHours(new Date('2027-01-12T15:00:00Z'), 'CA'));
  assert.ok(!inBusinessHours(new Date('2027-01-12T15:00:00Z'), 'ZZ'));
});

test('secuencia completa: tres mensajes, en hilo, sin pasarse', async () => {
  const t = await ready();
  assert.equal((await outreachTick(t.ctx)).touch, 1);
  assert.equal((await outreachTick(t.ctx)).sent, 0);
  t.advance(24 * 7);
  assert.equal((await outreachTick(t.ctx)).touch, 2);
  t.advance(24 * 7);
  assert.equal((await outreachTick(t.ctx)).touch, 3);
  t.advance(24 * 7);
  assert.equal((await outreachTick(t.ctx)).sent, 0);
  t.advance(24 * 8);
  await outreachTick(t.ctx);
  assert.equal(t.row().state, 'exhausted');
  assert.equal(t.sent.length, 3);
  assert.equal(t.sent[1].inReplyTo, t.sent[0].messageId);
  assert.equal(t.sent[0].headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
});

test('un corte durante el envío nunca duplica', async () => {
  const t = await ready();
  let tries = 0;
  t.ctx.mailer.send = async () => { tries++; throw Object.assign(new Error('socket cerrado'), { code: 'ESOCKET' }); };
  assert.equal((await outreachTick(t.ctx)).reason, 'unknown');
  t.advance(24 * 7);
  await outreachTick(t.ctx);
  assert.equal(tries, 1);
  assert.equal(t.row().state, 'exhausted');

  const c = await ready(); // proceso muerto: la fila queda en 'sending'
  c.ctx.mailer.send = () => new Promise(() => {});
  outreachTick(c.ctx);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(get(c.ctx.db, 'SELECT status FROM messages').status, 'sending');
  assert.equal((await canContact(c.ctx, c.pid)).ok, false);
});

// El caso anterior deja el proceso «enviando»; se carga una copia limpia del módulo para el resto.
const fresh = () => import(`../src/acquire/outreach.mjs?x=${Math.random()}`);

test('rechazo definitivo libera el toque; buzón inexistente se suprime', async () => {
  const { outreachTick: tick } = await fresh();
  const t = await ready();
  t.ctx.mailer.send = async () => { throw Object.assign(new Error('auth'), { code: 'EAUTH', responseCode: 535, notSent: true }); };
  assert.equal((await tick(t.ctx)).reason, 'refused');
  assert.deepEqual([t.row().state, t.row().touches], ['ready', 0]);
  assert.equal((await tick(t.ctx)).reason, 'backoff');

  const b = await ready();
  b.ctx.mailer.send = async () => { throw Object.assign(new Error('550 5.1.1 user unknown'), { responseCode: 550, notSent: true }); };
  assert.equal((await tick(b.ctx)).reason, 'bounced');
  assert.equal(b.row().state, 'bounced');
  assert.equal((await canContact(b.ctx, b.pid)).ok, false);
});

/** n contactados ficticios, con los estados que se pidan. */
function contacted(t, n, states = []) {
  const at = t.ctx.now().toISOString();
  for (let i = 0; i < n; i++) {
    const b = insert(t.ctx.db, 'businesses', { place_id: `f${i}`, name: `F${i}`, domain: `f${i}.example`, city: 'Tampa', state: 'FL', vertical: 'x', created_at: at });
    const p = insert(t.ctx.db, 'prospects', { business_id: b, channel: 'clinic', state: states[i] || 'exhausted', contact_email: `a@f${i}.example`, touches: 1, created_at: at, updated_at: at });
    insert(t.ctx.db, 'messages', { prospect_id: p, direction: 'out', kind: 'outreach', status: 'sent', created_at: at, sent_at: at, message_id: `f${i}` });
  }
}

test('pausa automática por rebotes y por quejas; la primera se reanuda reverificando', async () => {
  const { outreachTick: tick } = await fresh();
  const t = await ready({ treg: { 'treg.people.email.verify': VALID } });
  contacted(t, 40, ['bounced', 'bounced']);
  t.advance(24 * 7);
  assert.equal((await tick(t.ctx)).reason, 'paused');
  assert.equal(getSetting(t.ctx, 'outreach.paused').reason, 'bounces');
  t.advance(24 * 7);
  assert.equal((await tick(t.ctx)).sent, 1);
  assert.equal(t.calls.at(-1).id, 'treg.people.email.verify');
  assert.equal(dailyLimit(t.ctx), 3);

  const q = await ready();
  contacted(q, 3, ['unsubscribed']);
  insert(q.ctx.db, 'suppressions', { value: 'a@f0.example', reason: 'complaint', created_at: 'x' });
  q.advance(24);
  assert.equal((await tick(q.ctx)).reason, 'paused');
});

test('rodaje de 3, 6 y máximo', async () => {
  const t = await ready();
  assert.equal(dailyLimit(t.ctx), 3);
  contacted(t, 3);
  assert.equal((await canContact(t.ctx, t.pid)).reason, 'daily_cap');
  t.advance(24 * 7); assert.equal(dailyLimit(t.ctx), 6);
  t.advance(24 * 7); assert.equal(dailyLimit(t.ctx), 10);
});

function pays(t, email, status = 'fulfilled') {
  const at = t.ctx.now().toISOString();
  const customer_id = insert(t.ctx.db, 'customers', { email, plan: 'report', status: 'active', access_token: email, created_at: at });
  insert(t.ctx.db, 'orders', { stripe_session_id: email, kind: 'report', amount_cents: 14900, status, customer_id, created_at: at });
}

test('experimento: seguir, cambiar la oferta o parar', () => {
  const run = (states, offer) => {
    const t = makeCtx();
    if (offer) setSetting(t.ctx, 'outreach.offer', offer);
    contacted(t, 60, states);
    if (states[0] === 'customer') pays(t, 'a@f0.example');
    assert.equal(decideExperiment(t.ctx).open, false);
    t.advance(24 * 11);
    const r = decideExperiment(t.ctx);
    const ev = get(t.ctx.db, "SELECT data_json FROM events WHERE type='outreach.experiment'");
    assert.ok(JSON.parse(ev.data_json).reason);
    decideExperiment(t.ctx);
    assert.equal(all(t.ctx.db, "SELECT 1 FROM events WHERE type='outreach.experiment'").length, 1);
    return r.decision;
  };
  assert.equal(run(['customer']), 'continue');
  assert.equal(run(['interested', 'interested', 'interested']), 'change_offer');
  assert.equal(run(['interested', 'interested', 'interested'], 'B'), 'stop');
  assert.equal(run([]), 'stop');
});

test('embudo acumulado por canal', async () => {
  const t = makeCtx();
  contacted(t, 4, ['customer', 'replied', 'bounced']);
  const f = funnel(t.ctx);
  assert.deepEqual([f.byChannel.clinic.contacted, f.total.replied, f.total.customer, f.total.exits.bounced, f.messagesSent], [4, 2, 1, 1, 4]);
});

test('página pública: solo nombra a los que salen y respeta las retiradas', async () => {
  const { ctx } = makeCtx();
  const { ids } = seedStudy(ctx, { text: (n) => `Consider Palmetto Periodontics & Implant Dentistry, Harbor Implant Center${n < 6 ? ', and Gulf Smiles' : ''} in Tampa.` });
  const r = await cityRanking(ctx, 'dental-implants-tampa-fl');
  assert.equal(r.answers, 20);
  assert.equal(r.businesses.length, 3);
  assert.doesNotMatch(JSON.stringify(r), /Tampa Dental Implants|\brank|position/i);
  assert.equal(r.businesses.at(-1).percent, 30);
  assert.equal((await listCities(ctx)).length, 1);
  assert.equal(await cityRanking(ctx, 'nope'), null);
  insert(ctx.db, 'suppressions', { value: `business:${ids[0]}`, reason: 'removal', created_at: 'x' });
  assert.equal(await cityRanking(ctx, 'dental-implants-tampa-fl'), null);
});

test('utilidades', () => {
  assert.equal(stateCode('Florida'), 'FL');
  assert.equal(ownDomain('https://www.instagram.com/x'), null);
  assert.equal(ownDomain('clinic.wixsite.com/a'), null);
  assert.ok(sameCompany('chain.example', 'tampa.chain.example'));
  assert.ok(!sameCompany('evil-chain.example', 'chain.example'));
  assert.equal(displayName('Coast Dental - Tampa | Implants'), 'Coast Dental');
});

test('la comprobación gratis ni es un pago ni convierte en cliente; un pedido devuelto tampoco es un pago', async () => {
  const { outreachTick: tick } = await fresh();
  const t = await ready();
  insert(t.ctx.db, 'customers', { email: 'office@harborimplant.example', plan: 'free', status: 'lead', access_token: 'l', created_at: 'x' });
  assert.equal((await tick(t.ctx)).reason, 'free_lead');
  assert.equal(t.row().state, 'interested');
  contacted(t, 60, ['customer']);
  pays(t, 'a@f1.example', 'refunded');
  t.advance(24 * 11);
  assert.equal(decideExperiment(t.ctx).payments, 0);

  const b = await ready();
  pays(b, 'office@harborimplant.example');
  await tick(b.ctx);
  assert.equal(b.row().state, 'customer');
});

test('buzón sin leer: no se escribe a nadie hasta que vuelva', async () => {
  const { outreachTick: tick } = await fresh();
  const t = await ready();
  t.inbox.alive = false;
  t.advance(0.25);
  assert.equal((await canContact(t.ctx, t.pid)).ok, true);
  t.advance(0.02);
  assert.equal((await canContact(t.ctx, t.pid)).reason, 'inbox_unread');
  assert.equal((await tick(t.ctx)).reason, 'inbox_unread');
  t.inbox.alive = true;
  t.advance(0);
  assert.equal((await tick(t.ctx)).sent, 1);
  const u = await ready();
  u.ctx.config.mail.imapUrl = '';
  assert.equal((await canContact(u.ctx, u.pid)).reason, 'inbox_unread');
});

/** Otra sede con la misma web, lista para recibir el primer correo. */
function sibling(t, email) {
  const { id, ...biz } = get(t.ctx.db, 'SELECT * FROM businesses WHERE id=?', t.ids[0]);
  const { id: _, ...p } = t.row();
  return insert(t.ctx.db, 'prospects', { ...p, business_id: insert(t.ctx.db, 'businesses', { ...biz, place_id: `s${email}` }), contact_email: email });
}

test('sedes con la misma web: una conversación cada vez, y ninguna más tras una respuesta', async () => {
  const { outreachTick: tick } = await fresh();
  const t = await ready();
  const other = sibling(t, 'harbor.brandon@gmail.com');
  await tick(t.ctx);
  assert.equal((await canContact(t.ctx, other)).reason, 'domain_active');
  t.advance(1);
  assert.equal((await tick(t.ctx)).sent, 0);
  update(t.ctx.db, 'prospects', t.pid, { state: 'replied' });
  await tick(t.ctx);
  assert.equal(get(t.ctx.db, 'SELECT state FROM prospects WHERE id=?', other).state, 'exhausted');
});

test('un dentista con ficha propia en la misma clínica no se cita como rival', async () => {
  for (const same of [{ phone: '(813) 555-0100', address: '99 Other St' }, { phone: null, address: '1 Main St, Suite 200, Tampa, FL' }]) {
    const { ctx } = makeCtx();
    const ids = seedBusinesses(ctx);
    ids.push(insert(ctx.db, 'businesses', { place_id: 'dr', name: 'Dr. Alan Pierce, DDS', city: 'Tampa', state: 'FL', vertical: 'dental implants', reviews: 120, created_at: 'x', ...same }));
    const { studyId } = seedStudy(ctx, { ids, text: (n) => (n % 10 ? 'I recommend **Dr. Alan Pierce, DDS** in Tampa.' : 'Harbor Implant Center') });
    insert(ctx.db, 'prospects', { business_id: ids[0], channel: 'clinic', state: 'new', created_at: 'x', updated_at: 'x' });
    assert.equal((await qualify(ctx, studyId)).qualified, 0);
    // El mismo texto con otro teléfono y otra calle sí es un rival.
    update(ctx.db, 'businesses', ids.at(-1), { phone: '813-555-0199', address: '99 Other St' });
    ctx.db.prepare("UPDATE prospects SET state='new'").run();
    assert.equal((await qualify(ctx, studyId)).qualified, 1);
  }
});
