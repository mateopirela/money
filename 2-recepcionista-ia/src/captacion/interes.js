import { nuevoId, emailValido, e164, escapar } from '../nucleo/util.js';
import { DIA } from './reglas.js';
import { alertar, normalizarValor, nuevoToken, numeroDemo, recortar, suprimido, telefonoBonito } from './comun.js';
import { codigoLibre } from './fuente.js';

const visible = (l) => (l && l.estado !== 'baja' ? l : null);
export async function leadPorToken(ctx, token) {
  return typeof token === 'string' && token.length >= 20 ? visible(await ctx.db.una('select * from leads where token=$1', [token])) : null;
}
export async function leadPorCodigo(ctx, codigo) {
  return /^\d{6}$/.test(String(codigo ?? '')) ? visible(await ctx.db.una('select * from leads where codigo_demo=$1', [String(codigo)])) : null;
}

const MAX_DIA = 60; // el formulario es público: nadie debe poder usarlo para bombardear buzones ajenos
/** Alguien pidió información. Guarda el lead y le manda UN correo con el enlace que pidió. No lo apunta a nada más. */
export async function registrarInteres(ctx, { leadId = null, nombre = null, email = null, telefono = null, origen = 'web', nota = null } = {}) {
  const correo = emailValido(email) ? normalizarValor(email) : null, tel = e164(telefono), ahora = ctx.ahora();
  let l = leadId ? await ctx.db.una('select * from leads where id=$1', [leadId]) : null;
  if (!l && correo) l = await ctx.db.una('select * from leads where lower(email)=$1 order by creado limit 1', [correo]);
  if (!l && !correo && !tel) return { registrado: false, motivo: 'sin_contacto' };
  if (!l) {
    l = await ctx.db.una(
      `insert into leads (id, clave, empresa, contacto_nombre, email, telefono, estado, senal, senal_fecha, codigo_demo, token, creado, actualizado)
       values ($1,$2,$3,$4,$5,$6,'interesado',$7,$8,$9,$10,$8,$8) on conflict (clave) do update set actualizado=excluded.actualizado returning *`,
      [nuevoId('lead'), `i:${correo ?? tel}`, recortar(nombre || 'Your company', 120), nombre ? recortar(nombre, 80) : null, correo, tel, JSON.stringify({ tipo: 'entrante', origen: recortar(origen, 40) }), ahora, await codigoLibre(ctx), nuevoToken()]);
  }
  // Pedir información para la secuencia de correos: a partir de aquí contesta a lo que pregunte.
  await ctx.db.filas(`update leads set estado=case when estado in ('cliente','baja') then estado else 'interesado' end, proxima_accion=null,
    codigo_demo=coalesce(codigo_demo,$2), token=coalesce(token,$3), telefono=coalesce(telefono,$4), actualizado=$5 where id=$1`, [l.id, await codigoLibre(ctx), nuevoToken(), tel, ahora]);
  await ctx.db.filas(`update envios set estado='rechazado', error='interes_registrado' where lead_id=$1 and estado in ('borrador','aprobado')`, [l.id]);
  await ctx.db.filas(`insert into visitas (tipo, lead_id, detalle, creado) values ('interes',$1,$2,$3)`, [l.id, JSON.stringify({ origen: recortar(origen, 40), nombre: recortar(nombre, 80), email: correo, telefono: tel, nota: recortar(nota, 500) }), ahora]);
  l = await ctx.db.una('select * from leads where id=$1', [l.id]);
  if (!correo) return { registrado: true, leadId: l.id, correo: false };
  if (await suprimido(ctx.db, correo)) return { registrado: true, leadId: l.id, correo: false, motivo: 'suprimido' };
  const { n } = await ctx.db.una(`select count(*)::int as n from avisos where clave like 'interes:%' and creado > $1`, [new Date(ahora.getTime() - DIA)]);
  if (n >= MAX_DIA) {
    await alertar(ctx, { clave: `interes_tope:${ahora.toISOString().slice(0, 10)}`, mensaje: `Más de ${MAX_DIA} solicitudes de información en 24 h: posible abuso del formulario` });
    return { registrado: true, leadId: l.id, correo: false, motivo: 'tope_diario' };
  }
  const m = await mensajeInteres(ctx, l, origen);
  await ctx.avisar({ clave: `interes:${l.id}:${correo}:${origen === 'partners' ? 'partners' : 'demo'}`, canal: 'email', para: correo, ...m });
  return { registrado: true, leadId: l.id, correo: true };
}

async function mensajeInteres(ctx, l, origen) {
  const c = ctx.config, u = c.urlPublica, numero = await numeroDemo(ctx);
  const partes = origen === 'partners'
    ? [`You asked about the ${c.marca} partner program. Here is the page with the terms: ${u}/partners`,
      'Someone who runs a web or marketing agency can refer plumbing and HVAC companies. Reply to this email with your agency name and website and tell us how many of your clients are in those trades.']
    : [`Here is the demo you asked for: ${u}/demo/${l.token}`,
      ...(numero ? [`You can also call ${telefonoBonito(numero)} and enter code ${l.codigo_demo}. An AI answers and the call is transcribed.`] : []),
      `To start the ${c.diasPrueba}-day trial (a card is required): ${u}/start`];
  const todo = ['Hello,', ...partes, `You are getting this one email because this address was given to us as the contact for the request. We will not add it to a list.`, [c.marca, c.razonSocial, c.direccionPostal].filter(Boolean).join('\n')];
  return { asunto: origen === 'partners' ? `${c.marca} partner program` : `Your ${c.marca} demo link`, texto: todo.join('\n\n'),
    html: todo.map((p) => `<p>${escapar(p).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`).join('') };
}
