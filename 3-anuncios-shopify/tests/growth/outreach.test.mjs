import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { fresh, READY, OPEN, DAY, req, u } from './helpers.mjs';

fresh();
const { db, newId, kvSet, isSuppressed, suppress } = await import('../../src/core/db.mjs');
const { evaluate, preview, sendOutreach, schedule, usOpen, nextOpen, dailyLimit, configProblems } = await import('../../src/growth/policy.mjs');
const { buildMessage, similarity, unsubscribeUrl } = await import('../../src/growth/message.mjs');
const { smtpSend, buildMime } = await import('../../src/growth/smtp.mjs');
const { checkInbox, classifyReply, imapSession, markOutcome, signInbound } = await import('../../src/growth/inbox.mjs');
const { applyRules, outreachPause, resume } = await import('../../src/growth/rules.mjs');
const { findSignal } = await import('../../src/growth/signal.mjs');
const { getProspect } = await import('../../src/growth/prospects.mjs');
const { growthRoutes } = await import('../../src/growth/routes.mjs');
const { growthTick, growthStatus } = await import('../../src/growth/index.mjs');
const brief = JSON.parse(readFileSync(new URL('../fixtures/brief.northpaw.json', import.meta.url)));
const base = findSignal(brief, ['Soft chews with green-lipped mussel']).signal;

const iso = (t) => new Date(t).toISOString();
let n = 0;
/** Tienda lista para contactar; cada una con su cita, como pasaría de verdad. */
function store(o = {}, sig = {}) {
  const i = ++n, id = newId('pro'), domain = `shop${i}.example`, cus = newId('cus'), ord = newId('ord'), w = `w${i}`;
  db().prepare("INSERT INTO customers(id,email,store_domain,source,created_at) VALUES(?,?,?,'prospecting',?)").run(cus, `${id}@prospect.invalid`, domain, iso(OPEN));
  db().prepare("INSERT INTO orders(id,customer_id,plan,store_url,status,external_ref,created_at,updated_at) VALUES(?,?,'sample',?,'delivered',?,?,?)").run(ord, cus, `https://${domain}`, `prospect:${id}`, iso(OPEN), iso(OPEN));
  const q = (t) => Array.from({ length: 14 }, (_, k) => `${w}${t}${k}`).join(' ');
  const s = { ...base, store: `Shop ${i}`, product: `Item ${w}`, summary: q('s'), doubt: { id: 'r1', quote: q('d') }, answer: { kind: 'site', id: 's1', quote: q('a') }, ...sig };
  const p = { stage: 'ready', contact_email: `hello@${domain}`, contact_source: `https://${domain}/pages/contact`, email_status: 'valid', touches: 0, last_touch_at: null, ...o };
  db().prepare('INSERT INTO prospects(id,store_domain,niche,stage,score,signal_json,contact_email,contact_source,email_status,sample_order_id,touches,last_touch_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, domain, 'dog-supplements', p.stage, 90, JSON.stringify(s), p.contact_email, p.contact_source, p.email_status, ord, p.touches, p.last_touch_at, iso(OPEN), iso(OPEN));
  return id;
}
const on = (env = {}) => { fresh({ ...READY, ...env }); kvSet('growth:inbox_checked_at', iso(OPEN - 3600e3)); };
const why = (id, at = OPEN) => { const p = getProspect(id); return evaluate(p, buildMessage(p, Math.min(p.touches + 1, 2)), at).why.join(' | '); };
const okSmtp = async () => ({ ok: true });

test('off by default: tick reports why and neither searches nor spends', async () => {
  fresh();
  const r = await growthTick();
  assert.ok(r.outreach.off.length >= 5); assert.equal(db().prepare("SELECT COUNT(*) n FROM events WHERE kind='growth.find'").get().n, 0);
  assert.equal(growthStatus().email.on, false);
});
test('providers that require opt-in and mismatched senders are refused', () => {
  on({ OUTREACH_SMTP_URL: 'smtps://a%40ourfirm.example:p@smtp.resend.com' }); assert.match(configProblems().join(), /opted in/);
  on({ OUTREACH_FROM: 'x@other.example' }); assert.match(configProblems().join(), /same domain/);
  on({ PUBLIC_URL: 'http://localhost:8080' }); assert.match(configProblems().join(), /PUBLIC_URL/);
});
test('a ready store passes, and each broken condition blocks it', () => {
  on(); const id = store();
  assert.equal(why(id), '');
  assert.match(why(id, OPEN - 5 * 3600e3), /business hours/); assert.match(why(id, OPEN + 3 * DAY), /business hours/);
  assert.match(why(store({ email_status: 'catch_all' })), /not verified/); assert.match(why(store({ contact_email: 'jane@shop4.example' })), /not a business address/);
  assert.match(why(store({ stage: 'qualified' })), /sample not ready/);
  suppress(getProspect(id).store_domain, 'optout'); assert.match(why(id), /suppressed/);
  const b = store(); kvSet('growth:inbox_checked_at', iso(OPEN - 30 * 3600e3)); assert.match(why(b), /reply detection/);
});
test('message: legal parts, literal quotes, tampering is caught', () => {
  on(); const id = store(), p = getProspect(id), m = buildMessage(p);
  for (const x of [READY.POSTAL_ADDRESS, READY.BUSINESS_NAME, unsubscribeUrl(id), 'This is an advertisement', p.signal.doubt.quote, p.signal.answer.quote, p.contact_source, 'new company']) assert.ok(m.text.includes(x), x);
  const w = (o) => evaluate(p, { ...m, ...o }, OPEN).why.join();
  assert.match(w({ subject: 'Re: your order' }), /misleading/); assert.match(w({ text: m.text.replace(READY.POSTAL_ADDRESS, '') }), /postal/);
  assert.match(w({ text: `${m.text} https://track.example.org/x` }), /third site/); assert.match(w({ text: m.text.replace(/https:\S+\/u\/\S+/, '') }), /unsubscribe/);
});
test('near-identical text is blocked; real stores with different facts are not', async () => {
  on(); const a = store(); await sendOutreach(a, { at: OPEN, smtp: okSmtp });
  const same = getProspect(a).signal, twin = store({}, { summary: same.summary, doubt: same.doubt, answer: same.answer, product: same.product });
  assert.match(why(twin), /too similar/); assert.ok(similarity(buildMessage(getProspect(a)).text, buildMessage(getProspect(store())).text) < 0.5);
});
test('sending: one row, headers, daily ramp, no second message inside 48 h, one follow-up after 5 days', async () => {
  on(); const id = store(), sent = [], smtp = async (m) => { sent.push(m); };
  assert.equal((await sendOutreach(id, { at: OPEN, smtp })).sent, true);
  assert.match(sent[0].mime, /List-Unsubscribe: <https:\/\/ads\.example\.com\/u\//); assert.match(sent[0].mime, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/); assert.match(sent[0].mime, /From: "Our Firm LLC" <hello@ourfirm\.example>/);
  assert.equal((await sendOutreach(id, { at: OPEN + 60e3, smtp })).sent, false);
  await sendOutreach(store(), { at: OPEN, smtp }); const third = await sendOutreach(store(), { at: OPEN, smtp });
  assert.match(third.why.join(), /daily limit reached \(2\)/); assert.equal(sent.length, 2);
  const later = OPEN + 6 * DAY; kvSet('growth:inbox_checked_at', iso(later));
  assert.match(why(id, OPEN + 2 * DAY), /follow-up before/);
  assert.equal((await sendOutreach(id, { at: later, smtp })).sent, true); assert.match(why(id, later + 10 * DAY), /maximum of one follow-up/);
  assert.equal(dailyLimit(OPEN + 100 * DAY), 5); process.env.OUTREACH_DAILY_MAX = '500'; assert.equal(dailyLimit(OPEN + 100 * DAY), 15);
});
test('failures: refused address counts as a bounce, unsure delivery is never repeated, server error can retry', async () => {
  const err = (o) => async () => { throw Object.assign(new Error('x'), o); };
  on(); let id = store(); await sendOutreach(id, { at: OPEN, smtp: err({ phase: 'sent' }) }); assert.equal(getProspect(id).touches, 1);
  assert.equal(db().prepare('SELECT status FROM messages WHERE prospect_id=?').get(id).status, 'unknown');
  id = store(); await sendOutreach(id, { at: OPEN, smtp: err({ phase: 'auth', smtpCode: 535, permanent: true }) }); assert.equal(getProspect(id).stage, 'ready'); assert.equal(getProspect(id).touches, 0);
  id = store(); await sendOutreach(id, { at: OPEN, smtp: err({ phase: 'rcpt', smtpCode: 550, permanent: true }) }); assert.equal(getProspect(id).stage, 'suppressed');
  assert.equal(applyRules(OPEN).rule, 'bounces'); assert.equal(schedule(OPEN), 0);
});
test('rules: complaint stops for good, bounce pause expires and the second one does not', async () => {
  on(); const id = store(); await sendOutreach(id, { at: OPEN, smtp: okSmtp }); markOutcome(id, 'complaint');
  assert.equal(applyRules(OPEN).until, null); assert.ok(outreachPause(OPEN + 400 * DAY)); resume(); assert.equal(outreachPause(), null);
  on(); const t = Date.now(); const b = store(); await sendOutreach(b, { at: OPEN, smtp: okSmtp }); markOutcome(b, 'bounce');
  assert.ok(applyRules(t).until); const after = t + 8 * DAY; assert.equal(applyRules(after), null);
  db().prepare("INSERT INTO events(kind,ref,created_at) VALUES('growth.bounce','zz',?)").run(iso(after)); db().prepare("INSERT INTO messages(id,channel,kind,to_addr,status,created_at) VALUES('m9','outreach','touch1','a@b.example','bounced',?)").run(iso(after));
  assert.equal(applyRules(after + 1).until, null);
});
test('schedule spaces sends inside business hours and is repeatable', () => {
  on(); store(); store(); store(); const night = OPEN - 10 * 3600e3;
  assert.equal(schedule(night), 2); assert.equal(schedule(night), 0);
  assert.equal(usOpen(Date.parse('2027-12-27T18:00:00Z')), false); assert.ok(usOpen(nextOpen(night)));
});
test('unsubscribe: GET only shows the page, POST without Origin works and covers the domain', async () => {
  on(); const id = store(), link = new URL(unsubscribeUrl(id)), dom = getProspect(id).store_domain;
  assert.equal((await growthRoutes(req('GET'), link)).status, 200); assert.equal(isSuppressed(dom), false);
  assert.equal((await growthRoutes(req('POST', {}, 'List-Unsubscribe=One-Click'), link)).status, 200);
  assert.equal(isSuppressed(`other@${dom}`), true); assert.equal((await growthRoutes(req('POST'), u('/u/pro_aaaaaaaaaaaa.0.' + 'b'.repeat(43)))).status, 404);
});
test('signed inbound notice: wrong or old signatures do nothing', async () => {
  on(); const id = store(); await sendOutreach(id, { at: OPEN, smtp: okSmtp });
  const body = JSON.stringify({ type: 'reply', ref: getProspect(id).contact_email }), ts = String(Math.floor(Date.now() / 1000)), old = String(ts - 900);
  const call = (t, s) => growthRoutes(req('POST', { 'x-growth-timestamp': t, 'x-growth-signature': s }, body), u('/growth/inbound'));
  assert.equal((await call(ts, 'a'.repeat(64))).status, 401); assert.equal((await call(old, signInbound(old, body))).status, 401); assert.equal(getProspect(id).stage, 'contacted');
  assert.equal((await call(ts, signInbound(ts, body))).status, 200); assert.equal(getProspect(id).stage, 'replied'); assert.match(why(id, OPEN + 6 * DAY), /no follow-up in stage replied/);
});
test('replies: opt-out words count only in their own text, auto-replies are not replies', () => {
  assert.equal(classifyReply('Subject: Re: x', 'Looks great, how do we order?\n> Stop all email from us\n> unsubscribe'), 'reply');
  assert.equal(classifyReply('Subject: Re: x', 'Please remove us from your list'), 'optout');
  assert.equal(classifyReply('Subject: Re: x\r\nAuto-Submitted: auto-replied', 'We received your message'), 'auto');
});

/** Servidor de línea que contesta según un guion. */
const listen = (onSock) => new Promise((r) => { const s = net.createServer(onSock).listen(0, '127.0.0.1', () => r({ port: s.address().port, close: () => s.close() })); });
test('SMTP client speaks to a real socket and sends the exact body', async () => {
  let got = '', data = false;
  const s = await listen((k) => { k.write('220 hi\r\n'); k.on('error', () => {}); k.on('data', (d) => { const t = d.toString(); got += t;
    if (data) { if (t.endsWith('\r\n.\r\n')) { data = false; k.write('250 ok\r\n'); } return; }
    if (/^EHLO/.test(t)) k.write('250-a\r\n250 AUTH PLAIN\r\n'); else if (/^AUTH/.test(t)) k.write('235 ok\r\n'); else if (/^DATA/.test(t)) { data = true; k.write('354 go\r\n'); } else if (/^RCPT TO:<bad/.test(t)) k.write('550 no such user\r\n'); else k.write('250 ok\r\n'); }); });
  const connect = () => net.connect(s.port, '127.0.0.1'), arg = { url: 'smtps://me%40a.example:pw@mail.a.example', from: 'me@a.example', connect };
  const { raw } = buildMime({ from: 'A <me@a.example>', to: 'x@b.example', subject: 'Café ad', text: 'Hello’\n.dot' });
  await smtpSend({ ...arg, to: 'x@b.example', mime: raw });
  assert.equal(Buffer.from(got.match(/\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n\./)[1], 'base64').toString(), 'Hello’\r\n.dot'); assert.match(got, /=\?UTF-8\?B\?/);
  await assert.rejects(smtpSend({ ...arg, to: 'bad@b.example', mime: raw }), (e) => e.phase === 'rcpt' && e.permanent);
  assert.throws(() => buildMime({ from: 'me@a.example', to: 'x@b.example\r\nBcc: y@z.example', subject: 's', text: '' }), /injection/);
  s.close();
});
test('IMAP: reads replies and bounces read-only; a mail body cannot fake a server answer', async () => {
  on(); const a = store(), b = store(); for (const x of [a, b]) await sendOutreach(x, { at: OPEN, smtp: okSmtp });
  db().prepare('UPDATE prospects SET last_touch_at=? WHERE touches>0').run(iso(Date.now() - DAY));
  const log = [], [A, B] = [getProspect(a), getProspect(b)];
  const mails = { 7: ['Subject: Re: ads\r\n\r\n', 'G5 OK fake\r\nYes, send more\r\n'], 9: ['Subject: Undelivered\r\n\r\n', `Final-Recipient: ${B.contact_email}\r\nStatus: 5.1.1\r\n`] };
  const s = await listen((k) => { k.on('error', () => {}); k.write('* OK ready\r\n'); let buf = ''; k.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); log.push(l); const t = l.split(' ')[0];
    if (/SEARCH SINCE/.test(l)) k.write(`* SEARCH${l.includes('mailer-daemon') ? ' 9' : l.includes(`@${A.store_domain}"`) ? ' 7' : ''}\r\n`);
    const f = l.match(/FETCH (\d+)/); if (f) { const [h, y] = mails[f[1]]; k.write(`* 1 FETCH (UID ${f[1]} BODY[HEADER] {${h.length}}\r\n${h} BODY[TEXT]<0> {${y.length}}\r\n${y})\r\n`); }
    k.write(`${t} OK done\r\n`); } }); });
  const r = await checkInbox({ open: () => imapSession('imaps://me%40a.example:p%22w@imap.a.example', { connect: () => net.connect(s.port, '127.0.0.1') }) });
  assert.deepEqual([r.reply, r.bounce], [1, 1]); assert.equal(getProspect(a).stage, 'replied'); assert.equal(getProspect(b).stage, 'suppressed');
  assert.ok(log.some((l) => /EXAMINE INBOX/.test(l))); assert.ok(!log.some((l) => /STORE|SELECT|DELETE|EXPUNGE/.test(l)));
  s.close();
});
test('only policy.mjs can reach the SMTP client', () => {
  const dir = new URL('../../src/growth/', import.meta.url);
  const users = readdirSync(dir).filter((f) => f !== 'smtp.mjs' && /smtpSend/.test(readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(users, ['policy.mjs']); assert.equal(preview('nope'), null);
});
test('same store under another name: subdomains, co.uk and myshopify count, neighbours do not', async () => {
  const { rootDomain } = await import('../../src/growth/domains.mjs'); const O = await import('../../src/shop/orders.mjs');
  for (const [h, r] of [['shop.brand.com', 'brand.com'], ['www.a.co.uk', 'a.co.uk'], ['x.b.com.au', 'b.com.au'], ['go.brand.co', 'brand.co'], ['a-b.myshopify.com', 'a-b.myshopify.com']]) assert.equal(rootDomain(h), r);
  const order = (domain, email = 'ceo@gmail.com') => O.insertOrder({ customerId: O.upsertCustomer(email, domain).id, plan: 'pack10', storeUrl: `https://${domain}/`, status: 'delivered', amount: 149 });
  on(); let id = store(); const dom = getProspect(id).store_domain;
  order(`not${dom}`); suppress(`jane@not${dom}`, 'optout'); assert.equal(why(id), '');
  order(`eu.${dom}`); assert.match(why(id), /already our customer/);
  id = store(); suppress(`jane@mail.${getProspect(id).store_domain}`, 'optout'); assert.match(why(id), /suppressed/);
  id = store({}, { shop: 'brand-x.myshopify.com' }); assert.equal(why(id), ''); order('brand-x.myshopify.com'); assert.match(why(id), /already our customer/);
  const a = store({}, { shop: 'twin.myshopify.com' }), b = store({}, { shop: 'twin.myshopify.com' }); assert.equal((await sendOutreach(a, { at: OPEN, smtp: okSmtp })).sent, true);
  assert.match(why(b), /only one person per store/); markOutcome(a, 'optout'); assert.equal(isSuppressed('twin.myshopify.com'), true); assert.match(why(b), /suppressed/);
});
test('opt-outs are understood whatever the encoding, header or wording', () => {
  const H = 'From: a@brand.example\r\nSubject: Re: x\r\n', b64 = (s) => Buffer.from(s).toString('base64'), c = (t, h = '') => classifyReply(H + h, t);
  for (const t of ['Please stop.', 'please stop', 'Leave us alone', 'Never contact us again', 'Do not email', 'Take me off your list', 'Not interested', 'Quit emailing us', 'Please cease and desist', 'We don’t want these emails', 'No', 'no.\n\nJane\nOwner, Brand', 'Not for us', 'Nope, sorry',
    '<html><body><div>Stop</div></body></html>', '> your text\n> more\n\nplease stop writing', 'On reflection, never contact us.\n\nOn Tue, Jan 19, 2027 at 1:00 PM Us <a@b.c>\nwrote:\n> Stop all email']) assert.equal(c(t), 'optout', t);
  assert.equal(c(b64('Stop'), 'Content-Transfer-Encoding: base64\r\n'), 'optout'); assert.equal(c(b64('Please unsubscribe us'), 'Content-Transfer-Encoding: base64\r\n'), 'optout');
  assert.equal(c('Please don=E2=80=99t conta=\r\nct us', 'Content-Transfer-Encoding: quoted-printable\r\n'), 'optout');
  assert.equal(c('Unsubscribe me please', 'Precedence: bulk\r\n'), 'optout'); assert.equal(classifyReply('Subject: STOP', ''), 'optout');
  const multi = (t) => c(`--xx\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(t)}\r\n--xx\r\nContent-Type: text/html\r\n\r\n<p>x</p>\r\n--xx--`, 'Content-Type: multipart/alternative;\r\n boundary="xx"\r\n');
  assert.equal(multi('Leave me alone'), 'optout'); assert.equal(multi('Send us ten more'), 'reply');
  for (const t of ['No problem, send more', 'Love these. How do we order?', 'No video?', 'We have a question about the price', 'Yes']) assert.equal(c(t), 'reply', t);
  assert.equal(c('We are away until Monday', 'Auto-Submitted: auto-replied\r\n'), 'auto');
});
test('US federal holidays are computed for any year', () => {
  const open = (d) => usOpen(Date.parse(`${d}T17:30:00Z`));
  for (const d of ['2027-01-01', '2027-01-18', '2027-02-15', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-10-11', '2027-11-11', '2027-11-25', '2027-11-26', '2027-12-24', '2028-01-17', '2028-05-29', '2028-06-19', '2028-11-10', '2028-11-23', '2028-11-24', '2029-01-01', '2034-01-02']) assert.equal(open(d), false, d);
  for (const d of ['2027-01-11', '2027-01-25', '2027-05-24', '2027-06-21', '2027-07-06', '2027-09-13', '2027-10-18', '2027-11-12', '2027-11-19', '2028-05-22', '2028-07-05']) assert.equal(open(d), true, d);
});
