// Entrada de AgentLine. Orden fijo: firma, guardar, procesar. Lo guardado que falle lo repite la rutina procesar-eventos.
import { e164, hash, hmac, iguales, ErrorHttp } from '../nucleo/util.js';
import { alertar, anotarLinea, avisarDueno, conLimite, idDe, limpiar, obtenerCliente, secretoLinea, sms } from './comun.js';
import { invocar, sondear } from './habilidades.js';
import { anotarInicio, cerrarLlamada, leerLlamada, tareaDelDueno } from './llamadas.js';

const LIMITE_MS = 4000;
const OTROS_FINALES = { 'call.failed': 'fallida', 'call.busy': 'ocupada', 'call.no-answer': 'sin_respuesta', 'call.canceled': 'cancelada' };

export async function recibir(ctx, req) {
  if (ctx.config.secreto.length < 32) throw new ErrorHttp(503, 'not configured');
  const firma = String(req.cabeceras['x-webhook-signature'] ?? '').trim().replace(/^sha256=/i, '').toLowerCase();
  if (!iguales(firma, hmac(secretoLinea(ctx, req.params.lineaId), req.crudo))) throw new ErrorHttp(401, 'bad signature');
  const linea = await ctx.db.una('select * from lineas where id=$1', [req.params.lineaId]);
  if (!linea) throw new ErrorHttp(404, 'unknown line');
  const cuerpo = req.json(), tipo = String(cuerpo?.event_type ?? req.cabeceras['x-agentline-event'] ?? '');

  if (tipo === 'ability.call' || tipo === 'ability.probe') {
    const cliente = linea.cliente_id ? await obtenerCliente(ctx, linea.cliente_id) : null;
    return { json: await (tipo === 'ability.call' ? invocar : sondear)(ctx, linea, cliente, cuerpo) };
  }
  const id = `agentline:${linea.id}:${cuerpo.event_id ?? hash(req.crudo)}`;
  const nuevo = await ctx.db.una(`insert into eventos_externos (id, origen, tipo, payload, creado) values ($1,'agentline',$2,$3,$4) on conflict (id) do nothing returning id`,
    [id, tipo, JSON.stringify({ linea_id: linea.id, evento: cuerpo }), ctx.ahora()]);
  if (nuevo) await conLimite(procesarEvento(ctx, id), LIMITE_MS);
  return { json: { ok: true, duplicate: !nuevo } };
}

/** Procesa un evento guardado. Todo lo que hace es repetible. */
export async function procesarEvento(ctx, id) {
  const e = await ctx.db.una(`select * from eventos_externos where id=$1 and estado<>'procesado'`, [id]);
  if (!e) return true;
  try {
    const linea = await ctx.db.una('select * from lineas where id=$1', [e.payload.linea_id]);
    if (linea) await aplicar(ctx, linea, e);
    await ctx.db.filas(`update eventos_externos set estado='procesado', intentos=intentos+1, error=null, procesado=$2 where id=$1`, [id, ctx.ahora()]);
    return true;
  } catch (err) {
    await ctx.db.filas(`update eventos_externos set estado='error', intentos=intentos+1, error=$2 where id=$1`, [id, String(err.message).slice(0, 500)]);
    return false;
  }
}

async function aplicar(ctx, linea, e) {
  const evento = e.payload.evento, p = evento.payload ?? evento;
  if (e.tipo === 'webhook.test') return anotarLinea(ctx, linea.id, { webhook_probado: ctx.ahora().toISOString() });
  if (e.tipo === 'ability.unhealthy') {
    await alertar(ctx, { clave: `salud:${linea.id}:${ctx.ahora().toISOString().slice(0, 13)}`, tipo: 'habilidad_caida', gravedad: 'alta', clienteId: linea.cliente_id,
      texto: `AgentLine dejó de ofrecer la habilidad ${limpiar(p.ability ?? p.name ?? 'desconocida', 60)} en ${linea.id}: ${limpiar(p.error ?? p.last_error ?? p.reason ?? '', 200)}` });
    return anotarLinea(ctx, linea.id, { huella: null }); // fuerza volver a publicar las habilidades
  }
  if (e.tipo === 'sms.received') return linea.cliente_id ? recibirSms(ctx, linea, e, p) : undefined;
  if (!e.tipo.startsWith('call.')) return;
  const ll = leerLlamada(p);
  if (!ll.id || ll.saliente) return;
  if (e.tipo === 'call.received') return anotarInicio(ctx, linea, { ...ll, inicio: ll.inicio ?? new Date(evento.created_at ?? e.creado) });
  if (e.tipo === 'call.completed') return cerrarLlamada(ctx, linea, ll);
  if (OTROS_FINALES[e.tipo]) return cerrarLlamada(ctx, linea, ll, OTROS_FINALES[e.tipo]);
  if (e.tipo === 'call.owner_task' && linea.cliente_id) return tareaDelDueno(ctx, linea, await obtenerCliente(ctx, linea.cliente_id), ll);
}

async function recibirSms(ctx, linea, e, p) {
  const de = e164(p.from_number ?? p.from ?? p.sender), texto = limpiar(p.body ?? p.text ?? p.message, 600);
  const cliente = await obtenerCliente(ctx, linea.cliente_id);
  if (!de || !cliente || p.direction === 'outbound') return;
  const orden = texto.toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim(), esDueno = de === e164(cliente.telefono_dueno);
  const responder = (t) => ctx.avisar({ clave: `sms:${e.id}`, canal: 'sms', para: de, clienteId: cliente.id, lineaId: linea.id, texto: sms(t) });

  if (['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT'].includes(orden)) {
    await ctx.db.filas(`insert into supresion (valor, motivo, creado) values ($1,'sms_stop',$2) on conflict (valor) do nothing`, [de, ctx.ahora()]);
    if (esDueno) {
      await avisarDueno(ctx, cliente, { clave: `stop:${e.id}`, asunto: 'You turned off text alerts',
        texto: 'You replied STOP, so we will not text you again. Urgent calls will now reach you ONLY by email.\n\nTo get text alerts back, text START to your receptionist number.' });
    }
    return;
  }
  // START solo deshace una baja hecha por SMS, no una pedida por otro medio.
  if (['START', 'UNSTOP'].includes(orden)) return void await ctx.db.filas(`delete from supresion where valor=$1 and motivo='sms_stop'`, [de]);
  if (['HELP', 'INFO'].includes(orden)) {
    return responder(`${limpiar(cliente.nombre_negocio, 60)}: automated texts about ${esDueno ? 'calls your AI receptionist answered. Reply 1 to mark the last urgent call handled.' : `your service request. Questions? Call ${cliente.telefono_negocio ?? linea.numero}.`} Reply STOP to opt out.`);
  }
  if (esDueno) {
    if (!/^(1|DONE|HANDLED)$/.test(orden)) return;
    const id = await ctx.db.una(`select payload->>'recado' as r from eventos_externos where id=$1`, [e.id]);
    const r = id?.r ? await ctx.db.una('select * from recados where id=$1', [id.r])
      : await ctx.db.una('select * from recados where cliente_id=$1 and urgente and not atendido order by creado desc limit 1', [cliente.id]);
    // Se anota cuál antes de marcarlo: un reintento no debe cerrar otra urgencia distinta.
    if (r && !id?.r) await ctx.db.filas(`update eventos_externos set payload = payload || $2::jsonb where id=$1`, [e.id, JSON.stringify({ recado: r.id })]);
    if (r) await ctx.db.filas('update recados set atendido=true where id=$1', [r.id]);
    const quedan = await ctx.db.una('select count(*)::int as n from recados where cliente_id=$1 and urgente and not atendido', [cliente.id]);
    return responder(r ? `Marked as handled: ${(r.nombre ?? r.telefono ?? 'last urgent call').slice(0, 40)}. ${quedan.n ? `${quedan.n} urgent still open.` : 'No urgent calls open.'}` : 'There are no urgent calls open.');
  }
  // Un cliente final que escribe a este número: se guarda y se manda al dueño por correo, sin contestar.
  if (!texto) return;
  const id = idDe('rec', e.id);
  await ctx.db.filas(`insert into recados (id, cliente_id, telefono, motivo, creado) values ($1,$2,$3,$4,$5) on conflict (id) do nothing`, [id, cliente.id, de, `Text message: ${texto}`, ctx.ahora()]);
  const hoy = await ctx.db.una(`select count(*)::int as n from recados where cliente_id=$1 and telefono=$2 and motivo like 'Text message:%' and creado > $3`, [cliente.id, de, new Date(ctx.ahora() - 86400000)]);
  if (hoy.n <= 5) await avisarDueno(ctx, cliente, { clave: `recado:${id}`, asunto: `Text message from ${de}`, texto: `${de} sent a text to your receptionist number:\n\n"${texto}"\n\nNobody has answered it.` });
}
