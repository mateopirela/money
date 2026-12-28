// Cobro con la API REST de Stripe. La verdad está en Stripe: cada evento solo dice "mira otra vez",
// se pide la suscripción actual y se ajusta el cliente. Así el orden de llegada da igual.
import { hash, hmac, iguales, nuevoId, ErrorHttp } from '../nucleo/util.js';
import { vecinos } from './vecinos.js';
import { firmar } from './seguridad.js';
import { correo, usd, fecha, fechaHora } from './plantilla.js';
import { terminosOferta } from './oferta.js';

const VERSION = '2025-03-31.basil';
const DIA = 86400000;
export const DIAS_GRACIA = 7;        // con la tarjeta rechazada se sigue contestando este tiempo
const DIAS_HASTA_BAJA = 30;          // y después se cierra la suscripción para no acumular facturas
const VIVAS = ['trialing', 'active', 'past_due', 'unpaid', 'paused'];

function aplanar(o, pre = '', r = new URLSearchParams()) {
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    const n = pre ? `${pre}[${k}]` : k;
    if (typeof v === 'object') aplanar(v, n, r); else r.append(n, String(v));
  }
  return r;
}

export async function stripe(ctx, metodo, ruta, datos, idem) {
  if (!ctx.config.stripeKey) throw Object.assign(new Error('Falta STRIPE_SECRET_KEY'), { sinClave: true });
  const cuerpo = datos && aplanar(datos).toString();
  const enUrl = metodo === 'GET' && cuerpo;
  const r = await ctx.fetch(`https://api.stripe.com/v1/${ruta}${enUrl ? `?${cuerpo}` : ''}`, {
    method: metodo,
    headers: { authorization: `Bearer ${ctx.config.stripeKey}`, 'Stripe-Version': VERSION,
      ...(enUrl || !cuerpo ? {} : { 'content-type': 'application/x-www-form-urlencoded' }), ...(idem ? { 'Idempotency-Key': idem } : {}) },
    body: enUrl || !cuerpo ? undefined : cuerpo, signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  // httpStripe y no `estado`: el enrutador enseñaría el mensaje al visitante.
  if (!r.ok) throw Object.assign(new Error(`Stripe ${metodo} ${ruta.split('/')[0]}: HTTP ${r.status} ${j.error?.code ?? j.error?.type ?? ''}`), { httpStripe: r.status, codigo: j.error?.code });
  return j;
}

// Deja un hallazgo para la vigilancia del operador (lee el ajuste alertas_operador).
export async function alertar(ctx, clave, mensaje, gravedad = 'aviso', extra = {}) {
  await ctx.db.tx(async (t) => {
    await t.filas(`insert into ajustes (clave, valor) values ('alertas_operador','[]') on conflict do nothing`);
    const { valor } = await t.una(`select valor from ajustes where clave='alertas_operador' for update`);
    const lista = (Array.isArray(valor) ? valor : []).filter((x) => x?.clave !== clave).slice(-199);
    await t.filas(`update ajustes set valor=$1, actualizado=$2 where clave='alertas_operador'`,
      [JSON.stringify([...lista, { clave, mensaje, gravedad, creado: ctx.ahora().toISOString(), ...extra }]), ctx.ahora()]);
  });
}

const clientePorId = (ctx, id) => ctx.db.una('select * from clientes where id=$1', [id]);
const enlaceCancelar = (ctx, c) => `${ctx.config.urlPublica}/cancel/${firmar(ctx, 'cancelar', c.id)}`;
const avisarPorCorreo = (ctx, c, clave, asunto, parrafos, boton) =>
  ctx.avisar({ clave, canal: 'email', para: c.email, clienteId: c.id, asunto, ...correo(ctx, parrafos, boton) });

/** Crea (o reutiliza) la página de pago. Quien ya tuvo prueba vuelve sin prueba y paga ese día. */
export async function crearPago(ctx, clienteId) {
  const c = await clientePorId(ctx, clienteId);
  if (!c || c.borrado) throw new ErrorHttp(404, 'Account not found');
  if (['prueba', 'activo', 'pausado'].includes(c.estado)) return { url: `${ctx.config.urlPublica}/panel/billing` }; // nunca dos suscripciones
  if (await ctx.ajuste('freno_altas', false) === true || await ctx.ajuste('freno_general', false) === true) throw new ErrorHttp(503, 'New signups are paused right now.');
  const { config } = ctx;
  const ahora = ctx.ahora();
  const oferta = terminosOferta(ctx, c);
  const mensual = Math.round(config.precioMensualUsd * 100), instalacion = oferta.instalacion ? Math.round(config.precioInstalacionUsd * 100) : 0;
  if (c.stripe_sesion_url && new Date(c.stripe_sesion_expira) - ahora > 10 * 60000 && c.precio_centimos === mensual && c.instalacion_centimos === instalacion) return { url: c.stripe_sesion_url };
  const precio = (centimos, nombre, mes) => ({ quantity: 1, price_data: { currency: 'usd', unit_amount: centimos, product_data: { name: nombre }, ...(mes ? { recurring: { interval: 'month' } } : {}) } });
  const meta = { cliente_id: c.id, instalacion: !instalacion ? 'no' : oferta.prueba ? 'al_acabar_prueba' : 'ahora' };
  const datos = {
    mode: 'subscription', payment_method_collection: 'always', payment_method_types: ['card'], client_reference_id: c.id, metadata: meta,
    ...(c.stripe_cliente ? { customer: c.stripe_cliente } : { customer_email: c.email }),
    line_items: [precio(mensual, `${config.marca}: monthly service`, true),
      // En Checkout una partida única se cobra en la primera factura, así que con prueba va aparte (asegurarInstalacion).
      ...(instalacion && !oferta.prueba ? [precio(instalacion, 'One-time setup')] : [])],
    subscription_data: { metadata: { cliente_id: c.id }, ...(oferta.prueba ? { trial_period_days: config.diasPrueba } : {}) },
    custom_text: { submit: { message: oferta.resumen } },
    success_url: `${config.urlPublica}/start/done`, cancel_url: `${config.urlPublica}/start/resume/${firmar(ctx, 'retomar', c.id)}`,
  };
  const s = await stripe(ctx, 'POST', 'checkout/sessions', datos, `pago:${c.id}:${hash(JSON.stringify(datos)).slice(0, 12)}:${ahora.toISOString().slice(0, 13)}`);
  await ctx.db.filas(`update clientes set stripe_sesion=$2, stripe_sesion_url=$3, stripe_sesion_expira=$4, precio_centimos=$5, instalacion_centimos=$6, cancelacion_pedida=null where id=$1`,
    [c.id, s.id, s.url, new Date((s.expires_at ?? ahora / 1000 + 86400) * 1000), mensual, instalacion]);
  return { url: s.url };
}

// La instalación es una partida pendiente atada a la suscripción: entra en la siguiente factura, la del fin de la prueba.
async function asegurarInstalacion(ctx, c, sub) {
  if (c.instalacion_item || c.instalacion_pagada || !c.instalacion_centimos) return;
  const ya = await stripe(ctx, 'GET', 'invoiceitems', { customer: sub.customer, pending: true, limit: 100 });
  const item = (ya.data ?? []).find((x) => x.metadata?.concepto === 'instalacion') ?? await stripe(ctx, 'POST', 'invoiceitems',
    { customer: sub.customer, subscription: sub.id, amount: c.instalacion_centimos, currency: 'usd', description: 'One-time setup', metadata: { concepto: 'instalacion', cliente_id: c.id } },
    `instalacion:${sub.id}`);
  await ctx.db.filas('update clientes set instalacion_item=$2 where id=$1', [c.id, item.id]);
}
// Al cancelar durante la prueba hay que borrarla: si no, Stripe la cobraría en la factura final.
async function quitarInstalacion(ctx, c) {
  if (!c.instalacion_item || c.instalacion_pagada) return;
  try { await stripe(ctx, 'DELETE', `invoiceitems/${c.instalacion_item}`); } catch (e) {
    if (e.httpStripe !== 404 && e.httpStripe !== 400) throw e; // 400: ya está en una factura
  }
  await ctx.db.filas('update clientes set instalacion_item=null where id=$1', [c.id]);
}

const seg = (n) => (n ? new Date(n * 1000) : null);

function estadoPara(ctx, c, sub, impagoDesde) {
  switch (sub.status) {
    case 'trialing': return 'prueba';
    case 'active': return 'activo';
    case 'past_due': return c.estado === 'pausado' || ctx.ahora() - impagoDesde >= DIAS_GRACIA * DIA ? 'pausado' : 'activo';
    case 'unpaid': case 'paused': return 'pausado';
    case 'canceled': return 'cancelado';
    case 'incomplete_expired': return c.estado === 'pendiente_pago' ? 'pendiente_pago' : 'cancelado';
    default: return c.estado; // incomplete: aún se está pagando
  }
}

/** Lee la suscripción en Stripe y deja al cliente en el estado que corresponde. Repetible. */
export async function sincronizar(ctx, subId, clienteId = null, intento = 1) {
  const sub = await stripe(ctx, 'GET', `subscriptions/${encodeURIComponent(subId)}`);
  let c = await ctx.db.una('select * from clientes where stripe_suscripcion=$1', [sub.id]);
  if (!c) c = await clientePorId(ctx, sub.metadata?.cliente_id ?? clienteId);
  if (!c) return { sinCliente: true };
  if (c.stripe_suscripcion && c.stripe_suscripcion !== sub.id) {
    if (!VIVAS.includes(sub.status)) return { antigua: true };
    if (['prueba', 'activo', 'pausado'].includes(c.estado)) { // pagó dos veces: se queda la primera
      await stripe(ctx, 'DELETE', `subscriptions/${sub.id}`);
      await alertar(ctx, `stripe:doble:${sub.id}`, `El cliente ${c.id} abrió dos suscripciones; se canceló la segunda. Revisar en Stripe si hubo cobro que devolver.`, 'critica', { clienteId: c.id, necesitaDueno: true });
      return { duplicada: true };
    }
  } else if (c.estado === 'cancelado' && c.stripe_suscripcion === sub.id && sub.status !== 'canceled') return { terminada: true }; // en Stripe cancelar es definitivo
  if (c.borrado && sub.status !== 'canceled') { await stripe(ctx, 'DELETE', `subscriptions/${sub.id}`); return { borrado: true }; }

  const ahora = ctx.ahora();
  const impago = ['past_due', 'unpaid'].includes(sub.status) ? new Date(c.impago_desde ?? ahora) : null;
  const estado = estadoPara(ctx, c, sub, impago);
  const p = sub.items?.data?.[0] ?? sub;
  const cancela = sub.status === 'canceled' ? null : seg(sub.cancel_at) ?? (sub.cancel_at_period_end ? seg(p.current_period_end) : null);
  if (sub.status === 'trialing' && !cancela && !c.cancelacion_pedida) await asegurarInstalacion(ctx, c, sub);
  else if (sub.status === 'canceled' || (sub.status === 'trialing' && cancela)) await quitarInstalacion(ctx, c);

  // Solo quien consigue cambiar el estado ejecuta sus efectos, aunque lleguen dos eventos a la vez.
  const cambio = await ctx.db.una(
    `update clientes set estado=$3, stripe_cliente=$4, stripe_suscripcion=$5, prueba_hasta=$6, periodo_desde=$7, periodo_hasta=$8, cancela_el=$9, impago_desde=$10,
       stripe_revisado=$11, stripe_sesion_url=null, actualizado=case when estado <> $3 then $11 else actualizado end where id=$1 and estado=$2 returning id`,
    [c.id, c.estado, estado, sub.customer, sub.id, seg(sub.trial_end), seg(p.current_period_start), seg(p.current_period_end), cancela, impago, ahora]);
  if (!cambio) { // otro evento cambió el estado mientras tanto: se vuelve a leer
    if (intento >= 4) throw new Error(`Cambios a la vez en el cliente ${c.id}`);
    return sincronizar(ctx, subId, clienteId, intento + 1);
  }
  const antes = c.estado;
  c = await clientePorId(ctx, c.id);
  return { estado, antes, cliente: c };
}

// Lo que ocurre al entrar en cada estado. Un fallo de teléfono nunca devuelve error a Stripe: lo repiten las rutinas.
async function efectos(ctx, r) {
  if (!r.cliente || r.antes === r.estado) return;
  const c = r.cliente, { antes } = r;
  if (['prueba', 'activo'].includes(r.estado) && !['prueba', 'activo'].includes(antes)) {
    if (c.lead_id) await ctx.db.filas(`update leads set estado='cliente', actualizado=$2 where id=$1`, [c.lead_id, ctx.ahora()]);
    if (antes === 'pausado') await avisarPorCorreo(ctx, c, `reanudado:${c.stripe_suscripcion}:${fecha(ctx.ahora())}`, 'Payment received, your line is coming back on',
      ['Your payment went through and we are turning your receptionist back on.', 'Check the number and the forwarding steps in your account: if the number changed, call forwarding has to point to the new one.'], [`${ctx.config.urlPublica}/panel`, 'Open your account']);
    else await bienvenida(ctx, c);
    try { await vecinos.aprovisionarCliente(ctx, c.id); } catch (e) { console.error('aprovisionarCliente:', e.message); }
  }
  if (['pausado', 'cancelado'].includes(r.estado)) {
    try { await vecinos.liberarCliente(ctx, c.id); } catch (e) { console.error('liberarCliente:', e.message); }
    if (c.borrado) return;
    if (r.estado === 'pausado') await avisarPorCorreo(ctx, c, `pausado:${c.stripe_suscripcion}:${fecha(c.impago_desde ?? ctx.ahora())}`, 'Your receptionist is paused',
      ['We could not charge your card, so your receptionist has stopped answering calls.', 'Turn off call forwarding on your phone so callers reach you directly. Update your card and pay the open invoice to turn the receptionist back on.',
        `If nothing changes, the subscription closes by itself ${DIAS_HASTA_BAJA} days after the first failed payment.`], [`${ctx.config.urlPublica}/panel/billing`, 'Update your card']);
    else await avisarPorCorreo(ctx, c, `cancelado:${c.stripe_suscripcion}`, 'Your subscription has ended',
      ['Your subscription has ended and your card will not be charged again.', 'Turn off call forwarding on your business phone now, or callers will reach a number that no longer answers.',
        'You can still sign in to read, download or delete your call records.'], [`${ctx.config.urlPublica}/panel`, 'Open your account']);
  }
}

const bienvenida = (ctx, c) => {
  const o = terminosOferta(ctx, c, c.estado === 'prueba' ? c.prueba_hasta : null);
  return avisarPorCorreo(ctx, c, `bienvenida:${c.stripe_suscripcion}`, `Welcome to ${ctx.config.marca}: your subscription terms`, [
    `Hi ${c.contacto_nombre || 'there'}, thanks for signing up ${c.nombre_negocio}.`,
    'We are setting up your phone number now. You will get another email with the number and the steps to forward your missed calls.',
    `Please keep this for your records. ${o.resumen}`, `To cancel, open this link at any time and confirm: ${enlaceCancelar(ctx, c)}`,
  ], [`${ctx.config.urlPublica}/panel`, 'Open your account']);
};

export async function sincronizarYActuar(ctx, subId, clienteId) {
  const r = await sincronizar(ctx, subId, clienteId);
  await efectos(ctx, r);
  return r;
}

/** Baja: en prueba o con pago pendiente es inmediata; si no, al final del periodo ya pagado. */
export async function cancelar(ctx, clienteId, { inmediata = false } = {}) {
  const c = await ctx.db.una('update clientes set cancelacion_pedida=coalesce(cancelacion_pedida, $2) where id=$1 returning *', [clienteId, ctx.ahora()]);
  if (!c.stripe_suscripcion) {
    await ctx.db.filas(`update clientes set estado='cancelado', actualizado=$2 where id=$1 and estado='pendiente_pago'`, [c.id, ctx.ahora()]);
    if (c.stripe_sesion && ctx.config.stripeKey) await stripe(ctx, 'POST', `checkout/sessions/${c.stripe_sesion}/expire`).catch(() => {});
    return { cuando: ctx.ahora(), inmediata: true };
  }
  if (c.estado === 'cancelado') return { cuando: null, inmediata: true };
  try {
    const sub = await stripe(ctx, 'GET', `subscriptions/${c.stripe_suscripcion}`);
    const ya = inmediata || sub.status !== 'active';
    if (ya && sub.status !== 'canceled') { await quitarInstalacion(ctx, c); await stripe(ctx, 'DELETE', `subscriptions/${sub.id}`); }
    else if (sub.status === 'active' && !sub.cancel_at_period_end) await stripe(ctx, 'POST', `subscriptions/${sub.id}`, { cancel_at_period_end: true });
    const r = await sincronizarYActuar(ctx, sub.id);
    const f = r.cliente ?? await clientePorId(ctx, c.id);
    if (!ya && !c.borrado) await avisarPorCorreo(ctx, f, `baja:${sub.id}:${ctx.ahora().toISOString().slice(0, 10)}`, 'Your cancellation is confirmed',
      [`Your subscription ends on ${fechaHora(f.cancela_el, f.zona_horaria)}. Your card will not be charged again.`, 'Your receptionist keeps answering until then. Turn off call forwarding on that day.', 'Changed your mind? You can undo this in your account before that date.'],
      [`${ctx.config.urlPublica}/panel/billing`, 'Open billing']);
    return { cuando: ya ? ctx.ahora() : f.cancela_el, inmediata: ya };
  } catch (e) { // la petición ya está guardada: reconciliar-stripe la termina
    await alertar(ctx, `stripe:baja:${c.id}`, `La baja del cliente ${c.id} no se pudo completar en Stripe; se reintenta cada hora.`, 'critica', { clienteId: c.id });
    return { pendiente: true };
  }
}
export async function reactivar(ctx, c) {
  if (c.estado !== 'activo' || !c.stripe_suscripcion) throw new ErrorHttp(409, 'This subscription cannot be resumed.');
  await stripe(ctx, 'POST', `subscriptions/${c.stripe_suscripcion}`, { cancel_at_period_end: false });
  await ctx.db.filas('update clientes set cancelacion_pedida=null where id=$1', [c.id]);
  await sincronizarYActuar(ctx, c.stripe_suscripcion);
}

/** Portal de Stripe solo para tarjeta y facturas: la baja se hace en nuestro panel, que también quita la instalación pendiente. */
export async function portal(ctx, c) {
  if (!c.stripe_cliente) throw new ErrorHttp(409, 'There is no billing account yet.');
  let conf = await ctx.ajuste('stripe_portal');
  if (!conf) {
    conf = (await stripe(ctx, 'POST', 'billing_portal/configurations', {
      business_profile: { privacy_policy_url: `${ctx.config.urlPublica}/privacy`, terms_of_service_url: `${ctx.config.urlPublica}/terms` },
      features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, subscription_cancel: { enabled: false }, customer_update: { enabled: true, allowed_updates: ['address', 'tax_id'] } },
    }, 'portal:v1')).id;
    await ctx.fijarAjuste('stripe_portal', conf);
  }
  return (await stripe(ctx, 'POST', 'billing_portal/sessions', { customer: c.stripe_cliente, configuration: conf, return_url: `${ctx.config.urlPublica}/panel/billing` })).url;
}

export function firmaValida(ctx, crudo, cabecera, tolerancia = 300) {
  if (!ctx.config.stripeWebhookSecret) return false;
  const partes = String(cabecera ?? '').split(',').map((x) => x.trim().split('='));
  const t = partes.find(([k]) => k === 't')?.[1];
  if (!/^\d+$/.test(t ?? '') || Math.abs(ctx.ahora() / 1000 - Number(t)) > tolerancia) return false;
  const buena = hmac(ctx.config.stripeWebhookSecret, Buffer.concat([Buffer.from(`${t}.`), crudo]));
  return partes.some(([k, v]) => k === 'v1' && iguales(v, buena));
}

const subDeFactura = (f) => { const s = f.parent?.subscription_details?.subscription ?? f.subscription; return typeof s === 'object' && s ? s.id : s; };

async function avisoFinPrueba(ctx, c, dias) {
  if (!c.prueba_hasta || c.cancela_el || c.estado !== 'prueba') return;
  const total = (c.precio_centimos + (c.instalacion_pagada ? 0 : c.instalacion_centimos ?? 0)) / 100;
  await avisarPorCorreo(ctx, c, `fin-prueba:${dias}:${c.stripe_suscripcion}`, `Your trial ends ${fecha(c.prueba_hasta, c.zona_horaria)}: ${usd(total)} will be charged`, [
    `Your ${ctx.config.marca} trial for ${c.nombre_negocio} ends on ${fechaHora(c.prueba_hasta, c.zona_horaria)}.`,
    `We will then charge your card ${usd(total)}${c.instalacion_centimos && !c.instalacion_pagada ? `: ${usd(c.instalacion_centimos / 100)} one-time setup plus ${usd(c.precio_centimos / 100)} for the first month` : ' for the first month'}. After that it renews at ${usd(c.precio_centimos / 100)} every month until you cancel.`,
    'If you want to continue, there is nothing to do. If you do not, cancel before that date and you will not be charged.'], [enlaceCancelar(ctx, c), 'Cancel my trial']);
}

async function procesar(ctx, ev) {
  const o = ev.data.object;
  switch (ev.type) {
    case 'checkout.session.completed': {
      if (o.mode !== 'subscription' || !o.subscription) return;
      const id = o.metadata?.cliente_id ?? o.client_reference_id;
      const r = await sincronizarYActuar(ctx, o.subscription, id);
      if (o.metadata?.instalacion === 'ahora' && o.payment_status === 'paid' && !r.duplicada) await ctx.db.filas('update clientes set instalacion_pagada=coalesce(instalacion_pagada,$2) where id=$1', [id, ctx.ahora()]);
      return;
    }
    case 'customer.subscription.created': case 'customer.subscription.updated': case 'customer.subscription.deleted':
    case 'customer.subscription.paused': case 'customer.subscription.resumed':
      return void await sincronizarYActuar(ctx, o.id);
    case 'customer.subscription.trial_will_end': {
      const r = await sincronizarYActuar(ctx, o.id);
      if (r.cliente) await avisoFinPrueba(ctx, r.cliente, 3);
      return;
    }
    case 'invoice.paid': {
      const s = subDeFactura(o); if (!s) return;
      const r = await sincronizarYActuar(ctx, s);
      const item = r.cliente?.instalacion_item;
      const lleva = (o.lines?.data ?? []).some((l) => l.metadata?.concepto === 'instalacion' || (item && [l.invoice_item, l.parent?.invoice_item_details?.invoice_item].includes(item)));
      if (r.cliente && lleva) await ctx.db.filas('update clientes set instalacion_pagada=coalesce(instalacion_pagada,$2), instalacion_item=null where id=$1', [r.cliente.id, ctx.ahora()]);
      return;
    }
    case 'invoice.payment_failed': {
      const s = subDeFactura(o); if (!s) return;
      const r = await sincronizarYActuar(ctx, s);
      if (r.cliente?.estado === 'activo' && r.cliente.impago_desde) {
        await avisarPorCorreo(ctx, r.cliente, `impago:${o.id}`, 'Your card was declined', [
          `We tried to charge ${usd((o.amount_due ?? 0) / 100)} for your ${ctx.config.marca} subscription and the card was declined.`,
          `Your receptionist keeps answering for now. Please update your card by ${fecha(new Date(new Date(r.cliente.impago_desde).getTime() + DIAS_GRACIA * DIA), r.cliente.zona_horaria)}, or it will be paused.`],
        [`${ctx.config.urlPublica}/panel/billing`, 'Update your card']);
      }
      return;
    }
    case 'charge.dispute.created':
      return alertar(ctx, `stripe:disputa:${o.id}`, `Disputa de cobro ${o.id} por ${usd((o.amount ?? 0) / 100)} (${o.reason ?? 'sin motivo'}). Hay que responder en Stripe antes de ${o.evidence_details?.due_by ? seg(o.evidence_details.due_by).toISOString().slice(0, 10) : 'la fecha límite'}.`, 'critica', { disputa: o.id, cargo: o.charge, necesitaDueno: true });
  }
}

async function procesarGuardado(ctx, id) {
  const f = await ctx.db.una(`update eventos_externos set intentos=intentos+1 where id=$1 and estado <> 'procesado' returning *`, [id]);
  if (!f) return true;
  try {
    await procesar(ctx, f.payload);
    await ctx.db.filas(`update eventos_externos set estado='procesado', procesado=$2, error=null where id=$1`, [id, ctx.ahora()]);
    return true;
  } catch (e) {
    console.error(`stripe ${f.tipo}:`, e.message);
    await ctx.db.filas(`update eventos_externos set estado='error', error=$2 where id=$1`, [id, String(e.message).slice(0, 500)]);
    return f.intentos >= 5; // a partir de ahí Stripe deja de insistir y sigue la rutina
  }
}

export async function webhook(ctx, req) {
  if (!firmaValida(ctx, req.crudo, req.cabeceras['stripe-signature'])) return { estado: 400, json: { error: 'bad signature' } };
  const ev = req.json();
  if (!ev?.id || !ev.type || !ev.data?.object) return { estado: 400, json: { error: 'bad event' } };
  const id = `stripe:${ev.id}`;
  await ctx.db.filas(`insert into eventos_externos (id, origen, tipo, payload, creado) values ($1,'stripe',$2,$3,$4) on conflict (id) do nothing`, [id, ev.type, JSON.stringify(ev), ctx.ahora()]);
  return await procesarGuardado(ctx, id) ? { json: { ok: true } } : { estado: 500, json: { error: 'retry' } };
}

/** Cada hora: eventos atascados, bajas pendientes y avisos. Cada cliente se compara con Stripe una vez al día. */
export async function reconciliar(ctx) {
  const ahora = ctx.ahora(), hace = (ms) => new Date(ahora.getTime() - ms);
  const r = { eventos: 0, revisados: 0, recuperados: 0, avisos: 0, errores: 0 };
  const intentar = async (fn, clave, c) => { try { return await fn(); } catch (e) { r.errores++; console.error('reconciliar-stripe:', e.message); if (c) await alertar(ctx, clave, `No se pudo revisar en Stripe al cliente ${c.id}: ${e.message}`, 'aviso', { clienteId: c.id }); } };
  if (ctx.config.stripeKey) {
    for (const e of await ctx.db.filas(`select id from eventos_externos where origen='stripe' and estado in ('recibido','error') and creado < $1 and creado > $2 and intentos < 60 order by creado limit 50`, [hace(5 * 60000), hace(30 * DIA)])) {
      if (await procesarGuardado(ctx, e.id)) r.eventos++;
    }
    for (const c of await ctx.db.filas(`select * from clientes where cancelacion_pedida is not null and cancela_el is null and estado in ('prueba','activo','pausado')`)) await intentar(() => cancelar(ctx, c.id, { inmediata: Boolean(c.borrado) }), `stripe:revisar:${c.id}`, c);
    // Pagó y el aviso se perdió: se mira la página de pago.
    for (const c of await ctx.db.filas(`select * from clientes where estado in ('pendiente_pago','cancelado') and stripe_sesion is not null and stripe_sesion_expira > $1 and stripe_sesion_expira < $2`, [hace(3 * DIA), new Date(ahora.getTime() + 23.5 * 3600000)])) {
      await intentar(async () => {
        const s = await stripe(ctx, 'GET', `checkout/sessions/${c.stripe_sesion}`);
        if (s.status === 'complete' && s.subscription && s.subscription !== c.stripe_suscripcion) { await procesar(ctx, { type: 'checkout.session.completed', data: { object: s } }); r.recuperados++; }
      }, `stripe:revisar:${c.id}`, c);
    }
    for (const c of await ctx.db.filas(`select * from clientes where stripe_suscripcion is not null and (estado in ('prueba','activo','pausado')) and
        (stripe_revisado is null or stripe_revisado < $1 or impago_desde < $2) order by stripe_revisado nulls first limit 200`, [hace(DIA), hace(DIAS_GRACIA * DIA)])) {
      await intentar(async () => {
        const x = await sincronizarYActuar(ctx, c.stripe_suscripcion);
        if (x.estado === 'pausado' && x.cliente.impago_desde && ahora - new Date(x.cliente.impago_desde) > DIAS_HASTA_BAJA * DIA) await cancelar(ctx, c.id, { inmediata: true });
      }, `stripe:revisar:${c.id}`, c);
      r.revisados++;
    }
  }
  // Una línea viva de alguien que ya no paga cuesta dinero: se insiste.
  for (const c of await ctx.db.filas(`select distinct c.id from clientes c join lineas l on l.cliente_id=c.id where c.estado in ('pausado','cancelado') and l.estado='activa' and c.actualizado < $1`, [hace(15 * 60000)])) await intentar(() => vecinos.liberarCliente(ctx, c.id));
  // Visa pide avisar 7 días antes del primer cobro; el evento trial_will_end de Stripe llega 3 días antes.
  for (const c of await ctx.db.filas(`select * from clientes where estado='prueba' and cancela_el is null and prueba_hasta > $1 and prueba_hasta < $2`, [new Date(ahora.getTime() + 3.5 * DIA), new Date(ahora.getTime() + 7.5 * DIA)])) { await avisoFinPrueba(ctx, c, 7); r.avisos++; }
  await recordarAltas(ctx, hace);
  await recordatorioAnual(ctx, ahora);
  return r;
}

// Alta a medias: un solo recordatorio por dirección, nunca más.
async function recordarAltas(ctx, hace) {
  for (const c of await ctx.db.filas(`select c.* from clientes c where estado='pendiente_pago' and stripe_sesion is not null and creado < $1 and creado > $2
      and not exists (select 1 from supresion s where s.valor in (c.email, split_part(c.email,'@',2)))
      and not exists (select 1 from clientes o where o.email=c.email and o.estado <> 'pendiente_pago')`, [hace(3 * 3600000), hace(3 * DIA)])) {
    await avisarPorCorreo(ctx, c, `alta-a-medias:${hash(c.email).slice(0, 24)}`, `Your ${ctx.config.marca} signup is not finished`,
      [`You started a trial for ${c.nombre_negocio} but the last step was not completed, so nothing is active and your card has not been charged.`, 'You can pick up where you left off. This is the only reminder we will send.'],
      [`${ctx.config.urlPublica}/start/resume/${firmar(ctx, 'retomar', c.id)}`, 'Finish signing up']);
  }
}
// California exige recordar una vez al año qué se paga y cómo se cancela.
async function recordatorioAnual(ctx, ahora) {
  for (const c of await ctx.db.filas(`select * from clientes where estado='activo' and cancela_el is null and creado < $1`, [new Date(ahora.getTime() - 350 * DIA)])) {
    const n = Math.floor((ahora - new Date(c.creado) + 15 * DIA) / (365 * DIA));
    if (n >= 1) await avisarPorCorreo(ctx, c, `anual:${c.id}:${n}`, 'Yearly reminder about your subscription',
      [`${c.nombre_negocio} has an active ${ctx.config.marca} subscription (AI phone receptionist).`, `Your card is charged ${usd(c.precio_centimos / 100)} every month until you cancel. You can cancel online at any time.`], [enlaceCancelar(ctx, c), 'Cancel my subscription']);
  }
}
