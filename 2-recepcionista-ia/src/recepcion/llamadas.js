// Registro de llamadas: alta, cierre con transcripción y encargo de auditoría.
import { e164 } from '../nucleo/util.js';
import { urlPanel, avisarDueno, lista, limpiar } from './comun.js';
import { entradaAuditoria } from './auditor.js';

const fecha = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(+d) ? d : null; };
// AgentLine no publica la forma exacta de estos objetos: se aceptan los nombres que aparecen en sus guías.
const primero = (o, ...claves) => { for (const k of claves) if (o?.[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return null; };

/** A [{ quien: 'caller'|'assistant', texto }]. null si no hay transcripción. */
export function normalizarTranscripcion(t) {
  const v = Array.isArray(t) ? t : lista(t?.turns ?? t?.messages ?? t?.transcript);
  if (typeof t === 'string' && t.trim()) return [{ quien: 'desconocido', texto: t.slice(0, 60000) }];
  const r = v.map((x) => ({ quien: ['human', 'user', 'caller', 'customer'].includes(x?.role ?? x?.speaker) ? 'caller' : 'assistant',
    texto: String(primero(x, 'text', 'content', 'message') ?? '').slice(0, 4000) })).filter((x) => x.texto);
  return r.length ? r.slice(0, 1000) : null;
}
export function leerLlamada(p = {}) {
  const inicio = fecha(primero(p, 'started_at', 'start_time', 'answered_at', 'created_at')), fin = fecha(primero(p, 'ended_at', 'end_time', 'completed_at'));
  const d = primero(p, 'duration_seconds', 'duration', 'duration_s', 'call_duration');
  return { id: primero(p, 'call_id', 'id'), de: primero(p, 'from_number', 'caller_number', 'from') ?? p.caller?.number ?? null, inicio, fin, estado: p.status ?? null, saliente: p.direction === 'outbound',
    duracion: d !== null && Number.isFinite(Number(d)) ? Math.round(Number(d)) : inicio && fin ? Math.round((fin - inicio) / 1000) : null,
    transcripcion: normalizarTranscripcion(p.transcript ?? p.transcription), dueno: p.is_owner_call === true || p.is_owner_task === true };
}

export async function anotarInicio(ctx, linea, ll, ahora = ctx.ahora()) {
  await ctx.db.filas(`insert into llamadas (id, linea_id, cliente_id, de, inicio, creado) values ($1,$2,$3,$4,$5,$6)
    on conflict (id) do update set de=coalesce(llamadas.de, excluded.de), inicio=coalesce(llamadas.inicio, excluded.inicio)`,
  [ll.id, linea.id, linea.cliente_id, e164(ll.de) ?? ll.de, ll.inicio ?? ahora, ahora]);
  if (linea.tipo !== 'cliente' || linea.desvio_verificado || ll.dueno) return;
  // El aviso va antes que la marca: si se corta aquí, se repite sin duplicar.
  const cliente = await ctx.db.una('select * from clientes where id=$1', [linea.cliente_id]);
  if (!cliente) return;
  await avisarDueno(ctx, cliente, { clave: `primera:${linea.id}:${linea.detalle?.alta ?? 1}`, asunto: 'Your receptionist just answered its first call',
    texto: `Good news: ${limpiar(cliente.nombre_negocio, 80)}'s receptionist just answered its first call, so the line works.\n\nIf that call was you dialing the new number directly, please also call your usual business number from another phone and let it ring. That confirms call forwarding is on.`,
    textoSms: 'Your receptionist just answered its first call. If you dialed the new number directly, also test by calling your business number from another phone and letting it ring.' });
  await ctx.db.filas('update lineas set desvio_verificado=$2 where id=$1 and desvio_verificado is null', [linea.id, ahora]);
}

/** Guarda lo que se sabe del final. Repetible: nunca borra un dato que ya estaba. */
export async function cerrarLlamada(ctx, linea, ll, estado = 'completada') {
  await anotarInicio(ctx, linea, ll);
  await ctx.db.filas(`update llamadas set estado=$2, fin=coalesce($3, fin, $6), duracion_s=coalesce($4, duracion_s), transcripcion=coalesce($5::jsonb, transcripcion) where id=$1`,
    [ll.id, estado, ll.fin, ll.duracion, ll.transcripcion ? JSON.stringify(ll.transcripcion) : null, ctx.ahora()]);
  const f = await ctx.db.una('select * from llamadas where id=$1', [ll.id]);
  if (estado !== 'completada') return f;
  if (!f.resultado) {
    // Resultado provisional por hechos guardados; el auditor lo afina.
    const h = await ctx.db.una(`select exists(select 1 from recados where llamada_id=$1 and urgente) as u,
      exists(select 1 from citas where llamada_id=$1) as c, exists(select 1 from recados where llamada_id=$1) as r`, [ll.id]);
    await ctx.db.filas('update llamadas set resultado=$2 where id=$1', [ll.id, linea.tipo === 'demo' ? 'demo' : h.u ? 'urgencia' : h.c ? 'cita' : h.r ? 'recado' : 'sin_datos']);
  }
  if (linea.tipo === 'cliente' && !ll.dueno && lista(f.transcripcion).some((x) => x.quien !== 'assistant')) {
    await ctx.encargar({ rol: 'auditor_llamadas', clave: `auditoria:${ll.id}`, prioridad: 3, entrada: await entradaAuditoria(ctx, f) });
  }
  return f;
}

export async function tareaDelDueno(ctx, linea, cliente, ll) {
  const panel = urlPanel(ctx);
  await avisarDueno(ctx, cliente, { clave: `dueno:${ll.id}`, asunto: 'About your call to your own receptionist line',
    texto: `You called your receptionist line from your own phone, so it treated you as the owner. It cannot change your settings by phone.\n\nTo change hours, prices or services, use your panel: ${panel}\n\nTo hear what your customers hear, call from a different phone.` });
}
