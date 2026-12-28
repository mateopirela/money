import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { reset, post, get, drain, world, order, db, O, local, stripeEvent, buy, paidSession, invoice, fixture } from './helpers.mjs';
import { orderUrl } from '../../src/shop/security.mjs';
import { housekeeping } from '../../src/shop/worker.mjs';
import { requeueMail } from '../../src/shop/mailer.mjs';
import { reconcileStripe } from '../../src/shop/webhook.mjs';
import { deps, setDeps, withoutSources } from '../../src/shop/handlers.mjs';
import { problems } from '../../src/ops.mjs';

beforeEach(reset);
const page = (o) => local(orderUrl(o.id));
const html = async (o) => (await get(page(o))).text();
const mail = (re) => world.mails.filter((m) => re.test(m.subject));
const fail = (code, permanent = true) => { throw Object.assign(new Error(code), { code, permanent }); };
async function paid(plan = 'pack10', extra = {}) { const { o } = await buy(plan); await stripeEvent('checkout.session.completed', paidSession(o, extra)); return o; }
async function done(plan, extra) { const o = await paid(plan, extra); await drain(); return O.getOrder(o.id); }
const upload = (o, paste) => { const f = new FormData(); f.set('paste', paste); f.set('real', 'yes'); return post(`${page(o)}/reviews`, f); };
const lines = (n, t = 'My dog loves chew number') => Array.from({ length: n }, (_, i) => `5 | ${t} ${i}`).join('\n');
/** Tienda sin ninguna reseña del producto; las sueltas son de la tienda. */
const storeOnly = () => { const b = fixture(); b.reviews = b.reviews.map((r) => ({ ...r, scope: 'store' })); return b; };

test('1: comprar con el correo de otra persona no llega a su cliente de Stripe ni a su portal', async () => {
  const victim = await done('monthly20', { customer: 'cus_VICTIM' });
  world.stripe = []; const { o } = await buy('monthly20');
  const { p } = world.stripe.find((c) => c.path === '/v1/checkout/sessions'); assert.equal(p.customer, undefined); assert.equal(p.customer_email, 'owner@northpaw.example');
  await stripeEvent('checkout.session.completed', paidSession(o, { id: 'cs_2', customer: 'cus_EVIL', subscription: 'sub_2', invoice: 'in_2' }));
  const portal = async (x) => { world.stripe = []; await post(`${page(x)}/portal`, {}); return world.stripe.find((c) => /portal/.test(c.path)).p.customer; };
  assert.equal(await portal(o), 'cus_EVIL'); assert.equal(await portal(victim), 'cus_VICTIM');
  await stripeEvent('invoice.paid', { ...invoice(victim, 'in_9', 'subscription_cycle') }); assert.equal(await portal(order("external_ref='in_9'")), 'cus_VICTIM');
});

test('2: el CSV solo se reutiliza para el producto para el que se subió', async () => {
  const main = () => world.researchCalls.filter((c) => !c.excludeHandles).at(-1); const url = 'https://northpaw.example/products/hip-joint-soft-chews'; const other = 'https://northpaw.example/products/other-thing';
  world.research = (a) => { if (a.reviewsCsv) return fixture(); throw Object.assign(new Error('x'), { code: 'not_enough_reviews', permanent: true, productUrl: a.productUrl || url }); };
  const o = await done('monthly20'); assert.match(await html(o), /reviews of this product: <a href="[^"]*hip-joint/);
  assert.equal((await upload(o, lines(6))).status, 303); await drain(); assert.equal(main().productUrl, url);
  await stripeEvent('invoice.paid', invoice(o, 'in_8', 'subscription_cycle')); await drain(); assert.equal(order("external_ref='in_8'").status, 'delivered');
  await post(`${page(o)}/product`, { product: other }); await stripeEvent('invoice.paid', invoice(o, 'in_9', 'subscription_cycle')); await drain();
  assert.equal(main().productUrl, other); assert.equal(main().reviewsCsv, undefined); assert.equal(order("external_ref='in_9'").status, 'needs_input');
  await post(`${page(o)}/revise`, { ad: 'ad01', reason: 'product', product: other }); await drain();
  assert.equal(main().productUrl, other); assert.equal(main().reviewsCsv, undefined);
});

test('3: lo que el cliente llamó falso no vuelve: ni en la revisión, ni en otro producto, ni en la renovación', async () => {
  const lie = 'Made with green-lipped mussel, glucosamine and turmeric in a real chicken base.'; const said = 'She takes these like a treat';
  const o = await done('monthly20'); const has = (b) => [b.product.description.includes('green-lipped'), b.reviews.some((r) => r.text.includes(said)), b.siteFacts.some((f) => f.id === 'zz')];
  assert.equal(has(fixture())[0], true); assert.equal(has(fixture())[1], true);
  const r = o.result; r.ads[0].claims = [{ text: lie, support: [{ kind: 'product', id: 'product', quote: lie }] }, { text: said, support: [{ kind: 'review', id: 'r3', quote: said }] }];
  db().prepare('UPDATE orders SET result_json=? WHERE id=?').run(JSON.stringify(r), o.id);
  world.creativeCalls = []; await post(`${page(o)}/revise`, { ad: 'ad01', reason: 'claim' }); await drain();
  world.research = () => { const b = fixture(); b.reviews = b.reviews.map((x, i) => ({ ...x, id: `n${i}` })); b.siteFacts = [...b.siteFacts, { id: 'zz', text: 'MADE with green lipped mussel, glucosamine and turmeric in a real chicken base!', url: '' }]; return b; };
  await stripeEvent('invoice.paid', invoice(o, 'in_9', 'subscription_cycle')); await drain();
  assert.ok(world.creativeCalls.length >= 3); for (const c of world.creativeCalls) assert.deepEqual(has(c.brief), [false, false, false]);
  assert.match(world.creativeCalls.at(-1).brief.product.description, /60 soft chews per bag\./);
  const b = fixture(); const cut = withoutSources(b, [{ kind: 'product', id: 'product', quote: 'price: 34.00, compareAtPrice: 40.00' }, { kind: 'rating', id: 'rating', quote: 'x' }]);
  assert.equal(cut.product.price, null); assert.equal(cut.rating, null); assert.equal(cut.reviews.length, b.reviews.length);
});

test('4: las reseñas pegadas se citan de verdad, con el módulo creativo real', async () => {
  const { csvReviews, cleanReviews } = await import('../../src/research/reviews.mjs'); const { createAds } = await import('../../src/creative/index.mjs');
  const good = fixture().reviews.filter((r) => r.rating >= 4); const mock = deps.createAds;
  world.research = (a) => { if (!a.reviewsCsv) fail('not_enough_reviews'); const b = fixture(); return { ...b, objections: [], siteFacts: [], rating: null, product: { ...b.product, description: '' }, reviews: cleanReviews(csvReviews(a.reviewsCsv, { ...b.product, id: 1 })).map((r, i) => ({ id: `r${i + 1}`, ...r })) }; };
  const o = await done(); await upload(o, good.map((r) => `${r.rating} | ${r.text.replace(/\n/g, ' ')}`).join('\n'));
  setDeps({ createAds: (a) => createAds({ ...a, count: 2 }) });
  try { O.patchNotes(o.id, { goAhead: true }); await drain(); } finally { setDeps({ createAds: mock }); }
  const { ads } = O.getOrder(o.id).result; assert.ok(ads.length); assert.ok(ads.flatMap((a) => a.claims).some((c) => c.support[0].kind === 'review'));
  const f = new FormData(); f.set('real', 'yes'); f.set('file', new Blob([`body\n${lines(6)}`])); reset(); world.research = () => fail('not_enough_reviews');
  const r = await post(`${page(await done())}/reviews`, f); assert.equal(r.status, 422); assert.match(await r.text(), /no column with the star rating/);
});

test('5: un fallo pasajero en otro producto se reintenta; en el último intento se entrega lo que hay', async () => {
  world.ads = 8; let n = 0; const extra = (i) => { const b = fixture(); b.product.handle = `p${i}`; return b; };
  world.research = (a) => { if (!a.excludeHandles) return fixture(); if (n++ < 2) fail('store_unreachable', false); return extra(n); };
  const o = await paid('monthly20'); await drain({ skipWaits: true }); assert.equal(O.getOrder(o.id).result.ads.length, 20); assert.equal(world.refunds.length, 0);
  reset(); world.ads = 8; world.research = (a) => (a.excludeHandles ? fail('store_unreachable', false) : fixture());
  const p = await paid('monthly20'); await drain({ skipWaits: true });
  assert.equal(O.getOrder(p.id).status, 'delivered'); assert.deepEqual(world.refunds.map((r) => r.amount), [23940]); assert.equal(world.researchCalls.length, 5);
});

test('6: sin reseñas del producto se pide el CSV antes de gastar, y con él se investiga otra vez', async () => {
  world.research = (a) => (a.reviewsCsv ? fixture() : { ...storeOnly(), productReviewCount: 0 }); let o = await done();
  assert.equal(o.status, 'needs_input'); assert.equal(world.creativeCalls.length, 0); assert.match(mail(/need your reviews/)[0].text, /no reviews of this product[\s\S]*in 3 days/);
  await upload(o, lines(6)); await drain(); assert.equal(world.researchCalls.length, 2); assert.equal(O.getOrder(o.id).status, 'delivered'); assert.equal(world.refunds.length, 0);
  // brief antiguo sin el campo, y el botón "entrega lo que tengas"
  reset(); world.ads = 1; world.research = storeOnly; o = await done(); assert.equal(o.status, 'needs_input'); assert.match(await html(o), /Deliver what you can make now/);
  assert.equal((await post(`${page(o)}/go`, {})).status, 303); assert.equal((await post(`${page(o)}/go`, {})).status, 409); await drain();
  assert.equal(O.getOrder(o.id).result.ads.length, 1); assert.deepEqual(world.refunds.map((r) => r.amount), [13410]);
});

test('6: menos de la mitad y pocas reseñas: pregunta una vez, y con tres días de silencio entrega', async () => {
  const few = () => { const b = fixture(); b.reviews = b.reviews.slice(0, 8); return b; };
  world.ads = 1; world.research = (a) => (a.excludeHandles ? fail('product_not_found') : few()); let o = await done();
  assert.equal(o.status, 'needs_input'); assert.match(await html(o), /only 1 of your 10 ads/); assert.equal(world.refunds.length, 0);
  O.patchNotes(o.id, { needsInputAt: new Date(Date.now() - 4 * 86400_000).toISOString() }); housekeeping(); await drain();
  assert.equal(O.getOrder(o.id).status, 'delivered');
  // con cero anuncios no hay nada que adelantar
  reset(); world.ads = 0; world.research = (a) => (a.excludeHandles ? fail('product_not_found') : few()); o = await done();
  assert.equal(o.status, 'needs_input'); assert.doesNotMatch(await html(o), /Deliver what you can make now/); assert.equal((await post(`${page(o)}/go`, {})).status, 409);
});

test('7: disputa ganada retoma la producción, y la página no promete devoluciones que no existen', async () => {
  const o = await paid(); const dispute = (type, status) => stripeEvent(`charge.dispute.${type}`, { object: 'dispute', payment_intent: 'pi_1', status });
  await dispute('created', 'needs_response'); await drain(); assert.equal(O.getOrder(o.id).status, 'failed');
  O.patchNotes(o.id, { disputed: null }); assert.doesNotMatch(await html(o), /refund is on its way/); O.patchNotes(o.id, { disputed: 'open' });
  await dispute('closed', 'won'); await drain(); assert.equal(O.getOrder(o.id).status, 'delivered'); assert.equal(world.creativeCalls.length, 1); assert.equal(world.refunds.length, 0);
  // si lo que quedó parado era una devolución, se hace al ganar
  reset(); world.research = () => fail('not_shopify'); world.stripeFail = (c) => c.path === '/v1/refunds'; const b = await done(); assert.match(await html(b), /full refund is on its way/);
  await dispute('created', 'needs_response'); await drain(); await drain({ skipWaits: true }); world.stripeFail = null; assert.equal(world.refunds.length, 0);
  await dispute('closed', 'won'); await drain(); assert.deepEqual(world.refunds.map((r) => r.amount), [14900]); assert.equal(O.getOrder(b.id).status, 'refunded');
});

test('9: con la clave de correo mal, los mensajes esperan y salen al arreglarla', async () => {
  for (const status of [401, 403]) {
    reset(); world.mailStatus = status; await done(); assert.equal(db().prepare("SELECT COUNT(*) n FROM messages WHERE status='blocked_no_provider'").get().n, 2);
    assert.ok(problems(null).some((p) => p.code === 'mail_key_rejected'));
    world.mailStatus = 200; db().prepare('UPDATE messages SET created_at=?').run(new Date(Date.now() - 3600e3).toISOString());
    assert.equal(requeueMail(), 2); await drain(); assert.equal(world.mails.length, 2); assert.equal(requeueMail(), 0);
  }
});

test('10: una sesión rota no impide revisar las suscripciones', async () => {
  const sub = await done('monthly20'); const { o } = await buy('pack10', 'other.example'); db().prepare("UPDATE orders SET created_at='2020' WHERE id=?").run(o.id);
  world.stripe = []; world.stripeFail = (c) => c.path.startsWith('/v1/checkout/sessions/');
  const r = await reconcileStripe(); assert.equal(r.failed, 1); assert.ok(sub && world.stripe.some((c) => c.path === '/v1/invoices'));
});

test('11: un reembolso rechazado por el banco se dice, se prueba una vez más con otra clave y nunca se duplica', async () => {
  world.ads = 8; const o = await done(); const [first] = world.refunds; assert.equal(first.amount, 2980);
  const reject = async (r) => { r.status = 'failed'; await stripeEvent('refund.failed', { ...r, failure_reason: 'expired_or_canceled_card' }); await stripeEvent('refund.failed', { ...r }); await drain(); };
  const keys = () => world.stripe.filter((c) => c.path === '/v1/refunds' && c.method === 'POST').map((c) => c.key);
  await reject(first);
  assert.equal(mail(/did not go through/).length, 1); assert.match(mail(/did not go through/)[0].text, /still owe it[\s\S]*try again tomorrow/);
  let h = await html(o); assert.match(h, /did not accept our refund of \$29\.80/); assert.doesNotMatch(h, /We sent back/);
  assert.ok(problems(null).some((p) => p.level === 'critical' && p.code === 'refund_rejected')); assert.equal(world.refunds.length, 1);
  const real = Date.now; Date.now = () => real() + 2 * 86400_000;
  try { await drain({ skipWaits: true }); } finally { Date.now = real; }
  assert.equal(world.refunds.length, 2); assert.equal(new Set(keys()).size, 2); assert.equal(mail(/Refund sent/).length, 1); assert.match(await html(o), /We sent back \$29\.80/);
  await stripeEvent('refund.failed', { ...first }); await drain(); assert.equal(world.refunds.length, 2); // aviso viejo repetido
  await reject(world.refunds[1]); Date.now = () => real() + 9 * 86400_000;
  try { housekeeping(); await drain({ skipWaits: true }); } finally { Date.now = real; }
  assert.equal(world.refunds.length, 2); assert.match(mail(/did not go through/)[1].text, /another way to pay you/); h = await html(o); assert.match(h, /tell us another way/);
});

test('código de socio: el navegador lo recuerda 30 días y solo viaja en los formularios', () => {
  const code = readFileSync(new URL('../../src/shop/public/app.js', import.meta.url), 'utf8'); const mem = new Map();
  const visit = (search, at = Date.now(), given) => {
    const elements = given === undefined ? {} : { ref: { value: given } }; const form = { elements, appendChild: (i) => { elements[i.name] = i; return i; } };
    class Clock extends Date { static now() { return at; } }
    vm.runInNewContext(code, { document: { addEventListener() {}, createElement: () => ({ value: '' }), querySelectorAll: () => [form] }, addEventListener() {}, URLSearchParams, Date: Clock, location: { search }, localStorage: { setItem: (k, v) => mem.set(k, v), getItem: (k) => mem.get(k) ?? null, removeItem: (k) => mem.delete(k) } });
    return elements.ref?.value;
  };
  assert.equal(visit(''), undefined); assert.equal(visit('?ref=ideas-dogs', undefined, 'ideas-dogs'), 'ideas-dogs'); assert.equal(visit('?ref=abcd2345'), 'abcd2345');
  assert.equal(visit(''), 'abcd2345'); assert.equal(visit('?ref=zzzz9999', undefined, 'zzzz9999'), 'zzzz9999'); assert.equal(visit('', Date.now() + 31 * 864e5), undefined);
});
