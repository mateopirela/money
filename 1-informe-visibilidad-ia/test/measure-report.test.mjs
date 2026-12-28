import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx, seedStudy } from './helpers.mjs';
import { insert, get, update } from '../src/db.mjs';
import { isPublicIp, safeFetch, assertPublicUrl } from '../src/measure/safefetch.mjs';
import { parseRobots, robotsAllows, parsePage } from '../src/measure/site.mjs';
import { auditSite } from '../src/measure/audit.mjs';
import { buildReport, renderReport } from '../src/measure/report.mjs';
import { proposeFixes, applyFix, saveConnection, loadConnection, parseHours, unsupportedClaims } from '../src/measure/fixes.mjs';

const HOME = `<title>Harbor Implant Center</title>${['about', 'team', 'contact', 'blog', 'reviews'].map((x) => `<a href="/${x}">${x}</a>`).join('')}
<h1>Harbor Implant Center</h1><p>${'We are a friendly office that welcomes new people from all over. '.repeat(14)}</p><p>Call (813) 555-0177</p><p>We offer monthly payment plans for people who want to spread the cost.</p>`;
function setup({ pages = {}, ...rest } = {}) {
  const t = makeCtx({ treg: { 'treg.web.extract': () => ({ output: { markdown: '' } }) }, ...rest });
  const seen = [];
  t.ctx.lookup = async (h) => [{ address: h.startsWith('interno') ? '10.0.0.5' : '93.184.216.34' }];
  const map = { 'https://harborimplant.example/': HOME, 'https://harborimplant.example/robots.txt': 'User-agent: OAI-SearchBot\nDisallow: /', ...pages };
  t.ctx.fetch = async (url, o = {}) => { seen.push({ url, ...o }); const v = map[url]; return typeof v === 'function' ? v(o) : new Response(v ?? 'nada', { status: v == null ? 404 : 200 }); };
  return { ...t, seen, map };
}

test('guarda SSRF: IP internas, puertos, redirecciones y tamaño', async () => {
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '192.168.0.1', '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1', '64:ff9b::7f00:1', '2002:7f00:1::']) assert.equal(isPublicIp(ip), false, ip);
  assert.ok(isPublicIp('93.184.216.34') && isPublicIp('2606:4700::1111'));
  const { ctx, seen, map } = setup();
  for (const u of ['file:///etc/passwd', 'http://localhost/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.1/', 'https://a.example:8080/', 'https://u:p@a.example/', 'https://interno.example/', 'http://[::1]/']) await assert.rejects(safeFetch(ctx, u), { name: 'BlockedUrl' }, u);
  assert.equal(seen.length, 0);
  map['https://salta.example/'] = () => new Response(null, { status: 302, headers: { location: 'http://interno.example/' } });
  await assert.rejects(safeFetch(ctx, 'https://salta.example/'), { name: 'BlockedUrl' });
  assert.equal(seen.length, 1);
  map['https://grande.example/'] = 'x'.repeat(5000);
  assert.equal((await safeFetch(ctx, 'https://grande.example/', { maxBytes: 1000 })).text.length, 1000);
  await assert.rejects(assertPublicUrl(ctx, 'http://a.example', { httpsOnly: true }), /https/);
});

test('robots.txt: grupo propio, comodín y regla más larga', () => {
  const g = parseRobots('User-agent: *\nDisallow: /private\n\nUser-agent: GPTBot\nUser-agent: CCBot\nDisallow: / # no\nAllow: /open');
  assert.equal(robotsAllows(g, 'OAI-SearchBot').allowed, true);
  assert.equal(robotsAllows(g, 'GPTBot').allowed, false);
  assert.equal(robotsAllows(g, 'GPTBot', '/open/x').allowed, true);
  assert.equal(robotsAllows(parseRobots('User-agent: *\nDisallow:'), 'GPTBot').allowed, true);
});

test('el HTML hostil no cuelga el proceso', () => {
  const t = Date.now();
  for (const x of ['<script', '<', '<!--', '<a href=x>', '<meta ']) parsePage(x.repeat(100_000), 'https://a.example/');
  assert.ok(Date.now() - t < 3000);
});

test('auditoría: cada hallazgo con prueba, y nada inventado si la web no se lee', async () => {
  const { ctx, map } = setup({ pages: { 'https://lista.example/top': `<h1>Top 10</h1>${'<p>Palmetto is one of them and there are more.</p>'.repeat(40)}` } });
  const { studyId, ids } = seedStudy(ctx);
  ctx.db.prepare('UPDATE probes SET sources_json=?').run(JSON.stringify([{ url: 'https://lista.example/top', label: 'Top 10 implant dentists' }, { url: 'https://www.zocdoc.com/x', label: 'Dr. Q' }]));
  const b = get(ctx.db, 'SELECT * FROM businesses WHERE id=?', ids[0]);
  const a = await auditSite(ctx, b, { customer: 'house', studyId });
  const by = Object.fromEntries(a.findings.map((f) => [f.id, f]));
  assert.match(by.robots_oai_searchbot.evidence, /Disallow: \//);
  assert.match(by.phone_mismatch.evidence, /555-0177/);
  assert.match(by.cited_sources_absent.evidence, /lista\.example was cited in 20 of 20/);
  for (const id of ['no_local_schema', 'no_service_page', 'no_faq']) assert.ok(by[id]?.evidence, id);
  assert.equal(a.facts.cited.find((c) => c.name === 'Zocdoc').present, null);
  assert.ok(!JSON.stringify(a).match(/guarantee/i));
  delete map['https://harborimplant.example/'];
  const down = await auditSite(ctx, b, { customer: 'house', studyId });
  assert.deepEqual(down.findings.map((f) => f.id), ['cited_sources_absent']);
  assert.match(down.facts.notes[0], /could not read/);
});

test('informe: datos documentados, idempotente, escapado y sin recursos externos', async () => {
  const { ctx } = setup();
  const { studyId, ids } = seedStudy(ctx, { text: (n) => `1. **Palmetto Periodontics & Implant Dentistry**\n\n<img src=x onerror=alert(1)> great <script>alert(2)</script>${n === 0 ? '\n2. Harbor Implant Center' : ''}` });
  update(ctx.db, 'businesses', ids[1], { name: 'Palmetto Periodontics & Implant Dentistry' });
  for (const kind of ['sample', 'full', 'monthly']) {
    const r = await buildReport(ctx, { businessId: ids[0], studyId, kind });
    assert.equal((await buildReport(ctx, { businessId: ids[0], studyId, kind })).id, r.id);
    const d = JSON.parse(r.data_json);
    assert.deepEqual([d.version, d.answers, d.presence.mentioned, d.presence.total, d.rivals[0].mentioned], [1, 20, 1, 20, 20]);
    const html = renderReport(ctx, r);
    assert.ok(!/<script|<img|onerror=alert\(1\)>/i.test(html));
    assert.ok(!/<[^>]*\s(?:src|srcset)=|@import|url\(|<link/i.test(html));
    assert.equal(/action="https:\/\/app\.example\/checkout"/.test(html), kind === 'sample');
    if (kind === 'sample') assert.ok(html.includes(`name="report" value="${r.token}"`) && html.includes('name="kind" value="report"'));
    const own = renderReport(ctx, r, { brand: { name: 'Agency <X>', color: '#123456', logo: 'https://evil.example/x.png' } });
    assert.ok(own.includes('Agency &lt;X&gt;') && own.includes('--you:#123456') && !own.includes('evil.example') && !own.includes('Test Brand') && !own.includes('help@mail.example'));
    assert.ok(renderReport(ctx, r, { brand: { name: 'A', color: '#ffff00;}</style>' } }).includes('--you:#0a6b52'));
  }
});

test('con pocas respuestas no hay informe', async () => {
  const { ctx } = setup();
  const { studyId, ids } = seedStudy(ctx);
  ctx.db.prepare("UPDATE probes SET status='failed' WHERE id<=6").run();
  await assert.rejects(buildReport(ctx, { businessId: ids[0], studyId, kind: 'full' }), { code: 'not_enough_answers' });
});

test('comparación mensual: intervalos que se tocan no son un cambio', async () => {
  const { ctx } = setup();
  const { studyId, ids } = seedStudy(ctx);
  await buildReport(ctx, { businessId: ids[0], studyId, kind: 'full' });
  const next = async (every) => {
    const s = seedStudy(ctx, { ids, text: (n) => (n % every === 0 ? 'Harbor Implant Center is one option.' : 'Nobody comes to mind here.') });
    const r = await buildReport(ctx, { businessId: ids[0], studyId: s.studyId, kind: 'monthly' });
    return { d: JSON.parse(r.data_json), html: renderReport(ctx, r) };
  };
  const same = await next(5);
  assert.equal(same.d.previous.change, 'no_clear_change'); assert.match(same.html, /No clear change/);
  const up = await next(1);
  assert.equal(up.d.previous.change, 'up'); assert.match(up.html, /named more often/);
});

async function withFixes(opts) {
  const t = setup(opts);
  const { studyId, ids } = seedStudy(t.ctx);
  const customer = insert(t.ctx.db, 'customers', { email: 'a@b.example', plan: 'monthly', status: 'active', access_token: 't', created_at: 'x' });
  update(t.ctx.db, 'businesses', ids[0], { raw_json: JSON.stringify({ category: 'Dental implants provider', street: '1 Main St', postal_code: '33602', hours: { Monday: '8 AM–4 PM', Tuesday: '9–5 PM', Wednesday: 'Closed', Thursday: 'Closed', Friday: 'Closed', Saturday: 'Closed', Sunday: 'Closed' } }) });
  const r = await buildReport(t.ctx, { businessId: ids[0], studyId, kind: 'full', customerId: customer });
  return { ...t, customer, report: r, fixes: await proposeFixes(t.ctx, r.id) };
}

test('arreglos con plantilla: solo hechos conocidos', async () => {
  const { ctx, fixes, report } = await withFixes();
  const by = Object.fromEntries(fixes.map((f) => [f.kind, JSON.parse(f.content_json)]));
  assert.deepEqual(Object.keys(by).sort(), ['faq', 'gbp', 'jsonld', 'review_request', 'robots']);
  const ld = JSON.parse(by.jsonld.text.replace(/<\/?script[^>]*>/g, ''));
  assert.equal(ld['@type'], 'Dentist'); assert.equal(ld.address.postalCode, '33602');
  assert.deepEqual(ld.openingHoursSpecification.map((h) => [h.opens, h.closes]), [['08:00', '16:00'], ['09:00', '17:00']]);
  assert.ok(!ld.aggregateRating);
  assert.match(by.faq.text, /We offer monthly payment plans for people/);
  assert.ok(by.gbp.text.length <= 750);
  assert.equal((await proposeFixes(ctx, report.id)).length, fixes.length);
  assert.ok(renderReport(ctx, report).includes('Ready to copy'));
  assert.equal(parseHours({ Monday: 'call us' }), null);
});

test('lo que añade el modelo sin respaldo se descarta', async () => {
  const llm = { json: async () => ({ profile: 'Harbor Implant Center is the best award-winning clinic in Tampa with 5000 happy patients and more.', faq: [{ q: 'Do you offer dental implants in Tampa?', a: 'Yes, painless ones for $999.' }] }) };
  const { fixes } = await withFixes({ llm });
  assert.ok(!/best|award|5000|painless|999/.test(JSON.stringify(fixes.filter((f) => ['faq', 'gbp'].includes(f.kind)))));
  assert.deepEqual(unsupportedClaims('We are open Monday.', 'We are open'), []);
  assert.ok(unsupportedClaims('Dr. Pereira is board-certified.', 'We are open').length >= 2);
});

test('credenciales cifradas y solo por https', async () => {
  const { ctx, customer } = await withFixes();
  await assert.rejects(saveConnection(ctx, customer, { type: 'wordpress', url: 'http://site.example', username: 'u', appPassword: 'secreto-1' }), /https/);
  await assert.rejects(saveConnection(ctx, customer, { type: 'wordpress', url: 'https://interno.example', username: 'u', appPassword: 'secreto-1' }), { name: 'BlockedUrl' });
  const r = await saveConnection(ctx, customer, { type: 'wordpress', url: 'site.example/wp-admin/', username: 'u', appPassword: 'secreto-1' });
  assert.equal(r.url, 'https://site.example');
  assert.ok(!get(ctx.db, "SELECT value FROM settings WHERE key LIKE 'connection:%'").value.includes('secreto'));
  assert.equal(loadConnection(ctx, customer).password, 'secreto-1');
  ctx.db.prepare("UPDATE settings SET key='connection:99' WHERE key LIKE 'connection:%'").run();
  assert.throws(() => loadConnection(ctx, 99));
});

/** WordPress mínimo en memoria. */
function wordpress(map, pages, { fail } = {}) {
  const api = 'https://site.example/wp-json/wp/v2/pages';
  const json = (v, status = 200) => new Response(JSON.stringify(v), { status });
  const state = { fail };
  const proxy = new Proxy(map, { get: (m, k) => {
    if (!String(k).startsWith(api)) return m[k];
    return (o) => {
      if (state.fail) return new Response('x', { status: state.fail });
      const id = Number(String(k).match(/pages\/(\d+)/)?.[1]);
      if (o.method === 'POST') {
        const b = JSON.parse(o.body), p = pages.find((x) => x.id === id) || { id: pages.length + 1, status: 'publish', link: 'https://site.example/questions-and-answers/' };
        p.content = { raw: b.content }; if (!pages.includes(p)) pages.push(p);
        return json(p, id ? 200 : 201);
      }
      if (id) return pages[id - 1] ? json(pages[id - 1]) : json({}, 404);
      return json(pages);
    };
  } });
  return { proxy, state };
}

test('applyFix: solo aprobados, idempotente y respeta lo que edite el cliente', async () => {
  const { ctx, customer, fixes, map } = await withFixes();
  await saveConnection(ctx, customer, { type: 'wordpress', url: 'https://site.example', username: 'u', appPassword: 'p' });
  const pages = [];
  const { proxy, state } = wordpress(map, pages);
  ctx.fetch = async (url, o = {}) => { const v = proxy[url]; return typeof v === 'function' ? v(o) : new Response(v ?? 'x', { status: v == null ? 404 : 200 }); };
  const faq = fixes.find((f) => f.kind === 'faq');
  await assert.rejects(applyFix(ctx, faq.id), { code: 'not_approved' });
  assert.equal(pages.length, 0);
  update(ctx.db, 'fixes', faq.id, { status: 'approved' });
  state.fail = 503;
  await assert.rejects(applyFix(ctx, faq.id), /503/);
  assert.equal(get(ctx.db, 'SELECT status FROM fixes WHERE id=?', faq.id).status, 'approved');
  state.fail = 0;
  const [a, b] = await Promise.all([applyFix(ctx, faq.id), applyFix(ctx, faq.id)]);
  assert.equal(a.status, 'applied'); assert.equal(b.status, 'applied'); assert.equal(pages.length, 1);
  assert.equal(JSON.parse(a.result_json).action, 'created');
  // Corte antes de anotar la página: la marca evita el duplicado.
  ctx.db.prepare("DELETE FROM settings WHERE key LIKE 'wp_faq%'").run();
  update(ctx.db, 'fixes', faq.id, { status: 'approved' });
  assert.equal(JSON.parse((await applyFix(ctx, faq.id)).result_json).action, 'updated');
  assert.equal(pages.length, 1);
  pages[0].content.raw = 'edited by the client';
  update(ctx.db, 'fixes', faq.id, { status: 'approved' });
  const m = await applyFix(ctx, faq.id);
  assert.equal(m.status, 'manual'); assert.equal(pages[0].content.raw, 'edited by the client');
  const ld = fixes.find((f) => f.kind === 'jsonld');
  update(ctx.db, 'fixes', ld.id, { status: 'approved' });
  const done = await applyFix(ctx, ld.id);
  assert.equal(done.status, 'manual'); assert.ok(JSON.parse(done.result_json).instructions.length);
});
