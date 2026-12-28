// El ciclo que mueve el negocio. Se puede lanzar cuantas veces se quiera: cada paso mira el estado
// guardado y hace solo lo que falta. Un cliente que falla no frena a los demás.
import { addDays, newId, normEmail, sha, weekKey } from '../core/util.mjs';
import { raiseAlert, resolveAlert, sendOwnerDigest } from './alerts.mjs';
import { calendarDays, call, dayKey, dep, hoursSince, listAll, recordEvent, safeError } from './common.mjs';
import { flushOutbox, isSuppressed, reportsPaused, sendEmail } from './email.mjs';
import * as T from './templates.mjs';

const START_BUDGET_MS = 200_000; // después no se empieza nada nuevo; sigue la próxima ejecución
const LEASE_MS = 10 * 60_000;
const PARALLEL = 4;
const MONDAY_HOUR = 12;
const MIN_DAYS_APART = 3;
const FREE_REPORTS = 2; // el primero y el del lunes siguiente
const REMINDER_DAYS = 3;
const TRIAL_MAX_DAYS = 28; // por si nunca se le pudo entregar
const PAST_DUE_NOTICE_DAYS = 7;
const PAST_DUE_ACCESS_DAYS = 14;
const WINBACK_DAYS = 60;
const RETRY_FAILED_HOURS = 20; // un ciclo diario: lo que falla el lunes sale el martes
export const MIN_BALANCE_USD = 2;

export async function runTick(ctx) {
  const lease = await takeLease(ctx);
  if (!lease) { ctx.log('tick_busy'); return { status: 'busy' }; }
  const t0 = ctx.now().getTime();
  const run = {
    ctx, summary: { status: 'done', steps: {}, pending: 0, errors: 0 }, holdGrowth: false,
    hasTime: () => ctx.now().getTime() - t0 < START_BUDGET_MS,
  };
  const step = async (name, fn) => {
    try { run.summary.steps[name] = await fn(run); } catch (e) {
      run.summary.errors += 1;
      run.summary.steps[name] = { error: safeError(e) };
      ctx.log('tick_step_error', { step: name, error: safeError(e) });
    }
  };
  try {
    await step('balance', checkBalance);
    await step('outbox', () => flushOutbox(ctx, run));
    await step('reports', sendReports);
    await step('lifecycle', runLifecycle);
    await step('billing', checkBilling);
    await step('growth', runGrowth);
    await step('retention', cleanUp);
    // Con el tiempo agotado también se hacen: son baratos y sin ellos nadie se entera de nada.
    await step('digest', () => sendOwnerDigest(ctx));
    await step('health', recordHealth);
  } finally {
    await ctx.store.update('leases', 'tick', (cur) => (cur?.token === lease ? { ...cur, until: 0 } : undefined));
  }
  ctx.log('tick_done', { pending: run.summary.pending, errors: run.summary.errors });
  return run.summary;
}

async function takeLease(ctx) {
  const token = newId('run');
  let got = false;
  await ctx.store.update('leases', 'tick', (cur) => {
    const now = ctx.now().getTime();
    got = !cur || cur.until <= now;
    return got ? { token, until: now + LEASE_MS } : undefined;
  });
  return got ? token : null;
}

/** Recorre la lista con varias tareas a la vez, sin empezar ninguna fuera de tiempo. Devuelve cuántas quedaron. */
async function eachWithin(run, items, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (queue.length && run.hasTime()) {
      const c = queue.shift();
      try { await fn(c); } catch (e) {
        run.summary.errors += 1;
        run.ctx.log('customer_error', { customerId: c.id, error: safeError(e) });
      }
    }
  }));
  return queue.length;
}

const patchOps = (ctx, id, patch) => ctx.store.update('customers', id, (c) => (c ? { ...c, ops: { ...c.ops, ...patch } } : undefined));
/** Las fichas ya borradas por privacidad no tienen correo y no entran en ningún paso. */
const customersIn = async (ctx, ...states) => (await Promise.all(states.map((status) => listAll(ctx, 'customers', { status }))))
  .flat().filter((c) => c.email);

// ---- Saldo ----

/** Coste semanal previsto, con lo que de verdad costaron los últimos informes o el tope si aún no hay. */
export async function weeklyForecast(ctx) {
  const n = (await customersIn(ctx, 'trial', 'active', 'past_due')).length;
  const costs = (await ctx.store.list('reports', { limit: 50, newestFirst: true })).map((r) => r.costUsd).filter((x) => x > 0);
  const each = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : ctx.config.treg.perCustomerWeeklyUsd;
  return { customers: n, weeklyUsd: n * each };
}

async function checkBalance(run) {
  const { ctx } = run;
  let balance;
  try { balance = await call(ctx, 'tregBalanceUsd'); } catch (e) { balance = NaN; ctx.log('balance_error', { error: safeError(e) }); }
  if (!Number.isFinite(balance)) {
    // Sin saber el saldo se protege lo de los clientes: no se gasta en nada más.
    run.holdGrowth = true;
    await raiseAlert(ctx, { id: 'treg-balance-unknown', kind: 'balance', message: "We couldn't read the treg balance." });
    return { known: false };
  }
  await resolveAlert(ctx, 'treg-balance-unknown');
  const { weeklyUsd } = await weeklyForecast(ctx);
  const floor = Math.max(MIN_BALANCE_USD, 2 * weeklyUsd);
  if (balance < floor) {
    run.holdGrowth = true;
    await raiseAlert(ctx, {
      id: 'treg-balance', kind: 'balance', needsOwner: true,
      message: `The treg balance is $${balance.toFixed(2)}. Please add funds: we need at least $${floor.toFixed(2)} to cover two weeks. Only customer reports are using it until then.`,
    });
  } else await resolveAlert(ctx, 'treg-balance');
  return { known: true, balanceUsd: balance, weeklyUsd, low: balance < floor };
}

// ---- Informes ----

export function reportIsDue(c, now) {
  const week = weekKey(now);
  const o = c.ops || {};
  if (o.lastReportWeek === week) return false;
  if (c.status === 'trial' && (o.freeReports || 0) >= FREE_REPORTS) return false;
  if (c.status === 'past_due' && o.pastDueSince && calendarDays(o.pastDueSince, now) >= PAST_DUE_ACCESS_DAYS) return false;
  if (!o.lastReportAt) return true; // informe base: en cuanto confirma
  if (now < new Date(`${week}T${MONDAY_HOUR}:00:00Z`)) return false;
  return calendarDays(o.lastReportAt, now) >= MIN_DAYS_APART;
}

async function sendReports(run) {
  const { ctx } = run;
  const out = { sent: 0, notSent: 0, deferred: 0, paused: 0 };
  if (!ctx.config.postalAddress) {
    // Sin dirección no pueden salir: tampoco se gasta en prepararlos.
    if ((await customersIn(ctx, 'trial', 'active')).length) {
      await raiseAlert(ctx, { id: 'no-postal-address', kind: 'config', needsOwner: true, message: 'POSTAL_ADDRESS is missing, so no customer report can be sent.' });
    }
    return { ...out, blocked: 'no_postal_address' };
  }
  await resolveAlert(ctx, 'no-postal-address');

  const due = (await customersIn(ctx, 'active', 'past_due', 'trial')).filter((c) => reportIsDue(c, ctx.now()));
  // Primero quien aún no ha recibido nada y después quien lleva más tiempo esperando.
  due.sort((a, b) => String(a.ops?.lastReportAt || '').localeCompare(String(b.ops?.lastReportAt || '')));
  let failed = 0;
  const left = await eachWithin(run, due, async (c) => {
    if (await reportsPaused(ctx, c)) { out.paused += 1; return; }
    try { out[await reportFor(run, c)] += 1; } catch (e) { failed += 1; throw e; }
  });
  run.summary.pending += left;
  if (failed) {
    await raiseAlert(ctx, { id: 'report-failures', kind: 'reports', message: `${failed} customer report(s) could not be built. They retry on the next run.` });
  } else if (!left) await resolveAlert(ctx, 'report-failures');
  if (out.sent && !run.starved) await resolveAlert(ctx, 'treg-budget');
  return { ...out, failed, left };
}

async function reportFor(run, c) {
  const { ctx } = run;
  const week = weekKey(ctx.now());
  const id = `${c.id}:${week}`;
  // Guardado antes de enviar: si algo se corta no se vuelve a pagar por los mismos datos.
  let report = await ctx.store.get('reports', id);
  if (!report) {
    report = await call(ctx, 'buildReport', { customerId: c.id, storeDomain: c.storeDomain, rivals: c.rivals, week });
    const { blind, starved } = await unseenRivals(ctx, report, week);
    if (starved) {
      run.starved = true;
      await raiseAlert(ctx, {
        id: 'treg-budget', kind: 'balance', needsOwner: true,
        message: 'Customer reports hit the treg spending limit. Raise TREG_DAILY_BUDGET_USD (or TREG_CUSTOMER_WEEKLY_USD) if you want full reports as the customer base grows.',
      });
    }
    if (blind.length || starved) {
      const d = c.ops?.deferred;
      const since = d?.week === week ? d.since : ctx.now().toISOString();
      if (hoursSince(ctx, since) < RETRY_FAILED_HOURS) {
        await patchOps(ctx, c.id, { deferred: { week, since } });
        return 'deferred';
      }
      report = sayItsBlind(report, blind);
    }
    await ctx.store.insert('reports', id, report);
    report = await ctx.store.get('reports', id);
  }
  const mail = (await dep(ctx, 'renderReportEmail'))(report, {
    brand: ctx.config.brand, postalAddress: ctx.config.postalAddress,
    manageUrl: await call(ctx, 'manageUrl', c.id), unsubscribeUrl: await call(ctx, 'unsubscribeUrl', c.email),
    ...(c.status === 'trial' && (await canCharge(ctx, c)) ? { upgradeUrl: await call(ctx, 'checkoutUrl', c.id) } : {}),
  });
  const r = await sendEmail(ctx, { key: `report:${id}`, to: c.email, customerId: c.id, kind: 'report', ...(await mail) });
  if (!r.final && !r.dead) return 'notSent';

  const at = ctx.now().toISOString();
  await ctx.store.update('customers', c.id, (cur) => {
    if (!cur || cur.ops?.lastReportWeek === week) return undefined;
    const o = { ...cur.ops, lastReportWeek: week, lastReportAt: at, deferred: null };
    if (r.dead) return { ...cur, ops: o };
    const first = !cur.ops?.baselineAt;
    return {
      ...cur, reportsSent: (cur.reportsSent || 0) + 1,
      // La semana base es la del primer informe entregado, no la del clic de confirmación.
      ...(first ? { trialStartWeek: week } : {}),
      ops: { ...o, ...(first ? { baselineAt: at } : {}), ...(cur.status === 'trial' ? { freeReports: (o.freeReports || 0) + 1 } : {}) },
    };
  });
  if (r.dead) return 'notSent';
  await recordEvent(ctx, 'report_sent', { id: `report_sent:${id}`, customerId: c.id, channel: c.source?.channel, data: { week, baseline: Boolean(report.baseline), quiet: Boolean(report.quiet) } });
  return 'sent';
}

/** Rivales de los que no se pudo leer ninguna fuente esta semana, y si algo faltó por tope de gasto o saldo. */
async function unseenRivals(ctx, report, week) {
  const blind = [];
  let starved = false;
  for (const r of report.rivals || []) {
    const snap = await ctx.store.get('snapshots', `${r.domain}:${week}`);
    const sources = Object.values(snap?.sources || {});
    const none = sources.length
      ? sources.every((s) => s.status === 'error')
      : (r.gaps || []).length > 0 && Object.values(r.stats || {}).every((v) => v === null || v === undefined);
    if (none) blind.push(r);
    if (sources.some((s) => s.status === 'error' && s.reason === 'budget')) starved = true;
  }
  return { blind, starved };
}

/** Un informe que no vio nada de un rival no puede anunciar una semana tranquila. */
function sayItsBlind(report, blind) {
  const domains = new Set(blind.map((r) => r.domain));
  const names = blind.map((r) => r.name || r.domain).join(', ');
  return {
    ...report,
    ...(report.quiet && blind.length ? { quiet: false, headline: `We couldn't check ${names} this week` } : {}),
    rivals: report.rivals.map((r) => (domains.has(r.domain) && !r.gaps?.length
      ? { ...r, gaps: ["We couldn't read any source for this store this week, so changes may be missing."] } : r)),
  };
}

// ---- Vida del cliente ----

const canCharge = async (ctx, c) => (await dep(ctx, 'billingOpen'))(ctx, c.plan);
/** true si el correo ya no puede avanzar más: salió, o no va a salir nunca. */
const settled = (r) => r.final || r.dead || r.status === 'suppressed';

async function runLifecycle(run) {
  const { ctx } = run;
  const out = { trialEnding: 0, reminders: 0, expired: 0, pastDue: 0, winBack: 0, paused: 0 };
  const customers = await customersIn(ctx, 'trial', 'active', 'past_due', 'cancelled');
  const left = await eachWithin(run, customers, async (c) => {
    if (c.status === 'trial') return trialStep(ctx, c, out);
    if (c.status === 'past_due') return pastDueStep(ctx, c, out);
    if (c.status === 'cancelled') return winBackStep(ctx, c, out);
    return activeStep(ctx, c, out);
  });
  run.summary.pending += left;
  return out;
}

async function trialStep(ctx, listed, out) {
  const c = await ctx.store.get('customers', listed.id); // el paso anterior pudo cambiarla
  if (c?.status !== 'trial') return;
  const o = c.ops || {};
  const now = ctx.now();
  const expire = async () => {
    const at = now.toISOString();
    let done = false;
    await ctx.store.update('customers', c.id, (cur) => {
      done = cur?.status === 'trial'; // pudo pagar entre medias
      return done ? { ...cur, status: 'expired', ops: { ...cur.ops, expiredAt: at } } : undefined;
    });
    if (!done) return;
    out.expired += 1;
    await recordEvent(ctx, 'trial_expired', { id: `trial_expired:${c.id}`, customerId: c.id, channel: c.source?.channel });
  };
  const age = calendarDays(c.confirmedAt || c.createdAt, now);
  if (await reportsPaused(ctx, c)) { if (age >= 14) await expire(); return; }
  if ((o.freeReports || 0) < FREE_REPORTS) { if (age >= TRIAL_MAX_DAYS) await expire(); return; }
  if (calendarDays(o.lastReportAt, now) < 1) return;
  if (!(await canCharge(ctx, c))) {
    // Sin cobro no hay forma de seguir: la prueba espera en vez de caducar.
    await raiseAlert(ctx, { id: 'no-billing', kind: 'config', needsOwner: true, message: 'Trials are ending but Stripe is not set up, so nobody can pay. Trials are on hold until it is.' });
    return;
  }
  await resolveAlert(ctx, 'no-billing');
  const send = async (n, build) => sendEmail(ctx, {
    key: `trial-end:${c.id}:${n}`, to: c.email, customerId: c.id, kind: 'report',
    ...build(ctx.config.brand, c, await call(ctx, 'checkoutUrl', c.id)),
  });
  if (!o.trialEndingAt) {
    if (settled(await send(1, T.trialEnding))) {
      await patchOps(ctx, c.id, { trialEndingAt: now.toISOString() });
      await recordEvent(ctx, 'trial_ending', { id: `trial_ending:${c.id}`, customerId: c.id, channel: c.source?.channel });
      out.trialEnding += 1;
    }
  } else if (!o.trialReminderAt) {
    if (calendarDays(o.trialEndingAt, now) >= REMINDER_DAYS && settled(await send(2, T.trialReminder))) {
      await patchOps(ctx, c.id, { trialReminderAt: now.toISOString() });
      out.reminders += 1;
    }
  } else if (calendarDays(o.trialReminderAt, now) >= REMINDER_DAYS) await expire();
}

async function pastDueStep(ctx, c, out) {
  const o = c.ops || {};
  if (!o.pastDueSince) { await patchOps(ctx, c.id, { pastDueSince: ctx.now().toISOString() }); return; } // el primer aviso lo manda billing
  const days = calendarDays(o.pastDueSince, ctx.now());
  const manage = () => call(ctx, 'manageUrl', c.id);
  const send = (n, mail) => sendEmail(ctx, { key: `past-due:${c.id}:${dayKey(new Date(o.pastDueSince))}:${n}`, to: c.email, customerId: c.id, kind: 'transactional', ...mail });
  if (days >= PAST_DUE_ACCESS_DAYS) {
    if (!o.pastDueStoppedAt && settled(await send(2, T.pastDueStopped(ctx.config.brand, await manage())))) {
      await patchOps(ctx, c.id, { pastDueStoppedAt: ctx.now().toISOString() });
      out.pastDue += 1;
    }
  } else if (days >= PAST_DUE_NOTICE_DAYS && !o.pastDueNoticeAt) {
    const until = addDays(o.pastDueSince, PAST_DUE_ACCESS_DAYS).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
    if (settled(await send(1, T.pastDueReminder(ctx.config.brand, until, await manage())))) {
      await patchOps(ctx, c.id, { pastDueNoticeAt: ctx.now().toISOString() });
      out.pastDue += 1;
    }
  }
}

async function activeStep(ctx, c, out) {
  const o = c.ops || {};
  if (o.pastDueSince) await patchOps(ctx, c.id, { pastDueSince: null, pastDueNoticeAt: null, pastDueStoppedAt: null });
  // Darse de baja del correo no cancela el pago: hay que decírselo una vez.
  if (await reportsPaused(ctx, c)) {
    if (o.pausedNoticeAt || c.cancelAtPeriodEnd) return;
    const r = await sendEmail(ctx, {
      key: `paused:${c.id}:${dayKey(ctx.now())}`, to: c.email, customerId: c.id, kind: 'transactional',
      ...T.pausedButPaying(ctx.config.brand, await call(ctx, 'manageUrl', c.id)),
    });
    if (settled(r)) { await patchOps(ctx, c.id, { pausedNoticeAt: ctx.now().toISOString() }); out.paused += 1; }
  } else if (o.pausedNoticeAt) await patchOps(ctx, c.id, { pausedNoticeAt: null });
}

async function winBackStep(ctx, c, out) {
  if (!c.cancelledAt || c.ops?.winBackAt || c.ops?.erase || !c.reportsSent) return;
  const days = calendarDays(c.cancelledAt, ctx.now());
  if (days < WINBACK_DAYS || days >= RETENTION.cancelled) return;
  if ((await isSuppressed(ctx, c.email)) || !(await canCharge(ctx, c))) return;
  const r = await sendEmail(ctx, {
    key: `winback:${c.id}`, to: c.email, customerId: c.id, kind: 'report',
    ...T.winBack(ctx.config.brand, c, await call(ctx, 'checkoutUrl', c.id)),
  });
  if (settled(r)) { await patchOps(ctx, c.id, { winBackAt: ctx.now().toISOString() }); out.winBack += 1; }
}

// ---- Dinero que no cuadra ----

async function checkBilling({ ctx }) {
  const dup = await ctx.store.list('events', { where: { type: 'duplicate_subscription' }, limit: 100, newestFirst: true });
  for (const e of dup) {
    if (await ctx.store.get('alerts', `dup-sub:${e.id}`)) continue;
    let ok = true;
    try { await call(ctx, 'closeDuplicateSubscription', e.customerId, e.data.subscriptionId); } catch (err) {
      ok = false;
      ctx.log('duplicate_close_error', { error: safeError(err) });
    }
    await raiseAlert(ctx, ok
      ? { id: `dup-sub:${e.id}`, kind: 'refund', data: { customerId: e.customerId }, message: `Closed and refunded a duplicate subscription of ${e.customerId}.` }
      : {
        id: `dup-sub:${e.id}`, kind: 'refund', needsOwner: true, data: { customerId: e.customerId, handOver: true },
        message: `Customer ${e.customerId} has two Stripe subscriptions and closing the extra one failed. Cancel and refund it in Stripe.`,
      });
  }
  return { duplicates: dup.length };
}

// ---- Captación ----

/** El resumen acaba en registros públicos: de otros módulos solo pasan cifras y síes o noes. */
const countsOnly = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => ['number', 'boolean'].includes(typeof v)));

async function runGrowth(run) {
  const { ctx } = run;
  const skipped = run.holdGrowth ? 'balance' : run.summary.pending ? 'customers_first' : !run.hasTime() ? 'time' : null;
  if (skipped) return { skipped };
  const out = {};
  for (const [name, fn] of [['niches', 'runNicheWeek'], ['outreach', 'runOutreachDay']]) {
    if (!run.hasTime()) { out[name] = { skipped: 'time' }; continue; }
    try { out[name] = countsOnly(await call(ctx, fn)); } catch (e) {
      run.summary.errors += 1;
      out[name] = { error: safeError(e) };
      ctx.log('growth_error', { step: name, error: safeError(e) });
    }
  }
  return out;
}

// ---- Privacidad ----

const RETENTION = { pending: 14, cancelled: 90, inbound: 30, counters: 2 };

/** Borra lo personal y deja un resto anónimo para las cuentas. */
export async function erasePersonalData(ctx, customerId) {
  const c = await ctx.store.get('customers', customerId);
  if (!c) return;
  if (c.email) await ctx.store.delete('customer_emails', sha(normEmail(c.email)));
  for (const coll of ['reports', 'outbox']) for (const d of await listAll(ctx, coll, { customerId })) await ctx.store.delete(coll, d.id);
  for (const d of await listAll(ctx, 'inbound', { customerId })) await redactInbound(ctx, d.id);
  await ctx.store.put('customers', customerId, {
    status: c.status, plan: c.plan, source: { channel: c.source?.channel || null }, createdAt: c.createdAt,
    confirmedAt: c.confirmedAt || null, cancelledAt: c.cancelledAt || null, reportsSent: c.reportsSent || 0,
    erasedAt: ctx.now().toISOString(),
  });
}
const redactInbound = (ctx, id) => ctx.store.update('inbound', id, (d) => (d
  ? { status: d.status, action: d.action, at: d.at, customerId: d.customerId, redactedAt: ctx.now().toISOString() } : undefined));

async function cleanUp(run) {
  const { ctx } = run;
  const now = ctx.now();
  const older = (iso, days) => iso && addDays(iso, days) <= now;
  const out = { neverConfirmed: 0, erased: 0, inbound: 0 };
  const pending = (await customersIn(ctx, 'pending')).filter((c) => older(c.createdAt, RETENTION.pending));
  let left = await eachWithin(run, pending, async (c) => {
    if ((await ctx.store.get('customers', c.id))?.status !== 'pending') return; // confirmó ahora mismo
    await erasePersonalData(ctx, c.id);
    await ctx.store.delete('customers', c.id);
    out.neverConfirmed += 1;
  });
  const gone = (await customersIn(ctx, 'cancelled', 'expired'))
    .filter((c) => c.ops?.erase || older(c.status === 'expired' ? c.ops?.expiredAt : c.cancelledAt, RETENTION.cancelled));
  left += await eachWithin(run, gone, async (c) => {
    if (!['cancelled', 'expired'].includes((await ctx.store.get('customers', c.id))?.status)) return;
    await erasePersonalData(ctx, c.id);
    out.erased += 1;
  });
  // Un mensaje legal se conserva hasta entregarlo al dueño.
  const mail = (await listAll(ctx, 'inbound')).filter((d) => !d.redactedAt && older(d.at, RETENTION.inbound));
  left += await eachWithin(run, mail, async (d) => {
    if ((await ctx.store.get('alerts', `legal:${d.id}`))?.status === 'open') return;
    await redactInbound(ctx, d.id);
    out.inbound += 1;
  });
  for (const p of await listAll(ctx, 'pendingActions')) if (older(p.at, RETENTION.inbound)) await ctx.store.delete('pendingActions', p.id);
  for (const d of await listAll(ctx, 'supportCounters')) if (older(d.at, RETENTION.counters)) await ctx.store.delete('supportCounters', d.id);
  return { ...out, left };
}

// ---- Salud ----

async function recordHealth({ ctx, summary }) {
  await ctx.store.put('health', dayKey(ctx.now()), { at: ctx.now().toISOString(), steps: summary.steps, pending: summary.pending, errors: summary.errors });
  return 'ok';
}
