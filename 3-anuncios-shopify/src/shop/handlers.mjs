import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative, isAbsolute, resolve } from 'node:path';
import { config, PLANS } from '../core/config.mjs';
import { db, tx, now, logEvent, kvGet, kvSet } from '../core/db.mjs';
import { enqueue, MAX_ATTEMPTS } from '../core/jobs.mjs';
import { getOrder, patchNotes, setStatus, orderDir, notify, insertOrder, upsertCustomer, enqueueProduce } from './orders.mjs';
import { sendMail, mailHandlers } from './mailer.mjs';
import { rejectedTexts, withoutSources, withoutTexts } from './rejected.mjs';
import { evidenceRows } from './views.mjs';
import { renderEmail } from './emails.mjs';
import { stripe, paymentIntentOf, invoiceOfPayment, refundOnce, refundsOf, refundState, StripeError } from './stripe.mjs';

/** Los otros módulos se cargan al usarlos; las pruebas los sustituyen con setDeps. */
export const deps = {
  researchStore: async (a) => (await import('../research/index.mjs')).researchStore(a),
  createAds: async (a) => (await import('../creative/index.mjs')).createAds(a),
  onReferralRefunded: async (o) => (await import('../growth/index.mjs')).onReferralRefunded?.(o),
  onReferralPaid: async (o) => (await import('../growth/index.mjs')).onReferralPaid?.(o),
};
export { withoutSources };
export const setDeps = (d) => Object.assign(deps, d);

const permanent = (code) => Object.assign(new Error(code), { code, permanent: true });
const mail = (what, order, extra, dedupe = '1') => sendMail({ ...renderEmail(what, order, extra), dedupe });

function previousHeadlines(o) {
  return db().prepare(`SELECT p.result_json r FROM orders p JOIN orders cur ON cur.id=? WHERE p.customer_id=cur.customer_id AND p.id<>cur.id AND p.result_json IS NOT NULL
    ORDER BY p.created_at DESC LIMIT 12`).all(o.id).flatMap((r) => JSON.parse(r.r).ads.map((a) => a.headline));
}

const briefFile = (n) => (n > 1 ? `brief-${n}.json` : 'brief.json');
const readBrief = (id, n = 1) => { const f = join(config().dataDir, 'orders', id, briefFile(n)); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };

const handleOf = (url) => (/\/products\/([^/?#]+)/.exec(url || '')?.[1] || '').toLowerCase();
/**
 * El CSV de este pedido o el último de la misma suscripción, para no pedirlo cada mes. Junto a cada CSV está el producto
 * para el que se subió: si ahora se pide otro, no sirve, porque pondría reseñas de uno en los anuncios del otro.
 */
function csvFor(o, parent) {
  const past = o.notes.subId ? db().prepare("SELECT id FROM orders WHERE json_extract(notes,'$.subId')=? ORDER BY created_at DESC").all(o.notes.subId).map((r) => r.id) : [];
  for (const id of [o.id, parent?.id, ...past].filter(Boolean)) {
    const f = join(config().dataDir, 'orders', id, 'reviews.csv');
    if (!existsSync(f) || !existsSync(`${f}.json`)) continue;
    const { productUrl } = JSON.parse(readFileSync(`${f}.json`, 'utf8'));
    if (!o.product_url || handleOf(o.product_url) === handleOf(productUrl)) return { text: readFileSync(f, 'utf8'), productUrl };
  }
  return null;
}

async function getBrief(o, parent) {
  // Reintentar no vuelve a pagar investigación, y una revisión usa la misma evidencia que vio el cliente.
  const saved = readBrief(o.id) || (parent && !o.notes.newProduct && readBrief(parent.id));
  if (saved) return saved;
  const csv = csvFor(o, parent);
  const brief = await deps.researchStore({
    storeUrl: o.store_url, productUrl: o.product_url || csv?.productUrl || undefined, customerId: o.customer_id,
    competitors: o.notes.competitors?.length ? o.notes.competitors : undefined,
    reviewsCsv: csv?.text,
  });
  writeFileSync(join(orderDir(o.id), 'brief.json'), JSON.stringify(brief));
  return brief;
}

const MAX_PRODUCTS = 4;
/** Un fallo pasajero en un producto de más merece otro intento; en el último se entrega lo que ya hay. */
const giveUp = (e, job) => e.permanent === true || (job?.attempts ?? 1) >= MAX_ATTEMPTS;
const PER_PRODUCT = 10; // a partir de ahí las frases de un mismo producto se vuelven planas
/** Otro producto de la tienda cuando el primero ya no da más anuncios con respaldo. null si no hay. */
async function extraBrief(o, n, briefs, job) {
  const saved = readBrief(o.id, n);
  if (saved) return saved;
  try {
    const brief = await deps.researchStore({ storeUrl: o.store_url, customerId: o.customer_id, excludeHandles: briefs.map((b) => b.product.handle) });
    if (briefs.some((b) => b.product.handle === brief.product.handle)) return null;
    writeFileSync(join(orderDir(o.id), briefFile(n)), JSON.stringify(brief));
    return brief;
  } catch (e) {
    if (!giveUp(e, job)) throw e;
    logEvent('extra_product_skipped', o.id, { n, code: e.code || String(e.message).slice(0, 100) }); return null;
  }
}

async function runCreative(o, brief, { count, avoid, job, briefNo = 1, prefix = briefNo > 1 ? `p${briefNo}-` : '' }) {
  const outDir = join(orderDir(o.id), `run${job?.attempts ?? 1}-${prefix || 'p1-'}files`);
  rmSync(outDir, { recursive: true, force: true });
  const set = await deps.createAds({ brief, count, outDir, avoid, seed: `${o.id}` });
  const inside = (p) => { const r = relative(config().dataDir, isAbsolute(p) ? p : resolve(outDir, p)); return r.startsWith('..') ? null : r; };
  const ads = set.ads
    .filter((a) => ['claims', 'policy', 'visual'].every((k) => a.checks?.[k] === 'pass'))
    .map((a) => ({ ...a, id: `${prefix}${a.id}`, briefNo, product: brief.product.title, evidence: evidenceRows(a, brief), files: a.files.map((f) => ({ ...f, path: inside(f.path) })).filter((f) => f.path && existsSync(join(config().dataDir, f.path))) }))
    .filter((a) => a.files.length).slice(0, count);
  return { ads, writer: set.writer, rejected: set.rejected?.length || 0, costUsd: (brief.costUsd || 0) + (set.costUsd || 0) };
}

const productReviews = (b) => b.reviews.filter((r) => r.scope === 'product');
/** Para el pedido y pide las reseñas. `why`: none = no hay ni cinco; zero = ninguna es del producto; few = salen menos de la mitad de los anuncios. */
async function askForReviews(o, why, productUrl, made = null) {
  if (!setStatus(o.id, 'needs_input', ['running'], 'not_enough_reviews')) return;
  patchNotes(o.id, { needsInputAt: now(), askWhy: why, askMade: made, askProduct: productUrl || null });
  logEvent('needs_input', o.id, { why, made });
  await mail('needs_reviews', getOrder(o.id), {}, String(o.notes.csvCount || 0));
}
const saidGoAhead = (o) => !!o.notes.goAhead || (!!o.notes.subId && !!db().prepare("SELECT 1 FROM orders WHERE json_extract(notes,'$.subId')=? AND json_extract(notes,'$.goAhead')").get(o.notes.subId));

async function produce({ orderId }, job) {
  const o = getOrder(orderId);
  if (!o || !['paid', 'queued', 'running'].includes(o.status)) return;
  if (o.notes.disputed) throw permanent('disputed');
  const parent = o.revision_of && getOrder(o.revision_of);
  if (parent && parent.status !== 'delivered') { setStatus(o.id, 'failed', ['queued', 'running'], 'parent_not_active'); return; }
  setStatus(o.id, 'running', ['paid', 'queued']);

  let brief;
  try { brief = await getBrief(o, parent); } catch (e) {
    if (e.code !== 'not_enough_reviews' || parent) throw e;
    if (o.notes.csvCount >= 3) throw e; // tres archivos sin suerte: se devuelve el dinero
    await askForReviews(o, 'none', e.productUrl || o.product_url);
    return;
  }
  const source = brief.product.url;
  const mayAsk = !parent && o.amount_usd > 0 && !saidGoAhead(o);
  if (mayAsk && (brief.productReviewCount ?? productReviews(brief).length) === 0 && (o.notes.csvCount || 0) < 3) { await askForReviews(o, 'zero', source); return; }
  const quotable = productReviews(brief).filter((r) => r.rating >= 4).length;

  const flagged = (n) => parent.result.ads.filter((a) => o.notes.replace.includes(a.id) && (a.briefNo || 1) === n).flatMap((a) => a.claims.flatMap((c) => c.support));
  let count = PLANS[o.plan].ads; const avoid = previousHeadlines(o);
  if (parent) count = o.notes.replace.length;
  const rejected = rejectedTexts(o.customer_id);
  const clean = (b, n) => withoutTexts(parent && o.notes.reason === 'claim' ? withoutSources(b, flagged(n)) : b, rejected);
  brief = clean(brief, 1);
  // Un solo producto rara vez da 20 anuncios distintos con respaldo: se sigue con los siguientes más vendidos.
  const briefs = [brief];
  const mayExtend = parent ? !o.notes.newProduct : o.plan === 'monthly20' || (o.amount_usd > 0 && !o.product_url);
  const out = await runCreative(o, brief, { count: mayExtend ? Math.min(count, PER_PRODUCT) : count, avoid, job });
  const spent = new Set(out.ads.length < Math.min(count, PER_PRODUCT) ? [1] : []); // productos que ya dieron menos de lo pedido
  const add = async (b, briefNo, limit, prefix) => {
    const ask = Math.min(limit, count - out.ads.length);
    let more;
    try { more = await runCreative(o, b, { count: ask, avoid: [...avoid, ...out.ads.map((a) => a.headline)], job, briefNo, prefix }); } catch (e) {
      if (!giveUp(e, job)) throw e;
      logEvent('extra_product_skipped', o.id, { n: briefNo, code: e.code || String(e.message).slice(0, 100) }); spent.add(briefNo); return;
    }
    if (more.ads.length < ask) spent.add(briefNo);
    out.ads.push(...more.ads); out.rejected += more.rejected; out.costUsd += more.costUsd;
  };
  for (let n = 2; mayExtend && out.ads.length < count && n <= MAX_PRODUCTS; n++) {
    let next = parent ? readBrief(parent.id, n) : await extraBrief(o, n, briefs, job);
    if (!next) break;
    next = clean(next, n);
    briefs.push(next);
    await add(next, n, PER_PRODUCT);
  }
  // Tienda con pocos productos: se exprime cada uno antes de devolver dinero.
  for (let n = 1; mayExtend && n <= briefs.length && out.ads.length < count; n++) if (!spent.has(n)) await add(briefs[n - 1], n, count, `x${n}-`);
  // Con pocas reseñas citables, un CSV puede dar el resto. Si ya había muchas, pedirlo no arreglaría nada.
  if (mayAsk && !o.notes.rootId && !o.notes.csvCount && out.ads.length < count / 2 && quotable < 15) { await askForReviews(o, 'few', source, out.ads.length); return; }
  if (!out.ads.length) throw permanent('no_ads');
  const result = { ...out, promised: count, producedAt: now(), store: { name: brief.store.name, domain: brief.store.domain }, product: [...new Set(out.ads.map((a) => a.product))].join(', ') };
  tx((d) => {
    // Si mientras tanto llegó un reembolso o una disputa, ya no está en `running` y no se entrega.
    const r = d.prepare("UPDATE orders SET status='delivered', result_json=?, error=NULL, updated_at=? WHERE id=? AND status='running'").run(JSON.stringify(result), now(), o.id);
    if (!r.changes) return;
    if (parent) mergeRevision(o, out.ads);
    enqueue('order.deliver', { orderId: o.id }, { dedupeKey: `deliver:${o.id}`, delaySec: o.amount_usd > 0 ? -30 * 86400 : 0 });
    logEvent('produced', o.id, { ads: out.ads.length, promised: count, costUsd: out.costUsd, writer: out.writer });
  });
}

/** Las piezas nuevas ocupan el sitio de las marcadas; las que no se pudieron reponer salen de la página. */
function mergeRevision(o, fresh) {
  const parent = getOrder(o.revision_of);
  const asked = new Set(o.notes.replace);
  const queue = fresh.map((a) => ({ ...a, id: `rev-${a.id}`, revised: true }));
  const ads = parent.result.ads.flatMap((a) => (asked.has(a.id) ? queue.splice(0, 1) : [a]));
  const result = { ...parent.result, ads, replaced: parent.result.ads.filter((a) => asked.has(a.id)).map((a) => a.headline) };
  db().prepare('UPDATE orders SET result_json=?, updated_at=? WHERE id=?').run(JSON.stringify(result), now(), parent.id);
}

/** Reembolso proporcional. No frena la entrega: si Stripe falla, queda un trabajo aparte que insiste. */
async function partialRefund(o, purpose, missing, promised) {
  const paidCents = o.notes.amountCents || 0;
  const already = refundsOf(o.id).filter((r) => r.purpose !== purpose).reduce((s, r) => s + r.cents, 0);
  const cents = Math.min(Math.round((paidCents * missing) / promised), paidCents - already);
  if (cents <= 0) return {};
  try {
    const r = await refundOnce({ orderId: o.id, purpose, cents, pi: await paymentIntentOf(o.notes) });
    return { refundCents: r.cents || cents, refundDone: true };
  } catch (e) {
    logEvent('alert', 'refund_retry', { orderId: o.id, purpose, err: e.code || e.message });
    kvSet(`refund:${o.id}:${purpose}`, { status: 'started', cents });
    enqueue('order.refund', { orderId: o.id, purpose, cents }, { dedupeKey: `refund:${o.id}:${purpose}:money`, delaySec: 120 });
    return { refundCents: cents, refundDone: false };
  }
}

/** Un fallo en la comisión de socios no debe repetir ni frenar una entrega o una devolución. */
async function referral(fn, o) {
  try { await deps[fn](o); } catch (e) { logEvent('alert', 'referral_failed', { orderId: o.id, fn, err: String(e.message).slice(0, 200) }); }
}

async function deliver({ orderId }) {
  const o = getOrder(orderId);
  if (o?.status !== 'delivered') return;
  const missing = o.result.promised - o.result.ads.length;
  if (o.revision_of) {
    const parent = getOrder(o.revision_of);
    const r = missing > 0 ? await partialRefund(parent, 'revision', missing, parent.result.promised) : {};
    if (r.refundDone) await referral('onReferralRefunded', parent);
    await mail('revision_delivered', parent, { asked: o.result.promised, replaced: o.result.ads.length, ...r });
    return;
  }
  const r = missing > 0 && o.amount_usd > 0 ? await partialRefund(o, 'partial', missing, o.result.promised) : {};
  await mail('delivered', o, r);
  logEvent('delivered', o.id, { plan: o.plan, ads: o.result.ads.length });
  if (o.amount_usd > 0) {
    await referral('onReferralPaid', o);
  }
}

/** Ya no habrá más intentos: cobrado → devolver; gratis → explicarlo; revisión → devolver esa parte. */
export function failOrder(orderId, err) {
  const code = String(err?.code || 'internal');
  const o = getOrder(orderId);
  if (!o || !setStatus(orderId, 'failed', ['paid', 'queued', 'running', 'needs_input'], code)) return false;
  logEvent('order_failed', orderId, { code, plan: o.plan });
  if (o.revision_of) enqueue('order.refund', { orderId: o.revision_of, purpose: 'revision', revisionId: o.id }, { dedupeKey: `refund:${o.revision_of}:revision` });
  else if (o.amount_usd > 0) enqueue('order.refund', { orderId, purpose: 'full' }, { dedupeKey: `refund:${orderId}:full` });
  else notify(orderId, 'failed');
  return true;
}

const HOPELESS = ['not_shopify', 'store_unreachable', 'product_not_found', 'no_product_image', 'not_enough_reviews', 'no_ads'];
async function refund({ orderId, purpose, cents, revisionId }) {
  const o = getOrder(orderId);
  if (!o) return;
  if (o.notes.disputed) { // el banco ya tiene el dinero retenido; si la disputa se gana, `money` lo retoma
    kvSet(`held_refund:${orderId}:${purpose}`, { orderId, purpose, cents, revisionId }); logEvent('alert', 'refund_skipped_dispute', { orderId }); return;
  }
  if (purpose === 'revision' && revisionId) {
    const rev = getOrder(revisionId); const asked = rev.notes.replace;
    const kept = o.result.ads.filter((a) => !asked.includes(a.id));
    if (kept.length < o.result.ads.length) db().prepare('UPDATE orders SET result_json=? WHERE id=?').run(JSON.stringify({ ...o.result, ads: kept }), o.id);
    const r = await partialRefund(o, 'revision', asked.length, o.result.promised);
    await mail('revision_delivered', getOrder(orderId), { asked: asked.length, replaced: 0, ...r });
    return;
  }
  const full = purpose === 'full';
  const amount = full ? (o.notes.amountCents || Math.round(o.amount_usd * 100)) : cents;
  const pi = await paymentIntentOf(o.notes);
  if (!pi) throw new StripeError(0, { code: 'no_payment_intent', message: 'payment not found' });
  const r = await refundOnce({ orderId, purpose, cents: amount, pi });
  let canceled = false;
  if (full) {
    // Sin esto se volvería a cobrar cada mes algo que ya sabemos que no podemos entregar.
    if (o.notes.subId && (!o.notes.rootId || HOPELESS.includes(o.error))) { await cancelNow(o.notes.subId); canceled = true; }
    setStatus(orderId, 'refunded', ['failed', 'needs_input', 'paid', 'queued', 'running', 'delivered']);
  }
  await referral('onReferralRefunded', o);
  await mail('refunded', getOrder(orderId), { partial: !full, cents: r.cents || amount, canceled }, r.tries ? `${purpose}:${r.tries}` : purpose);
}

async function cancelNow(subId) {
  try { await stripe('DELETE', `/v1/subscriptions/${subId}`); } catch (e) { if (e.status !== 404 && e.code !== 'resource_missing') throw e; }
  kvSet(`sub:${subId}`, { ...kvGet(`sub:${subId}`), status: 'canceled' });
}

const findByPayment = (pi, invoice) => {
  const r = db().prepare(`SELECT id FROM orders WHERE revision_of IS NULL AND amount_usd>0 AND (json_extract(notes,'$.pi')=? OR (? IS NOT NULL AND json_extract(notes,'$.invoice')=?))`).get(pi, invoice, invoice);
  return r && getOrder(r.id);
};
/** Reembolsos hechos a mano en Stripe y disputas: hay que averiguar a qué pedido corresponden. */
async function money({ type, pi, refunded, disputeStatus }) {
  let o = findByPayment(pi, null);
  if (!o) { const inv = await invoiceOfPayment(pi); if (inv) o = findByPayment(pi, inv); }
  if (!o) { logEvent('alert', 'unmatched_payment', { type, pi }); return; }
  const active = ['paid', 'queued', 'running', 'needs_input', 'delivered', 'failed'];
  if (type === 'charge.refunded') {
    if (refunded && setStatus(o.id, 'refunded', active)) { logEvent('refunded_externally', o.id); await referral('onReferralRefunded', o); }
  } else if (type === 'charge.dispute.created') {
    patchNotes(o.id, { disputed: disputeStatus || 'open' });
    setStatus(o.id, 'failed', ['paid', 'queued', 'running', 'needs_input'], 'disputed');
    logEvent('alert', 'dispute', { orderId: o.id });
    if (o.notes.subId) await cancelNow(o.notes.subId);
  } else if (type === 'charge.dispute.closed') {
    if (disputeStatus === 'lost') setStatus(o.id, 'refunded', active);
    patchNotes(o.id, { disputed: disputeStatus === 'lost' ? 'lost' : null });
    if (disputeStatus !== 'lost') resume(o);
    logEvent('dispute_closed', o.id, { disputeStatus });
  }
}

/** Disputa ganada: el dinero es nuestro otra vez, así que se debe lo que quedó parado, sea producir o devolver. */
function resume(o) {
  if (o.status === 'failed' && o.error === 'disputed' && setStatus(o.id, 'queued', ['failed'], null)) enqueueProduce(o.id, `dispute:${now()}`);
  for (const { key, value } of db().prepare('SELECT key, value FROM kv WHERE key GLOB ?').all(`held_refund:${o.id}:*`)) {
    const p = JSON.parse(value);
    enqueue('order.refund', p, { dedupeKey: `refund:${o.id}:${p.purpose}:resumed:${now()}` });
    db().prepare('DELETE FROM kv WHERE key=?').run(key);
  }
}
/** ¿Hay de verdad una devolución completa en marcha? Solo entonces la página lo dice. */
export const refundUnderWay = (orderId) => refundState(orderId, 'full')?.status !== 'failed'
  && !!db().prepare("SELECT 1 FROM jobs WHERE kind='order.refund' AND json_extract(payload,'$.orderId')=? AND json_extract(payload,'$.purpose')='full' AND status<>'done'").get(orderId);

/** Muestra para un prospecto: se produce y se guarda, no se manda nada a nadie. */
async function sampleInternal({ prospectId }, job) {
  const p = db().prepare('SELECT * FROM prospects WHERE id=?').get(prospectId);
  if (!p || ['suppressed', 'rejected', 'won', 'lost'].includes(p.stage)) return;
  const ref = `prospect:${prospectId}`;
  const c = upsertCustomer(`${prospectId.toLowerCase()}@prospect.invalid`, p.store_domain, 'prospecting');
  const signal = p.signal_json ? JSON.parse(p.signal_json) : {};
  const id = insertOrder({ customerId: c.id, plan: 'sample', storeUrl: `https://${p.store_domain}/`, productUrl: signal.productUrl || null, status: 'running', externalRef: ref, notes: { internal: true, prospectId } })
    || db().prepare('SELECT id FROM orders WHERE external_ref=?').get(ref).id;
  const o = getOrder(id);
  if (o.status !== 'delivered') {
    try {
      const brief = await getBrief(o);
      const out = await runCreative(o, brief, { count: PLANS.sample.ads, avoid: [], job });
      if (!out.ads.length) throw permanent('no_ads');
      const result = { ...out, promised: PLANS.sample.ads, producedAt: now(), store: { name: brief.store.name, domain: brief.store.domain }, product: brief.product.title };
      db().prepare("UPDATE orders SET status='delivered', result_json=?, error=NULL, updated_at=? WHERE id=?").run(JSON.stringify(result), now(), id);
    } catch (e) {
      if (e.permanent) {
        setStatus(id, 'failed', ['running'], e.code);
        db().prepare("UPDATE prospects SET stage='rejected', reject_reason=?, updated_at=? WHERE id=? AND stage IN ('found','qualified')").run(`sample_${e.code}`, now(), prospectId);
      }
      throw e;
    }
  }
  db().prepare("UPDATE prospects SET sample_order_id=?, stage=CASE WHEN stage IN ('found','qualified') THEN 'sampled' ELSE stage END, updated_at=? WHERE id=?").run(id, now(), prospectId);
  logEvent('prospect_sampled', prospectId, { orderId: id });
}

export const handlers = {
  'order.produce': produce,
  'subscription.renew': produce,
  'order.deliver': deliver,
  'order.refund': refund,
  'order.notify': async ({ orderId, what, ...extra }, job) => {
    const o = getOrder(orderId);
    if (o && !(what === 'confirm' && o.status !== 'pending_confirm')) await mail(what, o, extra, job.dedupe_key || job.id);
  },
  'stripe.money': money,
  'sample.internal': sampleInternal,
  ...mailHandlers,
};
