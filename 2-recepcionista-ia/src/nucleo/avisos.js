// Bandeja de salida: guarda primero, envía después, reintenta sola y nunca duplica (clave única).
import { nuevoId, e164, emailValido } from './util.js';

// Un fallo pasajero (corte, falta de saldo, SMS de un número nuevo) se reintenta un día entero: perder una urgencia sale peor que insistir.
const INSISTIR_MS = 24 * 3600000, PASAJEROS = [402, 408, 409, 424, 429];

export async function avisar(ctx, a) {
  const { clave, canal, para, asunto = null, texto, html = null, clienteId = null, lineaId = null, urgente = false } = a;
  const destino = canal === 'sms' ? e164(para) : (emailValido(para) ? para.trim().toLowerCase() : null);
  if (!destino) throw new Error(`Destino de ${canal} no válido`);
  const fila = await ctx.db.una(
    `insert into avisos (id, clave, canal, cliente_id, linea_id, para, asunto, texto, html, urgente, proximo, creado)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) on conflict (clave) do nothing returning id`,
    [nuevoId('avi'), clave, canal, clienteId, lineaId, destino, asunto, texto, html, urgente, ctx.ahora()]);
  if (!fila) return { repetido: true };
  return enviarAviso(ctx, fila.id);
}

export async function enviarAviso(ctx, id) {
  const ahora = ctx.ahora();
  const a = await ctx.db.una(
    `update avisos set estado='enviando', intentos=intentos+1, proximo=$2::timestamptz + interval '3 minutes'
     where id=$1 and estado in ('pendiente','enviando') and proximo <= $2 returning *`, [id, ahora]);
  if (!a) return { omitido: true };
  try {
    let r;
    if (a.canal === 'email') {
      r = await ctx.correo.enviar({ de: ctx.config.correoServicio || 'no-configurado@example.com',
        para: a.para, asunto: a.asunto, texto: a.texto, html: a.html, idem: a.id });
    } else {
      const baja = await ctx.db.una('select 1 as x from supresion where valor=$1', [a.para]);
      if (baja) throw Object.assign(new Error('Ese número pidió no recibir SMS'), { definitivo: true });
      const linea = a.linea_id
        ? await ctx.db.una('select agente_id, numero from lineas where id=$1', [a.linea_id])
        : await ctx.db.una(`select agente_id, numero from lineas where cliente_id=$1 and estado='activa'`, [a.cliente_id]);
      if (!linea?.numero) throw Object.assign(new Error('La línea aún no tiene número'), { definitivo: !a.urgente });
      const partes = Math.max(1, Math.ceil(a.texto.length / 134));
      const x = await ctx.treg.llamar('agentline.messages.send', {
        metodo: 'POST', datos: { agent_id: linea.agente_id, to_number: a.para, body: a.texto },
        maxUsd: 0.02 * partes, clienteId: a.cliente_id ?? undefined, idem: a.id, critico: a.urgente });
      r = { simulado: false, id: x.datos?.id ?? x.callId };
    }
    await ctx.db.filas('update avisos set estado=$2, proveedor_id=$3, enviado=$4, error=null where id=$1',
      [id, r.simulado ? 'simulado' : 'enviado', r.id, ahora]);
    return { enviado: !r.simulado, simulado: r.simulado };
  } catch (e) {
    const fin = e.definitivo || ahora - new Date(a.creado) > INSISTIR_MS || (e.estado >= 400 && e.estado < 500 && !PASAJEROS.includes(e.estado));
    // El 409 es un número recién comprado que aún no puede escribir: tarda una hora o más.
    const espera = e.estado === 409 ? 10 : a.urgente ? (a.intentos <= 10 ? 1 : 10) : Math.min(2 ** a.intentos, 60);
    await ctx.db.filas(`update avisos set estado=$2, error=$3, proximo=$4 where id=$1`,
      [id, fin ? 'fallido' : 'pendiente', String(e.message).slice(0, 500), new Date(ahora.getTime() + espera * 60000)]);
    return { enviado: false, error: e.message };
  }
}

export async function enviarPendientes(ctx) {
  const filas = await ctx.db.filas(
    `select id from avisos where estado in ('pendiente','enviando') and proximo <= $1
     order by urgente desc, creado limit 50`, [ctx.ahora()]);
  let enviados = 0;
  for (const f of filas) if ((await enviarAviso(ctx, f.id)).enviado) enviados++;
  return { revisados: filas.length, enviados };
}
