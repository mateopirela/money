import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh, req, u, DAY } from './helpers.mjs';

fresh({ MAIL_DRY_RUN: 'true' });
const { db, kvSet } = await import('../../src/core/db.mjs');
const P = await import('../../src/growth/partners.mjs');
const { growthRoutes } = await import('../../src/growth/routes.mjs');
let n = 0;
const customer = (source, email = `buyer${++n}@store${n}.example`, domain = email.split('@')[1]) => { const id = `cus_${++n}`; db().prepare('INSERT INTO customers(id,email,store_domain,source,created_at) VALUES(?,?,?,?,?)').run(id, email, domain, source, new Date().toISOString()); return id; };
const order = (cid, usd, { at = new Date(), status = 'paid' } = {}) => { const id = `ord_${++n}`; db().prepare("INSERT INTO orders(id,customer_id,plan,store_url,status,amount_usd,created_at,updated_at) VALUES(?,?,'pack10','https://x.example',?,?,?,?)").run(id, cid, status, usd, at.toISOString(), at.toISOString()); return { id }; };
const post = (f, h = {}) => growthRoutes(req('POST', { origin: 'https://ads.example.com', ...h }, new URLSearchParams(f).toString()), u('/partners'));
const form = { name: 'Agency', email: 'me@agency.example', website: 'agency.example', terms: 'yes' };
const partner = () => db().prepare("SELECT * FROM growth_partners WHERE email='me@agency.example'").get();

test('sign-up needs terms, same origin and a confirmed email before the link works', async () => {
  assert.equal((await post(form, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ ...form, terms: '' })).status, 400);
  assert.equal((await post(form)).status, 200);
  const p = partner();
  assert.equal(p.status, 'pending');
  assert.equal((await growthRoutes(req('GET'), u(`/r/${p.code}`))).headers.location, '/');
  const mail = JSON.parse(db().prepare("SELECT body FROM messages WHERE kind='partner'").get().body).text;
  const page = await growthRoutes(req('GET'), new URL(mail.match(/https:\S+/)[0]));
  assert.equal(page.status, 200); assert.match(page.body, new RegExp(`/r/${p.code}`));
  assert.equal((await growthRoutes(req('GET'), u(`/r/${p.code}`))).headers.location, `/?ref=${p.code}`);
  assert.equal((await growthRoutes(req('GET'), u('/partners/me/ptn_aaaaaaaaaaaa.0.' + 'a'.repeat(43)))).status, 404);
});
test('20% once per order, held 30 days, six months only', () => {
  const p = partner(), c = customer(`ref:${p.code}`), o = order(c, 149, { at: new Date(Date.now() - 200 * DAY) });
  assert.equal(P.onReferralPaid(o).cents, 2980); assert.equal(P.onReferralPaid(o), null);
  assert.equal(P.onReferralPaid(order(c, 399)), null);
  assert.deepEqual(P.balance(p.id), { owedCents: 0, pendingCents: 2980, paidCents: 0, stores: 1 });
  db().prepare('UPDATE growth_ledger SET available_at=?').run(new Date(Date.now() - 1000).toISOString());
  assert.equal(P.balance(p.id).owedCents, 2980);
  assert.throws(() => P.recordPayout(p.id, 9999, 'w1')); P.recordPayout(p.id, 2980, 'w1'); assert.throws(() => P.recordPayout(p.id, 1, 'w1'));
  db().prepare("UPDATE orders SET status='refunded' WHERE id=?").run(o.id);
  assert.equal(P.onReferralRefunded(o).cents, -2980); assert.equal(P.onReferralRefunded(o), null);
  assert.equal(P.balance(p.id).owedCents, -2980);
});
test('partial refunds lower the commission, and a missed notice is repaired by reconcile', () => {
  const p = partner(), before = P.balance(p.id), o = order(customer(`ref:${p.code}`), 100);
  assert.equal(P.reconcile().paid, 1);
  kvSet(`refund:${o.id}:partial`, { cents: 3000 });
  assert.equal(P.reconcile().refunded, 1); assert.equal(P.reconcile().refunded, 0);
  const b = P.balance(p.id);
  assert.equal(b.pendingCents - before.pendingCents, 1400); assert.equal(b.owedCents, before.owedCents);
});
test('no commission on own store, own email or unknown code', () => {
  const p = partner();
  for (const c of [customer(`ref:${p.code}`, 'other@agency.example', 'x.example'), customer(`ref:${p.code}`, 'me+x@agency.example', 'y.example'), customer(`ref:${p.code}`, 'z@gmail.com', 'shop.agency.example'), customer('ref:zzzzzzzz'), customer('ideas-collagen')]) assert.equal(P.onReferralPaid(order(c, 149)), null);
});
test('without mail the form is closed, not faked', async () => {
  delete process.env.MAIL_DRY_RUN;
  const r = await post({ ...form, email: 'b@b.example' });
  assert.equal(r.status, 503); assert.doesNotMatch(r.body, /<form/);
  assert.equal(db().prepare("SELECT COUNT(*) n FROM growth_partners WHERE email='b@b.example'").get().n, 0);
});
