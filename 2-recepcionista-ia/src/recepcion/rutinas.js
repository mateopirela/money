// Trabajo periódico. Todo se puede repetir: los avisos llevan clave y las compras, clave de idempotencia.
import { local, zonaValida } from './agenda.js';
import { asegurarLineaDemo, aprovisionarCliente, leerNumero, liberarLinea, ponerCredito, sincronizarLinea, USD_NUMERO, numeroPerdido } from './aprovisionar.js';
import { alertar, avisarDueno, urlPanel, lista, obtenerCliente, USD_MINUTO } from './comun.js';
import { instruccionesDesvio } from './desvio.js';
import { avisarCita, avisarRecado, invocar, REINTENTABLES } from './habilidades.js';
import { cerrarLlamada, leerLlamada } from './llamadas.js';
import { procesarEvento } from './webhook.js';

const MIN = 60000, DIA = 86400000;
const hace = (ctx, ms) => new Date(ctx.ahora().getTime() - ms);
const lineasActivas = (ctx) => ctx.db.filas(`select * from lineas where estado='activa' and numero_id is not null order by creado`);

// Un cliente con problemas no debe impedir que se atienda a los demás; el error sale al final para que se vea.
async function cadaUno(filas, fn) {
  let hechos = 0; const errores = [];
  for (const f of filas) { try { if (await fn(f)) hechos++; } catch (e) { errores.push(`${f.id}: ${e.message}`); } }
  if (errores.length) throw new Error(`${errores.length} de ${filas.length} fallaron: ${errores.slice(0, 3).join(' | ')}`);
  return { revisados: filas.length, hechos };
}

async function aprovisionarPendientes(ctx) {
  const tareas = [
    ...(await ctx.db.filas(`select c.id from clientes c left join lineas l on l.cliente_id=c.id where c.estado in ('prueba','activo')
      and (l.id is null or l.estado<>'activa' or l.numero_id is null or l.detalle->>'avisada' is distinct from l.numero_id) order by c.creado`)).map((c) => ({ id: c.id, hacer: () => aprovisionarCliente(ctx, c.id) })),
    ...(await ctx.db.filas(`select l.* from lineas l join clientes c on c.id=l.cliente_id where l.estado<>'liberada' and c.estado in ('pausado','cancelado')
      and (c.estado='cancelado' or l.detalle->>'liberar'='true')`)).map((l) => ({ id: l.id, hacer: async () => liberarLinea(ctx, l, await obtenerCliente(ctx, l.cliente_id)) })),
    ...(await ctx.db.filas(`select l.* from lineas l left join clientes c on c.id=l.cliente_id where l.estado='activa' and (l.tipo='demo' or c.estado in ('prueba','activo'))`))
      .map((l) => ({ id: l.id, hacer: async () => (await sincronizarLinea(ctx, l, l.cliente_id ? await obtenerCliente(ctx, l.cliente_id) : null)).cambios })),
  ];
  if (await ctx.ajuste('demo_activa', false) !== true) { // demo apagada: el número se conserva hasta que vence
    for (const l of await ctx.db.filas(`select * from lineas where tipo='demo' and estado<>'liberada' and renueva_el < $1`, [ctx.ahora()])) tareas.push({ id: l.id, hacer: () => liberarLinea(ctx, l, null) });
  }
  if (await ctx.ajuste('demo_activa', false) === true && !await ctx.db.una(`select 1 as x from lineas where tipo='demo' and estado='activa'`)) tareas.push({ id: 'demo', hacer: () => asegurarLineaDemo(ctx) });
  return cadaUno(tareas, (t) => t.hacer());
}

async function procesarEventos(ctx) {
  const eventos = await ctx.db.filas(`select * from eventos_externos where origen in ('agentline','habilidad') and estado<>'procesado' and creado between $1 and $2
    and (origen='agentline' or tipo = any($3)) and intentos < 12 and payload <> '{}'::jsonb order by creado limit 100`, [hace(ctx, 7 * DIA), hace(ctx, MIN), REINTENTABLES]);
  let bien = 0;
  for (const e of eventos) {
    if (e.origen === 'agentline') { if (await procesarEvento(ctx, e.id)) bien++; continue; }
    const linea = await ctx.db.una('select * from lineas where id=$1', [e.payload.linea_id]);
    if (linea && (await invocar(ctx, linea, linea.cliente_id ? await obtenerCliente(ctx, linea.cliente_id) : null, e.payload)).ok) bien++;
  }
  // Un recado o una cita guardados justo antes de un corte pueden no tener su aviso.
  const sinAviso = (tabla) => ctx.db.filas(`select t.* from ${tabla === 'citas' ? 'citas' : 'recados'} t where t.creado between $1 and $2
    and not exists (select 1 from avisos a where a.clave = $3 || t.id || ':email')`, [hace(ctx, DIA), hace(ctx, 2 * MIN), tabla === 'citas' ? 'cita:' : 'recado:']);
  for (const r of await sinAviso('recados')) if (!r.motivo.startsWith('Text message:')) await avisarRecado(ctx, await obtenerCliente(ctx, r.cliente_id), r);
  for (const c of await sinAviso('citas')) if (c.estado !== 'cancelada') await avisarCita(ctx, await obtenerCliente(ctx, c.cliente_id), c);
  // Los SMS de un número recién comprado dan 409 durante cerca de una hora y agotan los intentos de la bandeja antes.
  const r = await ctx.db.filas(`update avisos a set estado='pendiente', intentos=0, proximo=$1 from lineas l where a.canal='sms' and a.estado='fallido' and a.error like '%HTTP 409%'
    and a.creado > $2 and (l.id=a.linea_id or l.cliente_id=a.cliente_id) and (l.detalle->>'activada')::timestamptz > $2 returning a.id`, [new Date(ctx.ahora().getTime() + 5 * MIN), hace(ctx, 3 * 3600000)]);
  return { eventos: eventos.length, bien, smsRepescados: r.length };
}

async function cerrarLlamadas(ctx) {
  // Solo dos días atrás: más allá, una transcripción vacía es la limpieza por retención.
  const filas = await ctx.db.filas(`select * from llamadas where creado > $1 and ((estado='en_curso' and creado < $2)
    or (estado='completada' and creado < $3 and (duracion_s is null or (transcripcion is null and duracion_s > 0)) and revisiones < 12)) order by revisada nulls first, creado limit 40`, [hace(ctx, 2 * DIA), hace(ctx, 20 * MIN), hace(ctx, MIN)]);
  return cadaUno(filas, async (f) => {
    // Las que nunca tendrán transcripción (robots, cuelgues) no pueden tapar a las demás.
    await ctx.db.filas('update llamadas set revisiones=revisiones+1, revisada=$2 where id=$1', [f.id, ctx.ahora()]);
    const linea = await ctx.db.una('select * from lineas where id=$1', [f.linea_id]);
    const { datos } = await ctx.treg.llamar('agentline.calls.get', { query: { call_id: f.id }, clienteId: f.cliente_id ?? undefined });
    const ll = { ...leerLlamada(datos?.call ?? datos ?? {}), id: f.id };
    if (['initiated', 'ringing', 'in-progress'].includes(ll.estado) && hace(ctx, 4 * 3600000) < f.creado) return false;
    const mal = { failed: 'fallida', busy: 'ocupada', 'no-answer': 'sin_respuesta', canceled: 'cancelada' }[ll.estado];
    return Boolean((await cerrarLlamada(ctx, linea, ll, mal ?? 'completada')).transcripcion);
  });
}

// Red de seguridad: si AgentLine no entregó un aviso, la llamada aparece igual en su lista.
const conciliar = async (ctx) => cadaUno(await lineasActivas(ctx), async (l) => {
  const { datos } = await ctx.treg.llamar('agentline.calls.list', { query: { agent_id: l.agente_id, limit: 50 }, clienteId: l.cliente_id ?? undefined });
  let nuevas = 0;
  for (const x of lista(Array.isArray(datos) ? datos : datos?.calls ?? datos?.items ?? datos?.data)) {
    const ll = leerLlamada(x);
    if (!ll.id || ll.saliente || ll.estado !== 'completed' || (ll.inicio && ll.inicio < hace(ctx, 2 * DIA))) continue;
    if (await ctx.db.una(`select 1 as x from llamadas where id=$1 and estado<>'en_curso'`, [ll.id])) continue;
    await cerrarLlamada(ctx, l, ll); nuevas++;
  }
  return nuevas;
});

/** Minutos cobrables desde una fecha: AgentLine cobra un minuto como mínimo. */
export async function minutosUsados(ctx, lineaId, desde) {
  const r = await ctx.db.una(`select coalesce(sum(greatest(duracion_s,60)),0)::int as s from llamadas where linea_id=$1 and duracion_s > 0 and creado >= $2`, [lineaId, desde]);
  return r.s / 60;
}
const inicioMes = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

async function limites(ctx, l, cliente) {
  const ahora = ctx.ahora(), c = ctx.config;
  if (l.tipo === 'demo') return { usados: await minutosUsados(ctx, l.id, inicioMes(ahora)), tope: Number(await ctx.ajuste('demo_minutos_mes', 90)) || 90 };
  if (cliente.estado === 'prueba') return { usados: await minutosUsados(ctx, l.id, l.creado), incluidos: c.minutosPrueba, tope: c.minutosPrueba, periodo: 'prueba' };
  // Los minutos de la prueba no gastan los del primer mes de pago.
  const fin = cliente.prueba_hasta && cliente.prueba_hasta < ahora ? cliente.prueba_hasta : null, mes = inicioMes(ahora);
  return { usados: await minutosUsados(ctx, l.id, fin > mes ? fin : mes), incluidos: c.minutosMes, tope: c.minutosMes * 1.5, periodo: mes.toISOString().slice(0, 7) };
}

async function avisarConsumo(ctx, l, cliente, m) {
  const pct = m.usados / m.incluidos, usados = Math.floor(m.usados), prueba = m.periodo === 'prueba';
  const nivel = pct >= m.tope / m.incluidos && !prueba ? 150 : pct >= 1 ? 100 : pct >= 0.8 ? 80 : 0;
  if (!nivel) return;
  const fin = cliente.prueba_hasta ? new Intl.DateTimeFormat('en-US', { timeZone: zonaValida(cliente.zona_horaria), month: 'long', day: 'numeric' }).format(cliente.prueba_hasta) : null;
  const t = {
    80: [`You have used 80% of your ${prueba ? 'trial' : 'monthly'} minutes`, prueba ? `When all ${m.incluidos} trial minutes are used, the receptionist stops answering until your paid plan starts${fin ? ` on ${fin}` : ''}.` : 'Nothing changes for now. This is just so you know.'],
    100: prueba ? ['Your trial minutes are used up', `The receptionist will stop answering shortly, and starts again when your paid plan begins${fin ? ` on ${fin}` : ''}. Until then, turn off call forwarding so missed calls go to your voicemail.`]
      : ['You have used all your included minutes', `We keep answering your calls at no extra charge this month, up to ${Math.floor(m.tope)} minutes. At that point the receptionist pauses until the 1st.`],
    150: ['Your receptionist is pausing until the 1st', `You reached ${Math.floor(m.tope)} minutes, the most we can cover in a month. It will answer again on the 1st. Until then, turn off call forwarding so missed calls go to your voicemail.`],
  }[nivel];
  await avisarDueno(ctx, cliente, { clave: `consumo:${l.id}:${m.periodo}:${nivel}`, asunto: t[0], texto: `${t[0]}: ${usados} of ${m.incluidos}.\n\n${t[1]}`, textoSms: nivel >= 100 ? `${t[0]}. ${t[1]}` : null });
  if (nivel === 150) await alertar(ctx, { clave: `consumo:${l.id}:${m.periodo}`, tipo: 'tope_minutos', gravedad: 'alta', clienteId: cliente.id, texto: `Cliente de pago en el 150 % de sus minutos (${usados}). Su línea deja de recibir crédito.` });
}

const creditoLineas = async (ctx) => {
  // Primero quien paga: si el tope diario se agota, que no sea por la demo.
  const orden = (x) => (x.tipo === 'demo' ? 1 : 0);
  return cadaUno((await lineasActivas(ctx)).sort((a, b) => orden(a) - orden(b)), async (l) => {
    const cliente = l.cliente_id ? await obtenerCliente(ctx, l.cliente_id) : null;
    if (cliente ? !['prueba', 'activo'].includes(cliente.estado) : await ctx.ajuste('demo_activa', false) !== true) return false;
    const m = await limites(ctx, l, cliente);
    if (cliente) await avisarConsumo(ctx, l, cliente, m);
    const permitidos = m.tope - m.usados;
    if (permitidos <= 0) return false;
    const { datos } = await ctx.treg.llamar('agentline.numbers.inbound_cap.get', { query: { number_id: l.numero_id }, clienteId: l.cliente_id ?? undefined });
    const queda = Number(datos?.inbound_remaining_usd ?? NaN);
    if (!Number.isFinite(queda)) throw new Error('AgentLine no devolvió el crédito que queda');
    // Tres días al ritmo de la última semana, con un mínimo, sin comprar más de lo que aún puede gastar.
    const ritmo = await minutosUsados(ctx, l.id, hace(ctx, 7 * DIA)) / 7;
    const objetivo = Math.min(Math.max(cliente?.estado === 'activo' ? 20 : 12, ritmo * 3), permitidos) * USD_MINUTO;
    if (queda >= Math.max(objetivo * 0.6, USD_MINUTO) && !l.detalle.credito_pendiente) return false;
    const usd = Math.min(20, Math.max(1, Math.ceil(objetivo - queda)));
    try { await ponerCredito(ctx, l, usd, 'uso'); return true; } catch (e) {
      const dia = ctx.ahora().toISOString().slice(0, 10);
      await alertar(ctx, { clave: `credito:${l.id}:${dia}`, tipo: 'credito_linea', gravedad: cliente ? 'alta' : 'media', necesitaDueno: Boolean(cliente) && queda < 1, clienteId: l.cliente_id,
        texto: `No se pudo reponer crédito en ${l.id}. Quedan $${queda.toFixed(2)}; por debajo de $0.12 se rechazan llamadas. ${e.message}` });
      throw e;
    }
  });
};

const renovarNumeros = async (ctx) => {
  const pronto = await ctx.db.filas(`select l.* from lineas l left join clientes c on c.id=l.cliente_id where l.estado='activa' and l.numero_id is not null and l.renueva_el <= $1
    and (l.tipo='demo' or c.estado in ('prueba','activo')) order by l.renueva_el`, [hace(ctx, -3 * DIA)]);
  const demo = await ctx.ajuste('demo_activa', false) === true;
  return cadaUno(pronto.filter((l) => l.tipo !== 'demo' || demo), async (l) => {
    try {
      const op = { query: { number_id: l.numero_id }, clienteId: l.cliente_id ?? undefined };
      const actual = leerNumero((await ctx.treg.llamar('agentline.numbers.get', op)).datos).renueva;
      if (!actual) throw new Error('AgentLine no devolvió renews_at');
      let nueva = actual;
      if (new Date(actual) <= hace(ctx, -3 * DIA)) {
        const r = await ctx.treg.llamar('agentline.numbers.renew', { ...op, metodo: 'POST', maxUsd: USD_NUMERO, critico: Boolean(l.cliente_id), idem: `renovar:${l.numero_id}:${new Date(actual).getTime()}`, datos: { current_renews_at: actual } });
        nueva = r.pendiente ? null : r.datos?.renews_at ?? leerNumero((await ctx.treg.llamar('agentline.numbers.get', op)).datos).renueva;
        if (!nueva || new Date(nueva) <= new Date(actual)) throw new Error('La renovación no movió la fecha');
      }
      await ctx.db.filas('update lineas set renueva_el=$2 where id=$1', [l.id, new Date(nueva)]);
      return true;
    } catch (e) {
      await alertar(ctx, { clave: `renovar:${l.numero_id}:${ctx.ahora().toISOString().slice(0, 10)}`, tipo: 'renovacion', gravedad: 'alta', necesitaDueno: Boolean(l.cliente_id), clienteId: l.cliente_id,
        texto: `No se pudo renovar ${l.id}; vence el ${new Date(l.renueva_el).toISOString().slice(0, 10)}. ${e.message}` });
      if (new Date(l.renueva_el) < ctx.ahora() && await numeroPerdido(ctx, l)) return true;
      throw e;
    }
  });
};

const recordarDesvio = async (ctx) => cadaUno(await ctx.db.filas(
  `select l.* from lineas l join clientes c on c.id=l.cliente_id where l.estado='activa' and l.desvio_verificado is null and l.numero is not null and c.estado in ('prueba','activo')`), async (l) => {
  const dias = (ctx.ahora() - new Date(l.detalle.activada ?? l.creado)) / DIA, n = [6, 3, 1].find((d) => dias >= d);
  if (!n || dias > 10) return false;
  const cliente = await obtenerCliente(ctx, l.cliente_id);
  await avisarDueno(ctx, cliente, { clave: `desvio:${l.numero_id}:${n}`, asunto: 'Your receptionist has not received a call yet',
    texto: `No call has reached your AI receptionist yet, so call forwarding is probably not on.\n\n${instruccionesDesvio(l.numero)}`,
    textoSms: `No call has reached your AI receptionist yet, so call forwarding is probably not on. Steps are in your email. Forward unanswered calls to ${l.numero}.` });
  return true;
});

const resumenSemanal = async (ctx) => cadaUno(await ctx.db.filas(`select c.*, l.id as linea_id, l.desvio_verificado from clientes c join lineas l on l.cliente_id=c.id where l.estado='activa' and c.estado in ('prueba','activo')`), async (c) => {
  const hoy = local(ctx.ahora(), zonaValida(c.zona_horaria));
  if (hoy.dia !== 1 || Number(hoy.hora.slice(0, 2)) < 8 || !c.desvio_verificado) return false;
  const clave = `semana:${c.id}:${hoy.fecha}`;
  if (await ctx.db.una('select 1 as x from avisos where clave=$1', [`${clave}:email`])) return false;
  const p = [c.id, hace(ctx, 7 * DIA)];
  const ll = await ctx.db.una(`select count(*)::int as n, coalesce(sum(duracion_s),0)::int as s from llamadas where cliente_id=$1 and creado >= $2 and estado='completada'`, p);
  const ci = await ctx.db.una(`select count(*)::int as n from citas where cliente_id=$1 and creado >= $2 and estado<>'cancelada'`, p);
  const re = await ctx.db.una(`select (count(*) filter (where urgente))::int as u, (count(*) filter (where not urgente))::int as n from recados where cliente_id=$1 and creado >= $2`, p);
  const abiertos = await ctx.db.una('select count(*)::int as n from recados where cliente_id=$1 and not atendido', [c.id]);
  const preguntas = [...new Set((await ctx.db.filas(`select auditoria->'preguntas_sugeridas' as q from llamadas where cliente_id=$1 and creado >= $2 and auditoria is not null order by creado desc`, p)).flatMap((x) => lista(x.q)))].slice(0, 3);
  const panel = urlPanel(ctx);
  await avisarDueno(ctx, c, { clave, asunto: `Your week: ${ll.n} ${ll.n === 1 ? 'call' : 'calls'} answered`,
    texto: [`In the last 7 days your receptionist handled:\nCalls answered: ${ll.n}\nMinutes: ${Math.round(ll.s / 60)}\nUrgent alerts: ${re.u}\nVisits requested or booked: ${ci.n}\nMessages: ${re.n}`,
      abiertos.n ? `Still open: ${abiertos.n} ${abiertos.n === 1 ? 'message' : 'messages'} not marked as handled.` : null,
      preguntas.length ? `Callers asked things your receptionist could not answer. Adding these to your profile would help:\n${preguntas.map((q) => `- ${q}`).join('\n')}` : null,
      `See every call: ${panel}`].filter(Boolean).join('\n\n') });
  return true;
});

export const rutinas = [
  { nombre: 'aprovisionar-pendientes', cadaMin: 5, ejecutar: aprovisionarPendientes },
  { nombre: 'procesar-eventos', cadaMin: 2, ejecutar: procesarEventos },
  { nombre: 'cerrar-llamadas', cadaMin: 5, ejecutar: cerrarLlamadas },
  { nombre: 'conciliar-llamadas', cadaMin: 60, ejecutar: conciliar },
  { nombre: 'credito-lineas', cadaMin: 15, ejecutar: creditoLineas },
  { nombre: 'renovar-numeros', cadaMin: 360, ejecutar: renovarNumeros },
  { nombre: 'recordatorio-desvio', cadaMin: 360, ejecutar: recordarDesvio },
  { nombre: 'resumen-semanal', cadaMin: 60, ejecutar: resumenSemanal },
];
