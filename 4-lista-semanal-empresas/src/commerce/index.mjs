// Agentes cajero (cobros, plazas, devoluciones) y repartidor (entrega semanal).
// Los avisos de Stripe solo dicen qué mirar: el estado se lee siempre de la API, así da igual el orden en que lleguen.
import { niche as findNiche, niches, newId, sign, verify, sha, normEmail, isoWeek } from '../core/util.mjs';
import { siteUrl, cleanSource, withoutSuppressed } from '../growth/shared.mjs';
import { stripeGet, stripePost, stripeDelete, verifySignature } from './stripe.mjs';
import { withLock, takeSeat, releaseSeat, freeSeats } from './seats.mjs';
import { sendEmail, mailReady } from './email.mjs';
import { listEmail, refundedEmail } from './copy.mjs';

export { sendEmail };
export { toCsv } from './csv.mjs';

const APP = 'weekly-list';   // la cuenta de Stripe puede ser común a varios productos
const OPEN_MS = 31 * 60e3, DAY = 864e5, GUARANTEE_DAYS = 14;
const iso = (d) => new Date(d).toISOString();
const idOf = (x) => (typeof x === 'string' ? x : x?.id ?? null);

// ---------- Venta ----------

// Sin correo o sin firma se cobraría algo que no se puede entregar: cuenta como cobro sin configurar.
const canCharge = ({ env }) => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.SITE_URL && env.LSE_SECRET?.length >= 32 && mailReady(env));

export async function sellable(ctx, nicheId) {
  const n = findNiche(nicheId);
  if (!n) return { ok: false, reason: 'volume', seatsLeft: 0, avg: 0 };
  const volume = ctx.volume ?? ctx.pipeline?.volume ?? (await import('../pipeline/index.mjs')).volume;
  const avg = (await volume(ctx, nicheId))?.avg ?? 0;
  const seatsLeft = await freeSeats(ctx, n);
  const reason = !canCharge(ctx) ? 'stripe' : !(avg >= n.minWeekly) ? 'volume' : seatsLeft < 1 ? 'seats' : null;
  return { ok: !reason, reason, seatsLeft, avg };
}

export async function startCheckout(ctx, { niche: nicheId, termsAccepted, source } = {}) {
  const n = findNiche(nicheId);
  if (!n) return { error: 'unknown_niche' };
  if (termsAccepted !== true) return { error: 'terms' };
  const can = await sellable(ctx, nicheId);
  if (!can.ok) return { error: can.reason };

  // La plaza se toma al pagar, no aquí: así nadie puede bloquear la venta abriendo pagos que no termina.
  // Si dos pagan la última a la vez, el segundo recibe su dinero de vuelta en el momento.
  const now = ctx.now(), claim = newId();
  const metadata = { app: APP, niche: n.id, source: cleanSource(source), termsAcceptedAt: iso(now) };
  const page = `${siteUrl(ctx)}/n/${n.id}`;
  try {
    const s = await stripePost(ctx, 'checkout/sessions', {
      mode: 'subscription',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(n.priceUsd * 100), recurring: { interval: 'month' }, product_data: { name: `${n.name}: weekly list` } } }],
      allowed_payment_method_types: ['card'],   // cobro inmediato: sin métodos que confirman días después
      metadata, subscription_data: { metadata },
      expires_at: Math.floor(new Date(now.getTime() + OPEN_MS) / 1000),
      success_url: `${page}?checkout=success`, cancel_url: `${page}?checkout=cancel`,
      ...(ctx.env.STRIPE_TAX === 'on' ? { automatic_tax: { enabled: true } } : {}),
    }, `checkout:${claim}`);
    if (!s.url) throw new Error('no url');
    // Apuntada antes de dar la URL: si se pierde el aviso de Stripe, el turno diario la encuentra y la entrega.
    await ctx.store.put('checkouts', s.id, { at: iso(now) });
    return { url: s.url };
  } catch (e) {
    ctx.log(`checkout failed: ${e.message}`);
    return { error: 'stripe' };
  }
}

// ---------- Pedidos ----------

const statusOf = (s) => (['active', 'trialing'].includes(s) ? 'active' : ['canceled', 'incomplete_expired'].includes(s) ? 'canceled' : 'past_due');
const getSubscription = async (ctx, id) => {
  try { return await stripeGet(ctx, `subscriptions/${id}`); } catch (e) { if (e.status === 404) return { id, status: 'canceled' }; throw e; }
};
const refundPending = (d) => Boolean(d.refundRequestedAt && !(d.refundedAt && d.stripeCanceledAt));

// Convierte una sesión pagada en suscripción, plaza y primer correo. Se puede repetir las veces que haga falta.
async function fulfil(ctx, sessionId) {
  const s = await stripeGet(ctx, `checkout/sessions/${sessionId}`);
  const m = s.metadata ?? {}, n = findNiche(m.niche), id = idOf(s.subscription);
  if (m.app !== APP || !n || !id || s.payment_status !== 'paid') return;
  const doc = await withLock(ctx, `sub:${id}`, async () => {
    let d = await ctx.store.get('subs', id);
    if (!d) {
      const sub = await getSubscription(ctx, id), status = statusOf(sub.status);
      const raw = s.customer_details?.email ?? s.customer_email ?? '';
      const current = (await issuesOf(ctx, n.id)).at(-1)?.week ?? null;
      const email = normEmail(raw) ?? raw.trim();
      const duplicate = status !== 'canceled' && (await ctx.store.list('subs')).some((r) => r.data.niche === n.id && r.data.email === email && r.data.status !== 'canceled');
      const seat = status === 'canceled' || duplicate ? null : await takeSeat(ctx, n, { subId: id, sessionId });
      const rejected = status === 'canceled' || seat ? null : duplicate ? 'duplicate' : 'seats';
      d = {
        email, niche: n.id, customerId: idOf(s.customer), seat, status: rejected ? 'canceled' : status,
        startedAt: iso((sub.start_date ?? s.created) * 1000), termsAcceptedAt: m.termsAcceptedAt ?? null,
        firstInvoiceId: idOf(s.invoice), refundedAt: null, source: m.source ?? 'direct', firstIssue: current,
        ...(rejected ? { rejected, refundRequestedAt: iso(ctx.now()) } : {}),
      };
      await ctx.store.put('subs', id, d);
    }
    if (refundPending(d)) d = await settleRefund(ctx, id, d);
    return d;
  });
  const mail = await firstEmail(ctx, id, doc);
  // Stripe repite el aviso y entonces solo falta el correo.
  if (!mail.ok) throw new Error('first email not sent');
}

async function firstEmail(ctx, id, d) {
  const n = findNiche(d.niche);
  let mail;
  if (d.rejected) mail = { ...refundedEmail(ctx, n, d.rejected), key: `rejected:${id}` };
  else if (d.status !== 'canceled' && !d.refundRequestedAt) {
    const issue = d.firstIssue ? await loadIssue(ctx, d.niche, d.firstIssue) : null;
    mail = { ...listEmail(ctx, n, issue, listUrl(ctx, id, d.firstIssue), { welcome: true }), key: `welcome:${id}` };
  } else return { ok: true, skipped: true };
  return sendEmail(ctx, { to: d.email, ...mail, paid: true });
}

// Pone el estado guardado al día con el de Stripe. `canceled` es definitivo.
const syncSub = (ctx, id) => withLock(ctx, `sub:${id}`, async () => {
  let d = await ctx.store.get('subs', id);
  if (!d) return;   // de otro producto, o el pedido aún no ha llegado: fulfil leerá el estado real
  if (refundPending(d)) d = await settleRefund(ctx, id, d);
  if (d.status !== 'canceled') {
    const status = statusOf((await getSubscription(ctx, id)).status);
    if (status !== d.status) { d = { ...d, status }; await ctx.store.put('subs', id, d); }
  }
  if (d.status === 'canceled') await releaseSeat(ctx, d.niche, d.seat, id);
});

// El dinero volvió por fuera (disputa del banco o devolución hecha en Stripe): sin acceso ni más cargos.
// Solo se cierra la suscripción de ese cobro: el cliente puede tener otra lista u otro producto de la misma cuenta.
async function closeCharged(ctx, charge) {
  const pi = idOf(charge.payment_intent);
  if (!pi) return;   // las suscripciones siempre cobran con un payment_intent
  const { data } = await stripeGet(ctx, 'invoice_payments', { payment: { type: 'payment_intent', payment_intent: pi }, limit: 100 });
  for (const invoiceId of new Set((data ?? []).map((p) => idOf(p.invoice)).filter(Boolean))) {
    const id = idOf((await stripeGet(ctx, `invoices/${invoiceId}`)).parent?.subscription_details?.subscription);
    if (!id || !await ctx.store.get('subs', id)) continue;   // de otro producto
    await withLock(ctx, `sub:${id}`, async () => {
      const d = await ctx.store.get('subs', id);
      if (d.status === 'canceled') return;
      try { await stripeDelete(ctx, `subscriptions/${id}`); } catch (e) { if (e.status !== 404) throw e; }
      await ctx.store.put('subs', id, { ...d, status: 'canceled', stripeCanceledAt: iso(ctx.now()) });
      await releaseSeat(ctx, d.niche, d.seat, id);
    });
  }
}

export async function handleStripeWebhook(ctx, rawBody, signatureHeader) {
  const { env, store } = ctx;
  if (!env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_SECRET_KEY) return { status: 503, body: 'not configured' };
  if (!verifySignature(env.STRIPE_WEBHOOK_SECRET, rawBody, signatureHeader, ctx.now().getTime())) return { status: 400, body: 'bad signature' };
  let ev;
  try { ev = JSON.parse(Buffer.from(rawBody).toString()); } catch { return { status: 400, body: 'bad json' }; }
  const o = ev?.data?.object;
  if (!ev?.id || !o) return { status: 400, body: 'bad event' };
  try {
    if (await store.get('events', ev.id)) return { status: 200, body: 'duplicate' };
    if (ev.type === 'checkout.session.completed') { if (o.metadata?.app === APP) await fulfil(ctx, o.id); }
    else if (ev.type === 'checkout.session.expired') await store.del('checkouts', o.id);
    else if (ev.type === 'charge.dispute.created' || (ev.type === 'charge.refunded' && o.refunded)) {
      await closeCharged(ctx, ev.type === 'charge.refunded' ? o : await stripeGet(ctx, `charges/${idOf(o.charge)}`));
    } else if (ev.type === 'invoice.paid' || ev.type === 'invoice.payment_failed') {
      const id = idOf(o.parent?.subscription_details?.subscription);
      if (id) await syncSub(ctx, id);
    } else if (ev.type === 'customer.subscription.updated' || ev.type === 'customer.subscription.deleted') await syncSub(ctx, o.id);
    // Se marca al terminar, no al empezar: si algo se rompe a medias, Stripe repite. Dos copias a la vez
    // no hacen daño porque cada paso va con cerrojo y se puede repetir.
    await store.create('events', ev.id, { at: iso(ctx.now()) });
    return { status: 200, body: 'ok' };
  } catch (e) {
    ctx.log(`webhook ${ev.type} failed: ${e.message}`);
    return { status: 500, body: 'retry' };
  }
}

// ---------- Devoluciones ----------

async function refundInvoice(ctx, invoiceId) {
  if (!invoiceId) throw new Error('no first invoice');
  const { data } = await stripeGet(ctx, 'invoice_payments', { invoice: invoiceId, status: 'paid', limit: 100 });
  if (!data?.length) throw new Error('no payment on first invoice');
  for (const { payment: p } of data) {
    const target = p.type === 'payment_intent' ? { payment_intent: idOf(p.payment_intent) } : p.type === 'charge' ? { charge: idOf(p.charge) } : null;
    if (!target) throw new Error('unknown payment type');
    try {
      const r = await stripePost(ctx, 'refunds', { ...target, reason: 'requested_by_customer' }, `refund:${Object.values(target)[0]}`);
      if (['failed', 'canceled'].includes(r.status)) throw new Error('refund failed');
    } catch (e) { if (e.code !== 'charge_already_refunded') throw e; }
  }
}

// Devuelve y cancela, apuntando cada paso. Con el cerrojo de la suscripción puesto.
// Si el proceso muere en medio, el siguiente aviso de Stripe, el cliente o la entrega semanal lo terminan.
async function settleRefund(ctx, id, d) {
  let failed = null;
  const save = async (patch) => { d = { ...d, ...patch }; await ctx.store.put('subs', id, d); };
  if (!d.refundedAt) try { await refundInvoice(ctx, d.firstInvoiceId); await save({ refundedAt: iso(ctx.now()) }); } catch (e) { failed = e; }
  if (!d.stripeCanceledAt) {
    // Se cancela aunque la devolución falle: quien la pide no debe recibir otro cargo.
    try { await stripeDelete(ctx, `subscriptions/${id}`); } catch (e) { if (e.status !== 404) throw e; }
    await save({ status: 'canceled', stripeCanceledAt: iso(ctx.now()) });
  }
  await releaseSeat(ctx, d.niche, d.seat, id);
  if (failed) throw failed;
  return d;
}

export async function refundFirstPayment(ctx, sub) {
  const id = idOf(sub);
  if (!id) return { ok: false, reason: 'not_found' };
  try {
    return await withLock(ctx, `sub:${id}`, async () => {
      let d = await ctx.store.get('subs', id);
      if (!d) return { ok: false, reason: 'not_found' };
      if (!d.refundRequestedAt) {
        if (ctx.now() - new Date(d.startedAt) > GUARANTEE_DAYS * DAY) return { ok: false, reason: 'expired' };
        const key = `guarantee:${sha(d.email.toLowerCase())}`;
        if (!(await ctx.store.create('flags', key, { sub: id, at: iso(ctx.now()) })) && (await ctx.store.get('flags', key))?.sub !== id) return { ok: false, reason: 'used' };
        d = { ...d, refundRequestedAt: iso(ctx.now()) };
        await ctx.store.put('subs', id, d);
      }
      if (refundPending(d)) await settleRefund(ctx, id, d);
      return { ok: true, reason: null };
    });
  } catch (e) {
    ctx.log(`refund pending: ${e.message}`);
    return { ok: false, reason: 'pending' };
  }
}

export async function portalUrl(ctx, sub) {
  const d = await ctx.store.get('subs', idOf(sub));
  if (!d?.customerId) return null;
  try {
    const back = `${siteUrl(ctx)}/account?t=${encodeURIComponent(tokenFor(ctx, idOf(sub)))}`;
    return (await stripePost(ctx, 'billing_portal/sessions', { customer: d.customerId, return_url: back, ...(ctx.env.STRIPE_PORTAL_CONFIG ? { configuration: ctx.env.STRIPE_PORTAL_CONFIG } : {}) }, `portal:${idOf(sub)}:${ctx.now().getTime()}`)).url;
  } catch (e) { ctx.log(`portal failed: ${e.message}`); return null; }
}

// ---------- Acceso y entrega ----------

const tokenFor = (ctx, id) => sign(ctx.env.LSE_SECRET, 'list', { sub: id });
const listUrl = (ctx, id, week) => `${siteUrl(ctx)}/list?t=${encodeURIComponent(tokenFor(ctx, id))}${week ? `&week=${week}` : ''}`;
const issuesOf = async (ctx, nicheId) => (await ctx.store.list('issues', { prefix: `${nicheId}:` })).map((r) => r.data);
const loadIssue = async (ctx, nicheId, week) => withoutSuppressed(ctx, await ctx.store.get('issues', `${nicheId}:${week}`));
const canRead = (d, week) => week === d.firstIssue || week >= isoWeek(new Date(d.startedAt));

// `week` es opcional; sin ella, el número más reciente. issues = [{ week, publishedAt, count }], del más nuevo al más viejo.
// Con un pago pendiente devuelve issue null y issues []: puede entrar a su cuenta a arreglar la tarjeta, no a la lista.
export async function issueForToken(ctx, token, week = null) {
  let p = null;
  try { p = verify(ctx.env.LSE_SECRET, 'list', token, ctx.now().getTime()); } catch { /* token roto */ }
  if (typeof p?.sub !== 'string') return null;
  const d = await ctx.store.get('subs', p.sub);
  if (!d || !['active', 'past_due'].includes(d.status) || d.refundRequestedAt) return null;
  const sub = { id: p.sub, ...d };
  if (d.status !== 'active') return { sub, issue: null, issues: [] };
  const mine = (await issuesOf(ctx, d.niche)).filter((i) => canRead(d, i.week)).reverse();
  const pick = week ? mine.find((i) => i.week === week) : mine[0];
  return { sub, issue: await withoutSuppressed(ctx, pick ?? null), issues: mine.map((i) => ({ week: i.week, publishedAt: i.publishedAt, count: i.items.length })) };
}

// Dos semanas sin número nuevo: se deja de cobrar a los clientes de ese nicho hasta que vuelva a salir.
async function billOnlyIfPublishing(ctx, n) {
  const last = (await issuesOf(ctx, n.id)).filter((i) => i.items.length).at(-1);
  const stale = Boolean(last) && ctx.now() - new Date(last.publishedAt) > 14 * DAY;
  for (const { id, data } of await ctx.store.list('subs')) {
    if (data.niche !== n.id || data.status === 'canceled' || Boolean(data.billingPaused) === stale) continue;
    await withLock(ctx, `sub:${id}`, async () => {
      const d = await ctx.store.get('subs', id);
      await stripePost(ctx, `subscriptions/${id}`, { pause_collection: stale ? { behavior: 'void' } : '' }, `pause:${id}:${stale}:${ctx.now().getTime()}`);
      await ctx.store.put('subs', id, { ...d, billingPaused: stale });
    });
  }
}

// Recoge lo que un aviso perdido dejó a medias: pagos sin entregar, bajas sin apuntar, devoluciones sin cerrar.
async function repair(ctx) {
  if (!ctx.env.STRIPE_SECRET_KEY) return;
  let failed = 0;
  const attempt = async (fn) => { try { await fn(); } catch { failed++; } };
  for (const { id, data: c } of await ctx.store.list('checkouts')) {
    if (ctx.now() - new Date(c.at) <= OPEN_MS + 10 * 60e3) continue;
    await attempt(async () => { await fulfil(ctx, id); await ctx.store.del('checkouts', id); });
  }
  const seated = new Set((await ctx.store.list('seats')).map((r) => r.data.subId));
  for (const { id, data: d } of await ctx.store.list('subs')) if (d.status !== 'canceled' || refundPending(d) || seated.has(id)) await attempt(() => syncSub(ctx, id));
  for (const n of niches()) await attempt(() => billOnlyIfPublishing(ctx, n));
  if (failed) ctx.log(`repair: ${failed} pending`);
}

export async function deliverWeekly(ctx, { week } = {}) {
  week ??= isoWeek(ctx.now());
  await repair(ctx);
  const out = { sent: 0, skipped: 0, failed: 0 };
  for (const { id, data: d } of await ctx.store.list('subs')) {
    if (d.status !== 'active' || d.refundRequestedAt) { out.skipped++; continue; }
    const results = [];
    const attempt = async (fn) => { try { const r = await fn(); results.push(r.ok ? (r.skipped ? 'skipped' : 'sent') : 'failed'); } catch { results.push('failed'); } };
    // La bienvenida que no salió en su momento sale ahora; ya lleva dentro el número de la compra.
    await attempt(() => firstEmail(ctx, id, d));
    if (week !== d.firstIssue && canRead(d, week)) {
      await attempt(async () => {
        const issue = await loadIssue(ctx, d.niche, week);
        if (!issue?.items?.length) return { ok: true, skipped: true };
        return sendEmail(ctx, { to: d.email, ...listEmail(ctx, findNiche(d.niche), issue, listUrl(ctx, id, week)), key: `weekly:${id}:${week}`, paid: true });
      });
    }
    out[['failed', 'sent', 'skipped'].find((x) => results.includes(x))]++;
  }
  if (out.failed) ctx.log(`delivery: ${out.failed} failed`);
  return out;
}
