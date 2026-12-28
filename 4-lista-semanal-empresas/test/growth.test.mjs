import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/core/store.mjs';
import { sha, sign } from '../src/core/util.mjs';
import { subscribe, confirm, unsubscribe, runNurture, postWeekly, adsPlan, measure, removeCompany, confirmRemoval } from '../src/growth/index.mjs';
import { count, currentIssue } from '../src/growth/shared.mjs';
import { escapeLittle, fitX } from '../src/growth/posts.mjs';

const SECRET = 's'.repeat(40), WEEK = '2026-W53';
export const signal = (i, over = {}) => ({ company: `Fake ${i}`, slug: `fake${i}`, ats: 'lever', site: `fake${i}.com`, role: 'Support Agent', url: `https://jobs.lever.co/fake${i}/1`, publishedAt: '2026-12-26T00:00:00Z', location: 'Austin, TX', remote: i % 2 === 0, score: 90 - i, reasons: ['r'], relatedOpenRoles: i % 3, openRoles: 9, tools: ['Zendesk'], why: 'w', angle: 'a', lookFor: 'Head of Support', ...over });
const issue = (niche, week, n = 24) => ({ niche, week, items: Array.from({ length: n }, (_, i) => signal(i)), stats: { boardsScanned: 1200 }, publishedAt: '2026-12-28T00:00:00Z' });

function setup(over = {}) {
  const store = new MemoryStore(), mails = [], posts = [];
  let t = Date.parse('2026-12-28T12:00:00Z');
  const ctx = {
    store, mails, posts, log() {}, now: () => new Date(t), forward: (ms) => { t += ms; },
    env: { SITE_URL: 'https://ex.com', LSE_SECRET: SECRET, POSTAL_ADDRESS: '1 St' },
    pipeline: { latestIssue: async (c, id) => (await store.list('issues', { prefix: `${id}:` })).at(-1)?.data ?? null },
    commerce: { sellable: async () => ({ ok: true, reason: null, seatsLeft: 2, avg: 24 }) },
    sendEmail: async (c, m) => { if (!await store.create('sent', m.key, {})) return { ok: true, skipped: true }; mails.push(m); return { ok: true, skipped: false }; },
    fetch: async (url, init) => { posts.push({ url, init, body: JSON.parse(init.body) }); return new Response('{}', { status: 201 }); },
    ...over,
  };
  return ctx;
}
const DAY = 864e5, E = 'ana@agency.com';
const token = (m) => m.text.match(/token=(\S+)/)[1];
const join = async (ctx, email = E, niche = 'support') => { await subscribe(ctx, { email, niche, source: 'x' }); return confirm(ctx, token(ctx.mails.at(-1))); };

test('sin confirmar no se envía nada más que la confirmación', async () => {
  const ctx = setup(); await ctx.store.put('issues', `support:${WEEK}`, issue('support', WEEK));
  assert.deepEqual(await subscribe(ctx, { email: ' ANA@agency.com', niche: 'support' }), { ok: true });
  assert.equal((await runNurture(ctx)).sent, 0);
  assert.equal(ctx.mails.length, 1);
  ctx.forward(31 * DAY); await runNurture(ctx);
  assert.equal(await ctx.store.get('leads', sha(E)), null);
});

test('el enlace de confirmación caduca a los 7 días y sirve una sola vez por alta', async () => {
  const ctx = setup(); await subscribe(ctx, { email: E, niche: 'support' });
  const t = token(ctx.mails[0]); ctx.forward(7 * DAY + 1000);
  assert.equal((await confirm(ctx, t)).ok, false);
});

test('tras la baja, el enlace viejo no reactiva: hace falta confirmar otra vez', async () => {
  const ctx = setup(), id = sha(E);
  await subscribe(ctx, { email: E, niche: 'support' }); const old = token(ctx.mails[0]);
  assert.equal((await confirm(ctx, old)).ok, true); assert.equal((await confirm(ctx, old)).ok, true);
  assert.equal((await unsubscribe(ctx, sign(SECRET, 'unsub', { lead: id }))).ok, true);
  assert.equal((await confirm(ctx, old)).ok, false);
  await subscribe(ctx, { email: E, niche: 'support' });
  assert.equal((await ctx.store.get('leads', id)).status, 'unsubscribed');
  assert.equal((await confirm(ctx, token(ctx.mails.at(-1)))).ok, true);
  assert.equal((await ctx.store.get('leads', id)).status, 'active');
});

test('la respuesta no revela si el correo existe y limita los envíos por correo', async () => {
  const ctx = setup(); await join(ctx);
  const known = await subscribe(ctx, { email: E, niche: 'support' }), fresh = await subscribe(ctx, { email: 'new@agency.com', niche: 'support' });
  assert.deepEqual(known, fresh);
  const n = ctx.mails.length;
  for (let i = 0; i < 6; i++) assert.deepEqual(await subscribe(ctx, { email: E, niche: 'support' }), { ok: true });
  assert.ok(ctx.mails.length - n <= 3);
});

test('muestra de 10, luego resumen de 3 distintas; repetir no reenvía; la baja lo para', async () => {
  const ctx = setup(); await ctx.store.put('issues', 'support:2026-W52', issue('support', '2026-W52')); await join(ctx);
  assert.equal((await runNurture(ctx)).sent, 1); assert.equal((await runNurture(ctx)).sent, 0);
  const names = (m) => new Set(m.text.match(/Fake \d+/g));
  const sample = names(ctx.mails.at(-1)); assert.equal(sample.size, 10);
  assert.match(ctx.mails.at(-1).text, /\$249/); assert.ok(ctx.mails.at(-1).unsubscribeUrl);
  await ctx.store.put('issues', `support:${WEEK}`, issue('support', WEEK));
  assert.equal((await runNurture(ctx)).sent, 1); assert.equal((await runNurture(ctx)).sent, 0);
  const digest = names(ctx.mails.at(-1)); assert.equal(digest.size, 3);
  for (const x of digest) assert.ok(!sample.has(x));
  await unsubscribe(ctx, ctx.mails.at(-1).unsubscribeUrl.split('token=')[1]);
  await ctx.store.put('issues', 'support:2027-W01', issue('support', '2027-W01'));
  assert.equal((await runNurture(ctx)).sent, 0);
});

test('la oferta no va a quien ya compra ni cuando no se puede vender', async () => {
  for (const [subs, ok] of [[{ email: E, niche: 'support', status: 'active' }, true], [null, false]]) {
    const ctx = setup({ commerce: { sellable: async () => ({ ok, seatsLeft: 1 }) } });
    await ctx.store.put('issues', `support:${WEEK}`, issue('support', WEEK)); if (subs) await ctx.store.put('subs', 's', subs);
    await join(ctx); await runNurture(ctx);
    assert.doesNotMatch(ctx.mails.at(-1).text, /\$249/);
  }
});

test('publicaciones: sin claves se saltan, una por canal y semana, sin nombres de empresa', async () => {
  const ctx = setup(); await ctx.store.put('issues', `support:${WEEK}`, issue('support', WEEK));
  assert.deepEqual((await postWeekly(ctx, { week: WEEK })).map((r) => r.skipped), ['credentials', 'credentials']);
  Object.assign(ctx.env, { LINKEDIN_TOKEN: 'l', LINKEDIN_ORG: '123', X_API_KEY: 'a', X_API_SECRET: 'b', X_ACCESS_TOKEN: 'c', X_ACCESS_SECRET: 'd' });
  assert.ok((await postWeekly(ctx, { week: WEEK })).every((r) => r.ok && !r.skipped));
  assert.ok((await postWeekly(ctx, { week: WEEK })).every((r) => r.skipped === 'already'));
  assert.equal(ctx.posts.length, 2);
  assert.equal(ctx.posts[0].body.author, 'urn:li:organization:123');
  assert.match(ctx.posts[1].init.headers.authorization, /^OAuth .*oauth_signature="/);
  for (const p of ctx.posts) assert.doesNotMatch(p.init.body, /Fake \d/);
  assert.equal(escapeLittle('a (b) #c_d'), 'a \\(b\\) \\#c\\_d');
  assert.ok(fitX(['x '.repeat(300)], 'https://e.co').split('\n\n')[0].length <= 255);
});

test('un rechazo libera la semana; una respuesta perdida no', async () => {
  const ctx = setup({ fetch: async () => new Response('', { status: 401 }) }); ctx.env.X_TOKEN = 't';
  await ctx.store.put('issues', `support:${WEEK}`, issue('support', WEEK));
  await postWeekly(ctx, { week: WEEK }); assert.equal(await ctx.store.get('sent', `post:x:${WEEK}`), null);
  ctx.fetch = async () => { throw new Error('timeout'); };
  await postWeekly(ctx, { week: WEEK }); assert.ok(await ctx.store.get('sent', `post:x:${WEEK}`));
});

test('anuncios: en pausa, con tope y dentro de los límites de caracteres', async () => {
  const ctx = setup(); for (const n of ['support', 'outbound', 'revops', 'paid-growth', 'security-compliance']) await ctx.store.put('issues', `${n}:${WEEK}`, issue(n, WEEK));
  const { csv, dailyCapUsd } = await adsPlan(ctx);
  assert.equal(dailyCapUsd, 5);
  const [head, first] = csv.split('\r\n').map((l) => l.split(','));
  assert.equal(first[head.indexOf('Campaign status')], 'Paused');
  assert.equal((csv.match(/Responsive search ad/g) ?? []).length, 5);
  assert.match(csv, /utm_source=google/);
});

test('embudo por fuente y decisiones', async () => {
  const ctx = setup();
  for (const [kind, n] of [['view', 210], ['lead', 3]]) for (let i = 0; i < n; i++) await count(ctx, kind, 'support', 'google');
  await count(ctx, 'view', 'support', '<script>');
  for (let i = 0; i < 50; i++) await count(ctx, 'confirmed', 'outbound', 'x');
  await ctx.store.put('subs', 'a', { niche: 'revops', source: 'email', status: 'active' }); await ctx.store.put('subs', 'b', { niche: 'revops', status: 'canceled', refundedAt: 'x' });
  let m = await measure(ctx); const action = (id) => m.decisions.find((d) => d.niche === id).action;
  assert.deepEqual(m.funnel.support.bySource.google, { views: 210, leads: 3, confirmed: 0, checkouts: 0, paid: 0 });
  assert.equal(m.funnel.support.bySource.other.views, 1);
  assert.equal(m.funnel.revops.total.paid, 1);
  assert.deepEqual([action('support'), action('outbound'), action('revops')], ['change-page', 'change-offer', 'continue']);
  ctx.forward(84 * DAY); m = await measure(ctx);
  assert.equal(action('support'), 'stop'); assert.ok(await ctx.store.get('flags', 'stop:support'));
});

test('retirar una empresa exige un correo de su dominio', async () => {
  const ctx = setup(); await ctx.store.put('issues', `support:${WEEK}`, issue('support', WEEK));
  await ctx.store.put('boards', 'ashby:fake3', { ats: 'ashby', slug: 'fake3', site: 'https://fake3.com' });
  assert.equal((await removeCompany(ctx, { email: 'a@gmail.com', site: 'gmail.com' })).error, 'free-mail');
  assert.equal((await removeCompany(ctx, { email: 'a@evil.com', site: 'fake3.com' })).error, 'mismatch');
  assert.equal((await removeCompany(ctx, { email: 'a@3.com', site: 'fake3.com' })).error, 'mismatch');
  assert.equal((await removeCompany(ctx, { email: 'a@fake3.com', site: 'https://www.fake3.com/x' })).ok, true);
  assert.equal(await ctx.store.get('suppressed', 'fake3.com'), null);
  assert.equal((await confirmRemoval(ctx, token(ctx.mails[0]))).ok, true);
  assert.ok(await ctx.store.get('suppressed', 'ashby:fake3'));
  assert.ok(!(await currentIssue(ctx, 'support')).items.some((s) => s.site === 'fake3.com'));
});
test('una baja que llega durante un envío se respeta, y no se insiste más de una vez al mes', async () => {
  const ctx = setup(), id = sha(E); await join(ctx); await ctx.store.put('issues', `support:${WEEK}`, issue('support', WEEK));
  const active = await ctx.store.get('leads', id);
  await unsubscribe(ctx, sign(SECRET, 'unsub', { lead: id }));
  await ctx.store.put('leads', id, active); // el envío en curso pisa la ficha
  assert.equal((await runNurture(ctx)).sent, 0);
  await ctx.store.put('leads', id, { ...active, status: 'unsubscribed' });
  const n = ctx.mails.length, ask = () => subscribe(ctx, { email: E, niche: 'support' });
  await ask(); ctx.forward(2 * DAY); await ask();
  assert.equal(ctx.mails.length, n + 1);
  ctx.forward(31 * DAY); await ask();
  assert.equal(ctx.mails.length, n + 2);
});

test('retirada: un dominio que solo se parece al nombre no retira la empresa, pide revisión', async () => {
  const ctx = setup(), t = (domain) => sign(SECRET, 'removal', { domain });
  await ctx.store.put('boards', 'greenhouse:ScribdInc', { ats: 'greenhouse', slug: 'ScribdInc', company: 'Scribd, Inc.', site: null });
  await ctx.store.put('boards', 'lever:other', { ats: 'lever', slug: 'other', company: 'Other', site: 'other.com' });
  const r = await confirmRemoval(ctx, t('scribd.io'));
  assert.equal(r.matched, 0); assert.equal(r.review, true);
  assert.equal(await ctx.store.get('suppressed', 'greenhouse:ScribdInc'), null);
  assert.deepEqual((await ctx.store.get('flags', 'removal-check:scribd.io')).candidates, ['greenhouse:ScribdInc']);
  assert.deepEqual(await confirmRemoval(ctx, t('other.com')), { ok: true, domain: 'other.com', matched: 1, review: false });
  await ctx.store.del('suppressed', 'lever:other');
  assert.equal((await confirmRemoval(ctx, t('nobody.co.uk'))).matched, 0);
  assert.ok(await ctx.store.get('flags', 'removal-check:nobody.co.uk'));
  assert.equal(await ctx.store.get('suppressed', 'lever:other'), null);
});

test('repetir el mismo correo no gasta el tope común, y altas y retiradas no se bloquean entre sí', async () => {
  const ctx = setup(), used = async (k) => (await ctx.store.list('flags', { prefix: `rl:${k}:` })).length;
  for (let i = 0; i < 30; i++) {
    assert.equal((await subscribe(ctx, { email: E, niche: 'support' })).ok, true);
    assert.equal((await removeCompany(ctx, { email: 'a@fake3.com', site: 'fake3.com' })).ok, true);
  }
  assert.equal(await used('signup-all'), 3); assert.equal(await used('removal-all'), 3);
  for (let i = 0; i < 297; i++) await subscribe(ctx, { email: `u${i}@agency.com`, niche: 'support' });
  assert.equal((await subscribe(ctx, { email: 'last@agency.com', niche: 'support' })).error, 'busy');
  assert.equal((await removeCompany(ctx, { email: 'b@fake4.com', site: 'fake4.com' })).ok, true);
});
