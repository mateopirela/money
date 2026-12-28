// Mailer contra servidores falsos en 127.0.0.1, supresión y cliente del modelo. Sin red externa.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCtx } from './helpers.mjs';
import { createMailer, parseRaw } from '../src/mail/mailer.mjs';
import { createLlm, validate } from '../src/mail/llm.mjs';
import { classify } from '../src/mail/classify.mjs';
import { suppress, isSuppressed, unsubscribeToken, verifyUnsubscribeToken } from '../src/mail/suppress.mjs';

let pair = null;
const dir = mkdtempSync(join(tmpdir(), 'mailtest-'));
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  pair = { key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) };
} catch { /* sin openssl se saltan */ } finally { rmSync(dir, { recursive: true, force: true }); }
const skip = pair ? false : 'falta openssl';

function serve(make, onLine, greeting) {
  const sockets = new Set();
  const server = make((s) => {
    sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {});
    let buf = ''; const state = {};
    s.write(greeting);
    s.on('data', (d) => { buf += d.toString('latin1'); let i; while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); onLine(s, l, state); } });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ port: server.address().port, close: () => { for (const s of sockets) s.destroy(); server.close(); } })));
}
const smtpLine = (got) => (s, l, st) => {
  if (st.data) { if (l === '.') { st.data = false; got.push(st.body); s.write('250 2.0.0 ok\r\n'); } else st.body += `${l}\r\n`; return; }
  const cmd = l.split(' ')[0].toUpperCase();
  got.commands?.push(cmd);
  if (cmd === 'EHLO') s.write(`250-fake\r\n250 AUTH PLAIN\r\n`);
  else if (cmd === 'STARTTLS') s.write('502 5.5.1 no\r\n');
  else if (cmd === 'AUTH') s.write('235 2.7.0 ok\r\n');
  else if (cmd === 'RCPT' && /reject/.test(l)) s.write('550 5.1.1 no such user\r\n');
  else if (cmd === 'DATA') { st.data = true; st.body = ''; s.write('354 go\r\n'); }
  else s.write('250 2.0.0 ok\r\n');
};
const config = (env) => makeCtx({ env }).ctx.config;

test('SMTP con TLS: envía con cabeceras; el rechazo del destinatario consta como no enviado', { skip }, async () => {
  const got = [];
  const srv = await serve((h) => tls.createServer(pair, h), smtpLine(got), '220 fake ESMTP\r\n');
  const mailer = createMailer(config({ SMTP_URL: `smtps://u%40x:p@localhost:${srv.port}` }), { tls: { ca: pair.cert } });
  try {
    const r = await mailer.send({ to: 'a@b.example', subject: 'Hi\r\nBcc: evil@x.example', text: 'hello', html: '<p>hello</p>', messageId: '<fixed@mail.example>', inReplyTo: '<q@x>', headers: { 'Auto-Submitted': 'auto-replied' } });
    assert.equal(r.messageId, '<fixed@mail.example>');
    assert.match(got[0], /^Message-ID: <fixed@mail\.example>/mi);
    assert.match(got[0], /^In-Reply-To: <q@x>/mi);
    assert.match(got[0], /^Auto-Submitted: auto-replied/mi);
    assert.match(got[0], /^From: "?Sam Test"? <sam@mail\.example>/mi);
    assert.doesNotMatch(got[0], /^Bcc:/mi);
    await assert.rejects(mailer.send({ to: 'reject@b.example', subject: 's', text: 't' }), (e) => e.notSent && e.permanent);
  } finally { mailer.close(); srv.close(); }
});

test('SMTP sin TLS o con certificado ajeno: no se envía ni la contraseña', { skip }, async () => {
  const got = Object.assign([], { commands: [] });
  const plain = await serve((h) => net.createServer(h), smtpLine(got), '220 fake ESMTP\r\n');
  const secure = await serve((h) => tls.createServer(pair, h), smtpLine(got), '220 fake ESMTP\r\n');
  const a = createMailer(config({ SMTP_URL: `smtp://u:p@localhost:${plain.port}` }));
  const b = createMailer(config({ SMTP_URL: `smtps://u:p@localhost:${secure.port}?tls.rejectUnauthorized=false` }));
  try {
    await assert.rejects(a.send({ to: 'a@b.example', subject: 's', text: 't' }));
    await assert.rejects(b.send({ to: 'a@b.example', subject: 's', text: 't' }));
    assert.ok(!got.commands.includes('AUTH') && !got.commands.includes('MAIL'));
    assert.equal(got.length, 0);
  } finally { a.close(); b.close(); plain.close(); secure.close(); }
  assert.throws(() => createMailer(config({ SMTP_URL: 'http://x' })));
  assert.equal(createMailer(config({})), null);
});

test('IMAP con TLS: lee lo no visto y marca por UID', { skip }, async () => {
  const raw = 'From: Dana <dana@x.example>\r\nTo: sam@mail.example\r\nSubject: Re: hi\r\nMessage-ID: <m1@x>\r\nIn-Reply-To: <o@x>\r\nReferences: <o0@x> <o@x>\r\nPrecedence: bulk\r\n\r\nHello there\r\n';
  const stored = [];
  const line = (s, l) => {
    const [tag, ...rest] = l.split(' '); const c = rest.join(' ').toUpperCase();
    const ok = (t = 'done') => s.write(`${tag} OK ${t}\r\n`);
    if (c.startsWith('CAPABILITY')) { s.write('* CAPABILITY IMAP4rev1\r\n'); return ok(); }
    if (c.startsWith('SELECT')) { s.write('* FLAGS (\\Seen)\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 1] ok\r\n* OK [UIDNEXT 8] ok\r\n'); return ok('[READ-WRITE] done'); }
    if (c.startsWith('LIST') || c.startsWith('LSUB')) { s.write('* LIST () "/" "INBOX"\r\n'); return ok(); }
    if (c.startsWith('UID SEARCH')) { s.write('* SEARCH 7\r\n'); return ok(); }
    if (c.startsWith('UID FETCH')) { s.write(`* 1 FETCH (UID 7 INTERNALDATE "12-Jan-2027 15:00:00 +0000" BODY[]<0> {${raw.length}}\r\n${raw})\r\n`); return ok(); }
    if (c.startsWith('UID STORE')) { stored.push(c); return ok(); }
    if (c.startsWith('LOGOUT')) { s.write('* BYE\r\n'); ok(); return s.end(); }
    return ok();
  };
  const srv = await serve((h) => tls.createServer(pair, h), line, '* OK [CAPABILITY IMAP4rev1] ready\r\n');
  const mailer = createMailer(config({ SMTP_URL: 'smtps://u:p@localhost:1', IMAP_URL: `imaps://u:p@localhost:${srv.port}` }), { tls: { ca: pair.cert } });
  try {
    const [m, ...others] = await mailer.fetchNew();
    assert.equal(others.length, 0);
    assert.deepEqual([m.messageId, m.inReplyTo, m.references, m.uid, m.headers.precedence, m.text.trim()], ['<m1@x>', '<o@x>', ['<o0@x>', '<o@x>'], 7, 'bulk', 'Hello there']);
    await mailer.markSeen(7);
    assert.match(stored[0], /UID STORE 7 \+FLAGS.*\\SEEN/);
  } finally { mailer.close(); srv.close(); }
});

test('rebote real en bruto: destinatario, código y mensaje original', async () => {
  const raw = ['From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>', 'To: sam@mail.example', 'Subject: Delivery Status Notification (Failure)', 'Message-ID: <d@google>', 'Auto-Submitted: auto-replied', 'Return-Path: <>',
    'Content-Type: multipart/report; boundary="B"; report-type=delivery-status', '', '--B', 'Content-Type: text/plain', '', 'Address not found. To unsubscribe, see below.', '--B', 'Content-Type: message/delivery-status', '',
    'Reporting-MTA: dns; googlemail.com', '', 'Final-Recipient: rfc822; dana@x.example', 'Action: failed', 'Status: 5.1.1', '', '--B', 'Content-Type: message/rfc822', '', 'Message-ID: <first@mail.example>', 'Subject: hi', '', 'body', '--B--', ''].join('\r\n');
  const m = await parseRaw(Buffer.from(raw), 1);
  assert.equal(m.originalMessageId, '<first@mail.example>');
  const c = await classify(makeCtx().ctx, m);
  assert.equal(c.intent, 'bounce_hard');
  assert.deepEqual(c.dsn.recipients, ['dana@x.example']);
});

test('supresión: normaliza, cubre dominios y el enlace no enseña el correo ni se falsifica', () => {
  const { ctx } = makeCtx();
  suppress(ctx, ' "Ana" <Ana+web@Clinic.Example> ', 'not_interested');
  suppress(ctx, '@Other.example', 'unsubscribe');
  for (const e of ['ana@clinic.example', 'ANA+x@clinic.example', 'x@other.example', 'x@mail.other.example', 'basura']) assert.ok(isSuppressed(ctx, e), e);
  for (const e of ['bob@clinic.example', 'x@another.example', 'x@notother.example']) assert.ok(!isSuppressed(ctx, e), e);
  const token = unsubscribeToken(ctx, 'Ana@Clinic.example');
  assert.equal(verifyUnsubscribeToken(ctx, token), 'ana@clinic.example');
  assert.equal(token, unsubscribeToken(ctx, 'ana@clinic.example'));
  assert.ok(!Buffer.from(token, 'base64url').toString('latin1').includes('clinic'));
  const flipped = token.slice(0, 20) + (token[20] === 'A' ? 'B' : 'A') + token.slice(21);
  for (const bad of [flipped, token.slice(0, -4), '', null, 'x'.repeat(5000), {}]) assert.equal(verifyUnsubscribeToken(ctx, bad), null);
  const other = makeCtx({ env: { ENCRYPTION_KEY: '11'.repeat(32) } }).ctx;
  assert.equal(verifyUnsubscribeToken(other, token), null);
  assert.throws(() => unsubscribeToken(makeCtx({ env: { ENCRYPTION_KEY: '' } }).ctx, 'a@b.example'));
});

test('modelo: petición, reintento, esquema y rechazo', async () => {
  const schema = { type: 'object', additionalProperties: false, required: ['a'], properties: { a: { type: 'string', enum: ['x', 'y'] } } };
  const reply = (text, stop_reason = 'end_turn') => ({ stop_reason, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }] });
  const make = (...replies) => { const seen = []; return { seen, llm: createLlm(config({}), { client: { beta: { messages: { create: async (r, o) => { seen.push([r, o]); return replies.shift(); } } } } }) }; };
  const good = make(reply('{"a":"z"}'), reply('{"a":"x"}'));
  assert.deepEqual(await good.llm.json({ system: 's', prompt: 'p', schema, maxTokens: 50 }), { a: 'x' });
  const [req, opts] = good.seen[0];
  assert.equal(good.seen.length, 2);
  assert.equal(req.model, 'claude-opus-5-6');
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.ok(req.max_tokens >= 4000 && opts.timeout > 0 && !('temperature' in req) && !('tools' in req));
  await assert.rejects(make(reply('', 'refusal')).llm.json({ system: 's', prompt: 'p', schema }), { reason: 'refusal' });
  await assert.rejects(make(reply('{', 'schema_enforcement_failed'), reply('{', 'max_tokens')).llm.json({ system: 's', prompt: 'p', schema }), { reason: 'max_tokens' });
  assert.equal(createLlm(config({})), null);
  assert.ok(createLlm(config({ ANTHROPIC_API_KEY: 'sk-test' })));
  assert.equal(validate({ type: 'object', properties: { n: { type: 'number', maximum: 1 } }, additionalProperties: false }, { n: 2, z: 1 }).length, 2);
});
