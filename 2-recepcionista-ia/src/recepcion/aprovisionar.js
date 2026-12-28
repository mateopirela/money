// Alta de una línea. Cada paso guarda su resultado antes del siguiente: se puede cortar en cualquier punto y repetir
// sin comprar dos números ni pagar dos veces el crédito.
import { e164, hash, nuevoId } from '../nucleo/util.js';
import { alertar, anotarLinea, avisarDueno, urlPanel, lista, obtenerCliente, secretoLinea, telefonoTransferencia } from './comun.js';
import { instruccionesDesvio } from './desvio.js';
import { declaraciones } from './habilidades.js';
import { construirPrompt, construirPromptDemo, hechos, saludo, saludoDemo } from './prompt.js';

export const USD_NUMERO = 3;
const CREDITO_INICIAL_USD = 2; // con el número suma 5: cabe en el tope diario por defecto. credito-lineas repone según uso.
const BLOQUEO_MIN = 5;
const ANO_S = 31536000;

const buscarLista = (d) => { const l = Array.isArray(d) ? d : Object.values(d ?? {}).find(Array.isArray); if (!l) throw new Error('AgentLine devolvió una lista con forma desconocida'); return l; };
export const leerNumero = (d) => ({ id: d?.id ?? d?.number_id ?? d?.number?.id ?? null, numero: e164(d?.phone_number ?? d?.number?.phone_number ?? d?.number), renueva: d?.renews_at ?? d?.number?.renews_at ?? null });
const sinResolver = (r) => { if (r.pendiente) throw Object.assign(new Error('treg sigue procesando la petición'), { reintentable: true }); return r; };

function comoEsLaVoz(ctx, linea, cliente) {
  if (linea.tipo === 'demo') return { system_prompt: construirPromptDemo(ctx.config), initial_greeting: saludoDemo(ctx.config), owner_phone: null };
  const perfil = { ...cliente.perfil, nombre: cliente.perfil?.nombre || cliente.nombre_negocio };
  const owner_phone = telefonoTransferencia(cliente);
  return { system_prompt: construirPrompt(perfil, { transferencia: Boolean(owner_phone) }), initial_greeting: saludo(perfil), owner_phone, ...(perfil.voz ? { voice_id: String(perfil.voz) } : {}) };
}
const datosDe = (linea, cliente) => (linea.tipo === 'demo' ? {} : hechos({ ...cliente.perfil, nombre: cliente.perfil?.nombre || cliente.nombre_negocio }));
// El trimestre entra en la huella para volver a guardar el conocimiento antes de que caduque.
const huellaDe = (ctx, linea, cliente) => hash(JSON.stringify([comoEsLaVoz(ctx, linea, cliente), datosDe(linea, cliente), declaraciones(linea.tipo),
  ctx.config.urlPublica, ctx.ahora().getUTCFullYear(), Math.floor(ctx.ahora().getUTCMonth() / 3)]));

async function publicarHabilidades(ctx, linea) {
  await ctx.treg.llamar('agentline.abilities.set', { metodo: 'PUT', query: { agent_id: linea.agente_id }, clienteId: linea.cliente_id ?? undefined, datos: { mode: 'on', abilities: declaraciones(linea.tipo) } });
}
async function publicarConocimiento(ctx, linea, cliente) {
  // Claves fijas y siempre todas: treg no ofrece borrar, así que una tarifa retirada se pisa con "no publicada".
  for (const [key, text] of Object.entries(datosDe(linea, cliente))) {
    await ctx.treg.llamar('agentline.knowledge.remember', { metodo: 'POST', query: { agent_id: linea.agente_id }, clienteId: linea.cliente_id ?? undefined,
      datos: { key, text: `${key.replace(/_/g, ' ')}: ${text}`.slice(0, 1000), kind: 'static', ttl_seconds: ANO_S } });
  }
}

const PASOS = [
  ['agente', (l) => !l.agente_id, async (ctx, l, cliente) => {
    const name = `Reception ${l.id}`, comun = { clienteId: l.cliente_id ?? undefined };
    const previo = buscarLista((await ctx.treg.llamar('agentline.agents.list', comun)).datos).find((a) => a.name === name);
    const { owner_phone, ...voz } = comoEsLaVoz(ctx, l, cliente);
    const id = previo?.id ?? sinResolver(await ctx.treg.llamar('agentline.agents.create', { ...comun, metodo: 'POST', idem: `agente:${l.id}`,
      datos: { name, ...voz, ...(owner_phone ? { owner_phone } : {}) } })).datos?.id;
    if (!id) throw new Error('AgentLine no devolvió el id del agente');
    await ctx.db.filas('update lineas set agente_id=$2 where id=$1', [l.id, id]);
  }],
  // El webhook va antes que las habilidades: AgentLine las prueba contra él y retira las que no responden.
  ['webhook', (l) => !l.detalle.webhook, async (ctx, l) => {
    await ctx.treg.llamar('agentline.webhooks.set', { metodo: 'POST', clienteId: l.cliente_id ?? undefined,
      datos: { agent_id: l.agente_id, url: `${ctx.config.urlPublica}/webhooks/agentline/${l.id}`, secret: secretoLinea(ctx, l.id), signature_header: 'X-Webhook-Signature' } });
    await anotarLinea(ctx, l.id, { webhook: true });
  }],
  ['voz', (l) => !l.detalle.huella, async (ctx, l, cliente) => {
    const huella = huellaDe(ctx, l, cliente);
    await publicarVoz(ctx, l, cliente);
    await anotarLinea(ctx, l.id, { huella });
  }],
  ['numero', (l) => !l.numero_id, comprarNumero],
  ['credito', (l) => l.detalle.credito_alta !== l.numero_id, async (ctx, l) => {
    await ponerCredito(ctx, l, CREDITO_INICIAL_USD, 'alta');
    await anotarLinea(ctx, l.id, { credito_alta: l.numero_id });
  }],
  ['activar', (l) => l.estado !== 'activa', (ctx, l) => ctx.db.filas(
    `update lineas set estado='activa', desvio_verificado=null, detalle = detalle || $2::jsonb where id=$1`, [l.id, JSON.stringify({ activada: ctx.ahora().toISOString(), fallos: 0, error: null })])],
  ['avisar', (l) => l.tipo === 'cliente' && l.detalle.avisada !== l.numero_id, async (ctx, l, cliente) => {
    await avisarAlta(ctx, l, cliente);
    await anotarLinea(ctx, l.id, { avisada: l.numero_id });
  }],
];

async function publicarVoz(ctx, l, cliente) {
  await ctx.treg.llamar('agentline.agents.update', { metodo: 'PATCH', query: { agent_id: l.agente_id }, datos: comoEsLaVoz(ctx, l, cliente), clienteId: l.cliente_id ?? undefined });
  await publicarHabilidades(ctx, l);
  await publicarConocimiento(ctx, l, cliente);
}

async function comprarNumero(ctx, l, cliente) {
  const comun = { clienteId: l.cliente_id ?? undefined };
  // Una compra sin respuesta puede haberse hecho: antes de pagar se mira siempre qué tiene ya el agente.
  const existente = async () => buscarLista((await ctx.treg.llamar('agentline.numbers.list', comun)).datos)
    .filter((n) => n.agent_id === l.agente_id && !['released', 'inactive', 'cancelled'].includes(n.status)).map(leerNumero).find((n) => n.id && n.numero);
  const comprar = (area_code, clave) => ctx.treg.llamar('agentline.numbers.buy', { ...comun, metodo: 'POST', maxUsd: USD_NUMERO, idem: `numero:${l.id}:${l.detalle.alta ?? 1}:${clave}`,
    datos: { agent_id: l.agente_id, country: 'US', number_type: 'local', ...(area_code ? { area_code } : {}) } });
  let n = await existente();
  const area = l.detalle.sin_prefijo ? null : (l.tipo === 'demo' ? await ctx.ajuste('demo_prefijo') : e164(cliente?.telefono_negocio)?.slice(2, 5)) ?? null;
  if (!n && area) {
    try { n = leerNumero(sinResolver(await comprar(area, 'zona')).datos); } catch (e) {
      // Solo se cambia de zona con un rechazo claro (no hay números). Falta de saldo, permisos o dudas: se repite igual.
      if (!(e.estado >= 400 && e.estado < 500) || e.reintentable || [401, 402, 403].includes(e.estado)) throw e;
      await anotarLinea(ctx, l.id, { sin_prefijo: true });
      n = await existente();
    }
  }
  if (!n) n = leerNumero(sinResolver(await comprar(null, 'cualquiera')).datos);
  if (!n.id || !n.numero) n = await existente();
  if (!n) throw new Error('Compra sin número en la respuesta ni en la lista');
  await ctx.db.filas('update lineas set numero_id=$2, numero=$3, renueva_el=$4 where id=$1', [l.id, n.id, n.numero, n.renueva ?? new Date(ctx.ahora().getTime() + 30 * 86400000)]);
}

/** Compra crédito entrante. La compra pendiente se guarda antes: un corte la repite con la misma clave y el mismo importe. */
export async function ponerCredito(ctx, l, usd, motivo) {
  const d = l.detalle, p = d.credito_pendiente ?? { clave: motivo === 'alta' ? `${l.numero_id}:alta` : `${l.numero_id}:${motivo}-${(d.recargas ?? 0) + 1}`, usd };
  if (!d.credito_pendiente) await anotarLinea(ctx, l.id, { credito_pendiente: p });
  sinResolver(await ctx.treg.llamar('agentline.numbers.inbound_credit.add', { esencial: Boolean(l.cliente_id), metodo: 'PUT', query: { number_id: l.numero_id }, maxUsd: p.usd, clienteId: l.cliente_id ?? undefined,
    idem: `credito:${p.clave}`, datos: { increase_by_usd: p.usd, idempotency_key: p.clave } }));
  await anotarLinea(ctx, l.id, { credito_pendiente: null, recargas: (d.recargas ?? 0) + 1 });
  return p.usd;
}

async function avisarAlta(ctx, l, cliente) {
  const panel = urlPanel(ctx), d = l.numero.slice(2), legible = `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  await avisarDueno(ctx, cliente, { clave: `alta:${l.numero_id}`, lineaId: l.id, asunto: `Your AI receptionist is ready: ${legible}`,
    texto: `Your receptionist number is ${legible}.${l.detalle.numero_anterior && l.detalle.numero_anterior !== l.numero ? ` It replaces ${l.detalle.numero_anterior}, which no longer works: forward your calls to the new one.` : ''}\n\nKeep giving customers your usual business number. One step is left, and only you can do it.\n\n${instruccionesDesvio(l.numero)}\n\nWe will email you as soon as the first call reaches your receptionist.\n\nYour panel (hours, services, prices, calls): ${panel}`,
    textoSms: `${ctx.config.marca}: your AI receptionist number is ${legible}. Next step: forward unanswered calls to it. Steps are in your email. Urgent calls will be texted here. Reply STOP to opt out.` });
}

/** Un solo proceso por línea; si se cae, el bloqueo caduca. */
async function conBloqueo(ctx, lineaId, fn) {
  const ahora = ctx.ahora(), hasta = new Date(ahora.getTime() + BLOQUEO_MIN * 60000);
  const toma = await ctx.db.una('update lineas set bloqueada_hasta=$2 where id=$1 and (bloqueada_hasta is null or bloqueada_hasta < $3) returning id', [lineaId, hasta, ahora]);
  if (!toma) return { ocupada: true };
  try { return await fn(); } finally { await ctx.db.filas('update lineas set bloqueada_hasta=null where id=$1', [lineaId]).catch(() => {}); }
}

async function completarLinea(ctx, lineaId, cliente) {
  return conBloqueo(ctx, lineaId, async () => {
    let l;
    const leer = async () => { l = await ctx.db.una('select * from lineas where id=$1', [lineaId]); };
    await leer();
    for (const [paso, falta, hacer] of PASOS) {
      if (!falta(l)) continue;
      try { await hacer(ctx, l, cliente); } catch (e) {
        const fallos = (l.detalle.fallos ?? 0) + 1;
        await anotarLinea(ctx, l.id, { fallos, error: `${paso}: ${String(e.message).slice(0, 300)}` });
        if (fallos >= 3) await alertar(ctx, { clave: `alta:${l.id}:${paso}`, tipo: 'alta_atascada', gravedad: 'alta', clienteId: l.cliente_id, texto: `El alta de ${l.id} falla en "${paso}": ${e.message}` });
        throw e;
      }
      await leer();
    }
    return { lineaId, numero: l.numero, estado: l.estado };
  });
}

export async function aprovisionarCliente(ctx, clienteId) {
  const cliente = await obtenerCliente(ctx, clienteId);
  if (!cliente || !['prueba', 'activo'].includes(cliente.estado)) throw new Error('El cliente no está en prueba ni activo');
  // freno_altas detiene ventas nuevas, no el alta de quien ya dejó la tarjeta: la propia alarma de altas atascadas lo pone.
  if (await ctx.ajuste('freno_general', false)) return { frenada: true };
  await ctx.db.filas(`insert into lineas (id, cliente_id, creado) values ($1,$2,$3) on conflict (cliente_id) do nothing`, [nuevoId('lin'), clienteId, ctx.ahora()]);
  // Vuelve un cliente que ya se había liberado: conserva agente e historial y compra otro número.
  await ctx.db.filas(`update lineas set estado='creando', detalle = detalle || jsonb_build_object('liberar', false, 'huella', null, 'sin_prefijo', false, 'alta', coalesce((detalle->>'alta')::int, 1) + 1)
    where cliente_id=$1 and estado='liberada'`, [clienteId]);
  const l = await ctx.db.una('select id from lineas where cliente_id=$1', [clienteId]);
  await anotarLinea(ctx, l.id, { liberar: false });
  return completarLinea(ctx, l.id, cliente);
}

/** Si AgentLine ya no tiene el número vencido, deja la línea lista para comprar otro. Devuelve true si lo había perdido. */
export async function numeroPerdido(ctx, l) {
  const { datos } = await ctx.treg.llamar('agentline.numbers.list', { clienteId: l.cliente_id ?? undefined });
  if (buscarLista(datos).some((n) => leerNumero(n).id === l.numero_id && !['released', 'inactive', 'cancelled'].includes(n.status))) return false;
  await ctx.db.filas(`update lineas set estado='creando', numero_id=null, numero=null, renueva_el=null, detalle = detalle || $2::jsonb where id=$1`,
    [l.id, JSON.stringify({ numero_anterior: l.numero, alta: (l.detalle.alta ?? 1) + 1, credito_pendiente: null, sin_prefijo: null })]);
  return true;
}

/** Publica el perfil actual en la voz. Las llamadas en curso siguen con el anterior. */
export async function sincronizarPerfil(ctx, clienteId) {
  const cliente = await obtenerCliente(ctx, clienteId);
  const l = await ctx.db.una(`select * from lineas where cliente_id=$1 and estado='activa'`, [clienteId]);
  return cliente && l ? sincronizarLinea(ctx, l, cliente) : { sincronizado: false, motivo: 'sin_linea_activa' };
}
export async function sincronizarLinea(ctx, l, cliente) {
  const huella = huellaDe(ctx, l, cliente);
  if (l.detalle.huella === huella) return { sincronizado: true, cambios: false };
  await publicarVoz(ctx, l, cliente);
  await anotarLinea(ctx, l.id, { huella });
  return { sincronizado: true, cambios: true };
}

/** Devuelve el número y conserva los datos. Avisa antes: quien no quite el desvío mandaría sus llamadas a un número ajeno. */
export async function liberarCliente(ctx, clienteId) {
  const l = await ctx.db.una(`select * from lineas where cliente_id=$1 and estado<>'liberada'`, [clienteId]);
  if (!l) return { liberada: true };
  await anotarLinea(ctx, l.id, { liberar: true });
  return liberarLinea(ctx, l, await obtenerCliente(ctx, clienteId));
}
export async function liberarLinea(ctx, linea, cliente) {
  return conBloqueo(ctx, linea.id, async () => {
    const l = await ctx.db.una('select * from lineas where id=$1', [linea.id]);
    if (l.numero_id) {
      if (cliente) {
        await avisarDueno(ctx, cliente, { clave: `baja:${l.numero_id}`, lineaId: l.id, asunto: 'Action needed: turn off call forwarding',
          texto: `Your AI receptionist has stopped and its number ${l.numero} is being released.\n\nPlease turn off call forwarding on your business phone today. If you leave it on, calls you miss will go to a number we no longer control.\n\nVerizon Wireless: dial *73. T-Mobile: dial ##61#, ##67# and ##62#. AT&T business landline: press *93# and *91#. Other companies: use your online phone settings or call them.\n\nYour call history stays in your account.`,
          textoSms: `${ctx.config.marca}: your AI receptionist has stopped. Turn off call forwarding to ${l.numero} today, or missed calls will go to a number we no longer control. Steps are in your email.` });
      }
      try { await ctx.treg.llamar('agentline.numbers.release', { metodo: 'POST', query: { number_id: l.numero_id }, clienteId: l.cliente_id ?? undefined }); } catch (e) {
        // Quizá ya se liberó en un intento anterior que se cortó. Un 409 también puede ser "en llamada": se comprueba.
        const r = await ctx.treg.llamar('agentline.numbers.list', { clienteId: l.cliente_id ?? undefined }).catch(() => null);
        const sigue = !r || buscarLista(r.datos).some((n) => leerNumero(n).id === l.numero_id && n.status !== 'released');
        if (sigue) throw e;
      }
    }
    await ctx.db.filas(`update lineas set estado='liberada', numero_id=null, numero=null, renueva_el=null, detalle = detalle || $2::jsonb where id=$1`,
      [l.id, JSON.stringify({ liberar: false, numero_anterior: l.numero, credito_pendiente: null, liberada: ctx.ahora().toISOString() })]);
    return { liberada: true };
  });
}

/** Cuesta 3 USD al mes: solo si el ajuste demo_activa es verdadero. */
export async function asegurarLineaDemo(ctx) {
  if (await ctx.ajuste('demo_activa', false) !== true || await ctx.ajuste('freno_general', false)) return null;
  await ctx.db.filas(`insert into lineas (id, tipo, creado) values ($1,'demo',$2) on conflict do nothing`, [nuevoId('lin'), ctx.ahora()]);
  const l = await ctx.db.una(`select * from lineas where tipo='demo' and estado<>'liberada'`);
  return completarLinea(ctx, l.id, null);
}
export async function numeroDemo(ctx) {
  if (await ctx.ajuste('demo_activa', false) !== true) return null;
  const l = await ctx.db.una(`select numero from lineas where tipo='demo' and estado='activa' and numero is not null`);
  return l ? { numero: l.numero } : null;
}
