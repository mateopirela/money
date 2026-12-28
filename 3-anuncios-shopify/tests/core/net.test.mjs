import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { once } from 'node:events';
import { safeFetch } from '../../src/core/net.mjs';

const PUBLIC = { address: '93.184.215.14', family: 4 };
process.env.NODE_USE_ENV_PROXY = '';

/** Answers DNS from a list, one entry per lookup; the last one repeats. */
function mockDns(t, answers) {
  const asked = [];
  t.mock.method(dns, 'lookup', (host, opts, cb) => { const a = answers[Math.min(asked.length, answers.length - 1)]; asked.push(host); process.nextTick(cb, null, a); });
  return asked;
}
/** Sends requests to a local server, but only to the address that the request's own lookup handed over. */
async function mockWeb(t, handler) {
  const server = http.createServer(handler).listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const connected = [];
  t.mock.method(https, 'request', (url, opts, cb) => http.request(`http://${url.hostname}:${server.address().port}${url.pathname}`, {
    ...opts, lookup: (host, o, done) => opts.lookup(host, { ...o, all: false }, (e, address) => { if (e) return done(e); connected.push(address); return o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4); }),
  }, cb));
  return connected;
}

test('a name that points inside is refused by the real connection, mixed answers included', async (t) => {
  const asked = mockDns(t, [[{ address: '169.254.169.254', family: 4 }], [PUBLIC, { address: '10.0.0.1', family: 4 }]]);
  await assert.rejects(safeFetch('https://shop.example/'), { code: 'blocked_host' });
  await assert.rejects(safeFetch('https://shop.example/'), { code: 'blocked_host' });
  assert.equal(asked.length, 2);
});

test('DNS rebinding: one lookup per request, and the socket gets the address that was checked', async (t) => {
  const connected = await mockWeb(t, (req, res) => res.end('hello'));
  const asked = mockDns(t, [[PUBLIC], [{ address: '127.0.0.1', family: 4 }]]);
  const r = await safeFetch('https://shop.example/a');
  assert.equal(r.text(), 'hello'); assert.equal(r.ok, true);
  assert.deepEqual(asked, ['shop.example']); assert.deepEqual(connected, [PUBLIC.address]);
  await assert.rejects(safeFetch('https://shop.example/a'), { code: 'blocked_host' }, 'the next request does not reuse the socket');
});

test('redirects are checked again; gzip, headers and limits work without fetch', async (t) => {
  await mockWeb(t, (req, res) => {
    if (req.url === '/go') { res.writeHead(302, { location: '/zip' }); return res.end(); }
    if (req.url === '/inside') { res.writeHead(302, { location: 'https://127.0.0.1/' }); return res.end(); }
    if (req.url === '/bomb') { res.writeHead(200, { 'content-encoding': 'gzip' }); return res.end(zlib.gzipSync(Buffer.alloc(500_000))); }
    if (req.url === '/broken') { res.writeHead(200, { 'content-encoding': 'gzip' }); return res.end('not gzip'); }
    if (req.url === '/slow') return undefined;
    res.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'application/json' }); return res.end(zlib.gzipSync('{"a":1}'));
  });
  mockDns(t, [[PUBLIC]]);
  const r = await safeFetch('https://shop.example/go');
  assert.deepEqual(r.json(), { a: 1 }); assert.equal(r.url, 'https://shop.example/zip'); assert.equal(r.headers.get('content-type'), 'application/json');
  await assert.rejects(safeFetch('https://shop.example/inside'), { code: 'invalid_url' });
  await assert.rejects(safeFetch('https://shop.example/bomb', { maxBytes: 10_000 }), { code: 'response_too_large' });
  await assert.rejects(safeFetch('https://shop.example/broken'));
  await assert.rejects(safeFetch('https://shop.example/slow', { timeoutMs: 100 }), { name: /Abort|Timeout/ });
});
