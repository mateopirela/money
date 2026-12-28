// Escribir, revisar y enviar. El redactor propone, el revisor (otro rol) decide y las guardas mandan sobre los dos.
import { nuevoId } from '../nucleo/util.js';
import { DIA, ESPERA_DIAS, HORA, MAX_TOQUES, VIGENCIA_VERIFICACION } from './reglas.js';
import { alertar, cabecerasBaja, direccionDe, frenarCaptacion, huella, nombreDe, numeroDemo, parada, suprimir, telefonoBonito, urlBaja } from './comun.js';
import { cupoHoy, faltaParaEnviar, motivoBloqueo, revisarContenido, salud } from './guardas.js';

const MAX_VERSIONES = 3;
const lista = (v) => (Array.isArray(v) ? v : []);
const fechaTexto = (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' }).format(new Date(d));

/** Los únicos hechos que puede usar un correo, cada uno con su fuente. `propio` = habla de esa empresa. */
export function hechosDe(lead) {
  const s = lead.senal ?? {}, p = lead.perfil_demo ?? {}, h = [];
  const mas = (id, texto, fuente, propio = true) => h.push({ id, texto, fuente, propio });
  if (s.tipo === 'oferta_empleo' && s.titulo) mas('oferta', `${lead.empresa} has a public job posting for "${s.titulo}" in ${lead.ciudad}, ${lead.estado_us}${s.fecha ? `, dated ${fechaTexto(s.fecha)}` : ''}.`, s.url);
  if (lead.sitio?.ficha?.abierto24h) mas('abierto_24h', `The Google listing of ${lead.empresa} shows it as open 24 hours.`, lead.sitio.ficha.url);
  if (lista(p.servicios).length) mas('servicios', `Their website lists these services: ${p.servicios.slice(0, 6).join(', ')}.`, lead.sitio?.url);
  if (p.emergencias?.atiende) mas('emergencias', 'Their website says they take emergency calls.', lead.sitio?.url);
  if (lista(p.zona?.ciudades).length) mas('zona', `Their website names these areas: ${p.zona.ciudades.slice(0, 5).join(', ')}.`, lead.sitio?.url);
  if (lead.contacto_nombre) mas('contacto', `${lead.contacto_nombre} is listed as ${lead.contacto_cargo}.`, 'treg.people.search', false);
  return h;
}

export function ofertaTexto(c) {
  return [`${c.marca} is an AI phone receptionist for plumbing and HVAC companies.`, 'It answers calls the office cannot take, collects the job details, requests appointments, flags emergencies and texts the owner.',
    'It says it is an AI in its first sentence. It does not make outbound calls.', `Price: $${c.precioInstalacionUsd} setup and $${c.precioMensualUsd} per month after a ${c.diasPrueba}-day trial that asks for a card.`,
    'A demo page and a demo phone line already loaded with facts from their own website are added below the text by our system.'];
}

const ANGULO = {
  A: 'Lead with the demo: they can hear how an AI receptionist would answer as their company.',
  B: 'Lead with the public fact and the question it raises: who picks up when the office is busy or closed?',
};
const PASO = {
  1: 'First email. Say why you are writing (the fact), what this is, and invite them to try the demo. 50 to 100 words.',
  2: 'Second email. Do not repeat the first. Explain one concrete thing it does on a call that fits their services. 40 to 80 words.',
  3: 'Third email. State plainly what it does not do or where a person is better, and the price. 40 to 80 words.',
  4: 'Last email. Say it is the last one and that the demo stays available. 25 to 50 words.',
};

/** Encarga el texto de quien toca. Deja margen para que haya aprobados esperando su hora. */
export async function redactar(ctx) {
  const freno = await parada(ctx);
  if (freno) return { omitida: freno };
  const falta = await faltaParaEnviar(ctx);
  if (falta.length) {
    await alertar(ctx, { clave: 'captacion_config', mensaje: `Captación encendida pero no puede enviar. Falta: ${falta.join(', ')}`, necesitaDueno: true });
    return { omitida: 'configuracion_incompleta', falta };
  }
  // Quien se quedó sin texto tras todos los reintentos deja sitio a los demás.
  await ctx.db.filas(`update leads l set estado='perdido', motivo_descarte='redaccion_fallida', proxima_accion=null, actualizado=$1 where l.estado in ('con_contacto','en_secuencia')
    and exists (select 1 from tareas_agente t where t.rol='redactor' and t.estado='fallida' and t.reencolados >= 2 and t.entrada->>'leadId'=l.id)`, [ctx.ahora()]);
  const { tope } = await cupoHoy(ctx);
  const { n } = await ctx.db.una(`select count(*)::int as n from envios where estado in ('borrador','aprobado')`);
  const hueco = Math.max(0, tope * 2 - n);
  // Primero los que ya están en secuencia. Se encarga medio día antes para que esté revisado a su hora.
  const leads = await ctx.db.filas(
    `select l.*, (select max(paso) from envios e where e.lead_id=l.id) as ultimo from leads l
     where l.estado in ('con_contacto','en_secuencia') and l.proxima_accion <= $1 and l.email_verificado > $2
       and not exists (select 1 from envios e where e.lead_id=l.id and e.estado in ('borrador','aprobado','rechazado','enviando'))
       and not exists (select 1 from tareas_agente t where t.rol='redactor' and t.entrada->>'leadId'=l.id and (t.entrada->>'paso')::int = 1 + coalesce((select max(paso) from envios e where e.lead_id=l.id), 0))
     order by (l.estado='en_secuencia') desc, l.puntuacion desc limit $3`,
    [new Date(ctx.ahora().getTime() + 12 * HORA), new Date(ctx.ahora().getTime() - VIGENCIA_VERIFICACION), hueco]);
  let encargados = 0;
  for (const l of leads) {
    const paso = (l.ultimo ?? 0) + 1;
    if (paso > MAX_TOQUES) { await terminar(ctx, l.id, 'secuencia_terminada'); continue; }
    await encargarTexto(ctx, l, paso, 1); encargados++;
  }
  return { encargados, enCola: n };
}
const terminar = (ctx, id, motivo) => ctx.db.filas(`update leads set estado='perdido', motivo_descarte=$2, proxima_accion=null, actualizado=$3 where id=$1 and estado in ('con_contacto','en_secuencia')`, [id, motivo, ctx.ahora()]);

async function encargarTexto(ctx, l, paso, version, correcciones = []) {
  const previos = await ctx.db.filas(`select paso, asunto, cuerpo from envios where lead_id=$1 and paso < $2 order by paso`, [l.id, paso]);
  const variante = await ctx.ajuste('captacion_variante', null) ?? l.variante ?? 'A';
  await ctx.encargar({ rol: 'redactor', clave: `redactor:${l.id}:${paso}:${version}`, prioridad: 5, entrada: {
    leadId: l.id, paso, version, variante, destinatario: { nombre: l.contacto_nombre?.split(' ')[0], cargo: l.contacto_cargo, empresa: l.empresa },
    hechos: hechosDe(l).map(({ id, texto }) => ({ id, texto })), oferta: ofertaTexto(ctx.config), encargo: PASO[paso], angulo: ANGULO[variante], correos_anteriores: previos, correcciones } });
}

/** Resultado del redactor: primero las guardas; si pasan, al revisor. */
export async function recibirBorrador(ctx, { leadId, paso, version, variante }, { asunto, cuerpo, hechos_usados }) {
  const l = await ctx.db.una('select * from leads where id=$1', [leadId]);
  if (!l || !['con_contacto', 'en_secuencia'].includes(l.estado)) return;
  asunto = asunto.trim(); cuerpo = cuerpo.trim();
  const hechos = hechosDe(l), motivos = revisarContenido({ asunto, cuerpo, hechosUsados: hechos_usados }, { hechos, config: ctx.config, empresa: l.empresa });
  const e = await ctx.db.una(
    `insert into envios (id, lead_id, paso, asunto, cuerpo, estado, revision, version, variante, huella, creado) values ($1,$2,$3,$4,$5,'borrador',$6,$7,$8,$9,$10)
     on conflict (lead_id, paso) do update set asunto=excluded.asunto, cuerpo=excluded.cuerpo, estado='borrador', revision=excluded.revision, version=excluded.version, huella=excluded.huella
     where envios.estado in ('borrador','rechazado') and (envios.version < excluded.version or (envios.version = excluded.version and (envios.estado='borrador' or $11))) returning id`,
    [nuevoId('env'), l.id, paso, asunto, cuerpo, JSON.stringify({ hechos_usados }), version, variante, huella(asunto, cuerpo), ctx.ahora(), motivos.length > 0]);
  if (!e) return;
  if (motivos.length) return rechazar(ctx, e.id, motivos.map((m) => `Automatic check failed: ${m}`));
  await ctx.encargar({ rol: 'revisor', clave: `revisor:${e.id}:${version}`, prioridad: 5, entrada: {
    envioId: e.id, version, asunto, cuerpo, hechos: hechos.map(({ id, texto, fuente }) => ({ id, texto, fuente })), hechos_usados, oferta: ofertaTexto(ctx.config), destinatario: { nombre: l.contacto_nombre, cargo: l.contacto_cargo, empresa: l.empresa } } });
}

export async function recibirRevision(ctx, { envioId, version }, { aprobado, motivos }) {
  if (!aprobado) return rechazar(ctx, envioId, motivos.length ? motivos : ['Rejected without a reason'], version);
  await ctx.db.filas(`update envios set estado='aprobado', revision=revision || $3::jsonb where id=$1 and version=$2 and estado='borrador'`, [envioId, version, JSON.stringify({ aprobado: true, motivos })]);
}

async function rechazar(ctx, envioId, motivos, version = null) {
  const e = await ctx.db.una(`update envios set estado='rechazado', revision=revision || $2::jsonb where id=$1 and estado in ('borrador','rechazado') and ($3::int is null or version=$3) returning *`,
    [envioId, JSON.stringify({ aprobado: false, motivos }), version]);
  if (!e) return;
  const l = await ctx.db.una('select * from leads where id=$1', [e.lead_id]);
  if (e.version >= MAX_VERSIONES) return terminar(ctx, e.lead_id, 'sin_texto_aprobado');
  await encargarTexto(ctx, l, e.paso, e.version + 1, motivos);
}

/** Mensaje completo: el texto aprobado y lo que añade siempre el código. */
export async function componer(ctx, envio, lead) {
  const c = ctx.config, numero = await numeroDemo(ctx), firma = nombreDe(c.correoVentas);
  const web = `See the demo page made for ${lead.empresa}: ${c.urlPublica}/demo/${lead.token}`;
  const tel = numero ? `Or call ${telefonoBonito(numero)} and enter code ${lead.codigo_demo}. An AI answers and the call is transcribed.` : null;
  const telPrimero = tel && `Call ${telefonoBonito(numero)} and enter code ${lead.codigo_demo} to hear it answer as ${lead.empresa}. An AI answers and the call is transcribed.`;
  const demo = lead.muestra === 'telefono' && tel ? [telPrimero, `Or open the demo page: ${c.urlPublica}/demo/${lead.token}`] : [web, tel].filter(Boolean);
  const texto = [envio.cuerpo, demo.join('\n'), [firma && firma !== c.marca ? firma : null, c.marca].filter(Boolean).join('\n'),
    ['--', `This is an advertisement from ${c.razonSocial}, ${c.direccionPostal}.`, `Unsubscribe (we will not write again): ${urlBaja(ctx, lead.id)}`].join('\n')].join('\n\n');
  return { de: c.correoVentas, para: lead.email, asunto: envio.asunto, texto, responderA: direccionDe(c.correoVentas), cabeceras: cabecerasBaja(ctx, lead.id), idem: envio.id, canal: 'ventas' };
}

// Dentro de una transacción todo se lee por ella, también los ajustes.
const enTx = (ctx, t) => ({ ...ctx, db: t, ajuste: async (k, d = null) => (await t.una('select valor from ajustes where clave=$1', [k]))?.valor ?? d });

/** Reserva bajo cerrojo (cupo y guardas exactos aunque corran dos a la vez) y solo entonces envía. */
export async function enviarUno(ctx, id) {
  const previo = await ctx.db.una('select e.*, row_to_json(l) as lead from envios e join leads l on l.id=e.lead_id where e.id=$1', [id]);
  if (!previo) return { bloqueado: 'no_existe' };
  const mensaje = await componer(ctx, previo, previo.lead);
  await ctx.db.filas(`insert into ajustes (clave, valor) values ('cerrojo_envios','0') on conflict do nothing`);
  const r = await ctx.db.tx(async (t) => {
    await t.una(`select 1 as x from ajustes where clave='cerrojo_envios' for update`);
    const e = await t.una('select * from envios where id=$1 for update', [id]);
    const l = await t.una('select * from leads where id=$1 for update', [e.lead_id]);
    const b = await motivoBloqueo(enTx(ctx, t), t, e, l, hechosDe(l));
    if (!b && (l.email !== mensaje.para || e.asunto !== mensaje.asunto || !mensaje.texto.startsWith(e.cuerpo))) return { codigo: 'cambio_durante_el_envio' };
    if (b) {
      if (b.definitivo) await t.filas(`update envios set estado='rechazado', error=$2 where id=$1 and estado in ('borrador','aprobado')`, [id, b.codigo]);
      return b;
    }
    await t.filas(`update envios set estado='enviando', reservado=$2, mensaje=$3 where id=$1`, [id, ctx.ahora(), JSON.stringify(mensaje)]);
    // La secuencia avanza al reservar: pase lo que pase con la red, este toque cuenta.
    const espera = ESPERA_DIAS[e.paso];
    await t.filas(`update leads set estado='en_secuencia', proxima_accion=$2, actualizado=$3 where id=$1`,
      [l.id, new Date(ctx.ahora().getTime() + (espera ?? 7) * DIA), ctx.ahora()]);
    return null;
  });
  if (r) return { bloqueado: r.codigo };
  return despachar(ctx, id, mensaje);
}

// SMTP no tiene clave de idempotencia: solo se repite si es seguro que no salió. Ante la duda se da por salido.
async function despachar(ctx, id, mensaje) {
  try {
    const r = await ctx.correo.enviar(mensaje);
    await ctx.db.filas(`update envios set estado=case when estado='enviando' then $2 else estado end, proveedor_id=$3, enviado=$4, error=null where id=$1`, [id, r.simulado ? 'simulado' : 'enviado', r.id, ctx.ahora()]);
    return { enviado: true };
  } catch (e) {
    const estado = e.rebote ? 'rebotado' : e.noSalio ? 'enviando' : 'fallido';
    await ctx.db.filas(`update envios set estado=$2, error=$3 where id=$1 and estado='enviando'`, [id, estado, `${e.noSalio ? NO_SALIO : ''}${e.message}`.slice(0, 300)]);
    if (e.rebote) { await suprimir(ctx, mensaje.para, 'rebote'); await vigilarSalud(ctx); }
    return { error: e.message };
  }
}

const NO_SALIO = 'no salió: ';
/** Reintenta hasta 20 h lo que seguro no salió. Lo que quedó a medias se da por salido: mejor perder un correo que mandarlo dos veces. */
async function recuperar(ctx) {
  const ahora = ctx.ahora().getTime(); let n = 0;
  const filas = await ctx.db.filas(`select e.id, e.mensaje, e.reservado, e.error, l.estado as lead_estado from envios e join leads l on l.id=e.lead_id where e.estado='enviando' and e.reservado < $1`, [new Date(ahora - 10 * 60000)]);
  for (const f of filas) {
    if (!f.error?.startsWith(NO_SALIO) || ahora - new Date(f.reservado) > 20 * HORA || f.lead_estado !== 'en_secuencia') {
      await ctx.db.filas(`update envios set estado='fallido', error='resultado desconocido: no se repite' where id=$1 and estado='enviando'`, [f.id]);
    } else { await despachar(ctx, f.id, f.mensaje); n++; }
  }
  return n;
}

export async function enviar(ctx) {
  const p = await parada(ctx);
  if (p) return { omitida: p };
  if ((await faltaParaEnviar(ctx)).length) return { omitida: 'configuracion_incompleta' };
  if (await vigilarSalud(ctx)) return { omitida: 'salud_del_dominio' };
  // Sin leer el buzón no sabemos quién ha pedido la baja: no se escribe a nadie.
  const buzon = await ctx.db.una(`select ultima_ok from rutinas where nombre='captacion-buzon'`);
  if (buzon && !(ctx.ahora() - new Date(buzon.ultima_ok ?? 0) < HORA)) return { omitida: 'buzon_sin_leer' };
  const recuperados = await recuperar(ctx);
  const filas = await ctx.db.filas(`select e.id from envios e join leads l on l.id=e.lead_id
    where e.estado='aprobado' and l.proxima_accion <= $1 order by e.paso desc, l.puntuacion desc limit 60`, [ctx.ahora()]);
  const r = { enviados: 0, recuperados, bloqueados: {} };
  for (const f of filas) {
    const x = await enviarUno(ctx, f.id);
    if (x.enviado) { r.enviados++; if (r.enviados >= 2) break; continue; } // de dos en dos por ronda: el día se reparte solo
    const motivo = x.bloqueado ?? 'error_de_envio';
    r.bloqueados[motivo] = (r.bloqueados[motivo] ?? 0) + 1;
    if (['cupo_diario', 'salud_del_dominio', 'freno_captacion', 'freno_general', 'error_de_envio'].includes(motivo)) break;
  }
  return r;
}

export async function vigilarSalud(ctx) {
  const { motivo, n } = await salud(ctx);
  if (motivo) await frenarCaptacion(ctx, `${motivo} en los últimos ${n} envíos`, `captacion_salud:${ctx.ahora().toISOString().slice(0, 10)}`);
  return motivo;
}

/** Los rechazos definitivos al enviar dejan el lead parado: aquí se cierran. */
export async function cerrarSecuencias(ctx) {
  const r = await ctx.db.filas(`update leads l set estado='perdido', motivo_descarte='secuencia_terminada', proxima_accion=null, actualizado=$1
    where estado='en_secuencia' and proxima_accion <= $1 and exists (select 1 from envios e where e.lead_id=l.id and e.paso=$2 and e.estado not in ('borrador','aprobado','enviando')) returning id`, [ctx.ahora(), MAX_TOQUES]);
  const s = await ctx.db.filas(`update leads l set estado='perdido', motivo_descarte='envio_rechazado', proxima_accion=null, actualizado=$1
    where estado in ('con_contacto','en_secuencia') and exists (select 1 from envios e where e.lead_id=l.id and e.estado='rechazado' and e.error is not null) returning id`, [ctx.ahora()]);
  return { terminadas: r.length, rechazadas: s.length };
}
