// Barreras en código. Ningún modelo puede saltarlas: se pasan al aprobar el texto y otra vez en el momento de enviar.
import { emailValido } from '../nucleo/util.js';
import { DIA, MAX_TOQUES, MIN_ENTRE_TOQUES, RAMPA, REBOTE_MAX, VIGENCIA_VERIFICACION, diaLocal, dominioCorreo, enHorario, norm } from './reglas.js';
import { direccionDe, huella, parada, suprimido } from './comun.js';

const NUM = /\d+(?:[.,]\d+)*/g;
export const numeros = (t) => (String(t).match(NUM) ?? []).map((n) => n.replace(/,(?=\d{3}\b)/g, '').replace(/\.0+$/, ''));
const LETRAS = /\b(two|three|four|five|six|seven|eight|nine|ten|dozens?|hundreds?|thousands?|millions?|half|percent|double|triple)\b/i;

export const cifrasOferta = (c) => [c.precioMensualUsd, c.precioInstalacionUsd, c.diasPrueba, c.minutosPrueba, c.minutosMes].map(String).concat(['24', '7']);

const ENGANO = /\b(urgent|invoice|overdue|final notice|last chance|act now|your account|account (alert|suspended)|payment|refund|verify your|you('ve| have) won|winner|prize|free money|legal notice|complaint|as discussed|per our (call|conversation)|following up on our|our (call|meeting)|job application|applying|application for|resume|candidate|appointment|service request|quote request|need a plumber|leak at)\b/i;
const FALSO = /\b(guarantee[ds]?|proven|trusted by|our (clients|customers)|customers like you|companies like yours|we('ve| have) helped|case stud(y|ies)|testimonials?|award[- ]winning|industry[- ]leading|#1|number one|best in|never miss|100%|risk[- ]free|double your|triple your|increase your (revenue|sales|bookings)|save you|studies show|research shows|statistics)\b/i;
const EXPERIENCIA = /\b(i (called|phoned|tried calling|spoke|talked|visited|met|drove|used your)|we (spoke|talked|met)|i'?m a (real )?(human|person)|a friend (told|recommended)|your (neighbor|customer) (told|recommended))\b/i;

/** Texto escrito por el redactor. Devuelve la lista de motivos; vacía = pasa. */
export function revisarContenido({ asunto, cuerpo, hechosUsados = [] }, { hechos, config, empresa }) {
  const m = [], a = String(asunto ?? ''), c = String(cuerpo ?? ''), todo = `${a}\n${c}`;
  if (a.trim().length < 4 || a.length > 70 || /[\r\n]/.test(a)) m.push('asunto_longitud');
  if (/^\s*(re|fwd?|fw|aw|rv)\s*[:\]]/i.test(a) || /\b(re|fwd?):/i.test(a)) m.push('asunto_falso_re');
  if (ENGANO.test(a)) m.push('asunto_enganoso');
  if (/!/.test(a) || /\b[A-Z]{5,}\b/.test(a.replace(/\bHVAC\b/g, '')) || /\p{Extended_Pictographic}/u.test(todo)) m.push('estilo_spam');
  const palabras = c.split(/\s+/).filter(Boolean).length;
  if (palabras < 25 || palabras > 130) m.push('cuerpo_longitud');
  if (/<[a-z/!][^>]*>/i.test(todo) || /\]\(|\*\*|^#{1,4} /m.test(c)) m.push('no_es_texto_plano');
  // Enlaces, teléfonos y firma los pone el código: si aparecen en el texto, son inventados.
  if (/(https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|ai|co)\b)/i.test(todo) || /\S+@\S+/.test(todo)) m.push('enlace_en_el_texto');
  if (/\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}/.test(todo)) m.push('telefono_en_el_texto');
  if (/\{\{|\}\}|\[[^\]]*\]|\b(undefined|null|NaN|lorem|xxx|insert (name|company))\b/i.test(todo)) m.push('hueco_sin_rellenar');
  if (FALSO.test(todo)) m.push('promesa_o_prueba_inventada');
  if (EXPERIENCIA.test(todo)) m.push('experiencia_falsa');
  const permitidos = new Set([...hechos.flatMap((h) => numeros(h.texto)), ...cifrasOferta(config)]);
  if (numeros(todo).some((n) => !permitidos.has(n))) m.push('cifra_sin_hecho');
  const textoHechos = hechos.map((h) => h.texto).join(' ');
  if (LETRAS.test(todo) && !LETRAS.test(textoHechos)) m.push('cantidad_sin_hecho');
  const ids = new Set(hechos.filter((h) => h.propio).map((h) => h.id));
  if (!hechosUsados.length || hechosUsados.some((h) => !hechos.some((x) => x.id === h)) || !hechosUsados.some((h) => ids.has(h))) m.push('sin_hecho_propio');
  const propias = norm(empresa).split(' ').filter((w) => w.length > 2);
  if (propias.length && !propias.some((w) => norm(todo).split(' ').includes(w))) m.push('no_nombra_a_la_empresa');
  return m;
}

/** Correos por día según los días con envíos ya hechos: si se para, la rampa no avanza sola. */
export function topeDelDia(diasPrevios, max) { return Math.min(max, RAMPA[Math.min(Math.floor(diasPrevios / 5), RAMPA.length - 1)]); }
const SALIDOS = `('enviando','enviado','simulado','rebotado','queja','fallido')`;

export async function cupoHoy(ctx, db = ctx.db) {
  const ahora = ctx.ahora(), hoy = diaLocal(ahora);
  const filas = await db.filas(`select to_char(reservado at time zone 'America/New_York','YYYY-MM-DD') as dia, count(*)::int as n from envios
    where estado in ${SALIDOS} and reservado > $1 group by 1`, [new Date(ahora.getTime() - 45 * DIA)]);
  const usados = filas.find((f) => f.dia === hoy)?.n ?? 0;
  const tope = topeDelDia(filas.filter((f) => f.dia < hoy).length, ctx.config.maxCorreosDia);
  return { tope, usados, libres: Math.max(0, tope - usados) };
}

/** Salud de los últimos 100 envíos desde la última revisión humana o del operador. */
export async function salud(ctx, db = ctx.db) {
  const desde = new Date(await ctx.ajuste('captacion_salud_desde', '2000-01-01T00:00:00Z'));
  const f = await db.una(`select count(*)::int as n, (count(*) filter (where estado='rebotado'))::int as rebotes, (count(*) filter (where estado='queja'))::int as quejas
    from (select estado from envios where estado in ('enviado','rebotado','queja') and reservado > $1 order by reservado desc limit 100) x`, [desde]);
  // Con pocos envíos un solo rebote ya supera el 3 %: se exige un segundo para no parar por azar.
  const motivo = f.quejas >= 1 ? 'una queja de spam' : f.rebotes >= 2 && f.rebotes / f.n > REBOTE_MAX ? `rebotes del ${(100 * f.rebotes / f.n).toFixed(1)} %` : null;
  return { ...f, motivo };
}

/** Qué falta para poder vender por correo. Vacío = se puede. */
export async function faltaParaEnviar(ctx) {
  const c = ctx.config, f = [];
  if (!ctx.buzon) f.push('VENTAS_SMTP_URL y VENTAS_IMAP_URL');
  if (!emailValido(direccionDe(c.correoVentas))) f.push('CORREO_VENTAS');
  else if (dominioCorreo(direccionDe(c.correoVentas)) === dominioCorreo(direccionDe(c.correoServicio))) f.push('CORREO_VENTAS en un dominio distinto del de servicio');
  if (!c.direccionPostal) f.push('DIRECCION_POSTAL');
  if (!c.razonSocial) f.push('RAZON_SOCIAL');
  if (c.secreto.length < 32) f.push('SECRETO_APP');
  if (!c.urlPublica.startsWith('https://')) f.push('URL_PUBLICA con https');
  // Solo el dueño puede confirmarlo, en el entorno: ningún agente tiene cómo encenderlo.
  if (!c.correoFrioAutorizado) f.push('CORREO_FRIO_AUTORIZADO');
  return f;
}

/** Última comprobación, dentro de la transacción que reserva el envío. Devuelve { codigo, definitivo } o null. */
export async function motivoBloqueo(ctx, db, envio, lead, hechos) {
  const ahora = ctx.ahora(), no = (codigo, definitivo = false) => ({ codigo, definitivo });
  const p = await parada(ctx);
  if (p) return no(p);
  if ((await faltaParaEnviar(ctx)).length) return no('configuracion_incompleta');
  if ((await salud(ctx, db)).motivo) return no('salud_del_dominio');
  if (envio.estado !== 'aprobado' || envio.revision?.aprobado !== true || envio.huella !== huella(envio.asunto, envio.cuerpo)) return no('sin_aprobacion_del_revisor', true);
  if (!['con_contacto', 'en_secuencia'].includes(lead.estado)) return no('lead_fuera_de_secuencia', true);
  if (await suprimido(db, lead.email, lead.dominio)) return no('suprimido', true);
  if (lead.email_veredicto !== 'valid' || !lead.email_verificado) return no('correo_no_verificado', true);
  if (ahora - new Date(lead.email_verificado) > VIGENCIA_VERIFICACION) return no('verificacion_caducada');
  if (dominioCorreo(lead.email) !== lead.dominio) return no('correo_de_otro_dominio', true);
  if (await db.una(`select 1 as x from clientes where lower(email)=$1 or lower(email) like '%@' || $2`, [lead.email, lead.dominio])) return no('ya_es_cliente', true);
  if (await db.una(`select 1 as x from respuestas where (lead_id=$1 or lower(de)=$2 or lower(de) like '%@' || $3) and coalesce(clasificacion,'') <> 'out_of_office'`, [lead.id, lead.email, lead.dominio])) return no('ya_respondio', true);
  if (envio.paso > MAX_TOQUES) return no('demasiados_toques', true);
  const previos = await db.una(`select count(*)::int as n, max(reservado) as ultimo from envios where lead_id=$1 and id<>$2 and estado in ${SALIDOS}`, [lead.id, envio.id]);
  if (previos.n >= MAX_TOQUES) return no('demasiados_toques', true);
  if (previos.ultimo && ahora - new Date(previos.ultimo) < MIN_ENTRE_TOQUES) return no('menos_de_48_h');
  if (!enHorario(ahora, lead.zona_horaria)) return no('fuera_de_horario');
  if ((await cupoHoy(ctx, db)).libres <= 0) return no('cupo_diario');
  const c = revisarContenido({ asunto: envio.asunto, cuerpo: envio.cuerpo, hechosUsados: envio.revision.hechos_usados }, { hechos, config: ctx.config, empresa: lead.empresa });
  if (c.length) return no(`contenido:${c[0]}`, true);
  if (await db.una(`select 1 as x from envios where cuerpo=$1 and lead_id<>$2 and estado in ${SALIDOS}`, [envio.cuerpo, lead.id])) return no('texto_repetido', true);
  return null;
}
