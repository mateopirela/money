// Lo que vuelve por correo: entregas, rebotes, quejas y respuestas. Se guarda primero y se procesa después; repetirlo no hace daño.
import { nuevoId, hmac, iguales, ErrorHttp } from '../nucleo/util.js';
import { DIA, HORA, dominioCorreo, esCorreoGratuito } from './reglas.js';
import { alertar, cabecerasBaja, direccionDe, frenarCaptacion, numeroDemo, recortar, suprimido, suprimir, suprimirEmpresa, telefonoBonito, urlBaja } from './comun.js';
import { ofertaTexto } from './secuencia.js';
import { cifrasOferta, numeros } from './guardas.js';

/** Firma Svix: HMAC-SHA256 de "id.fecha.cuerpo" con el secreto en base64. Cinco minutos de margen contra repeticiones. */
export function firmaValida(ctx, cab, crudo) {
  const id = cab['svix-id'], ts = cab['svix-timestamp'], firmas = String(cab['svix-signature'] ?? '');
  const secreto = ctx.config.resendWebhookSecret.replace(/^whsec_/, '');
  if (!secreto || !id || !/^\d+$/.test(ts ?? '') || Math.abs(ctx.ahora().getTime() / 1000 - Number(ts)) > 300) return false;
  const buena = hmac(Buffer.from(secreto, 'base64'), Buffer.concat([Buffer.from(`${id}.${ts}.`), crudo]), 'base64');
  return firmas.split(' ').some((f) => { const [v, s] = f.split(/,(.*)/s); return v === 'v1' && iguales(s, buena); });
}

export async function webhookResend(ctx, req) {
  if (!firmaValida(ctx, req.cabeceras, req.crudo)) throw new ErrorHttp(401, 'bad signature');
  const e = req.json(), id = `resend:${req.cabeceras['svix-id']}`;
  await ctx.db.filas(`insert into eventos_externos (id, origen, tipo, payload, creado) values ($1,'resend',$2,$3,$4) on conflict (id) do nothing`, [id, recortar(e.type, 60), JSON.stringify(e), ctx.ahora()]);
  await procesarEvento(ctx, id); // si falla queda guardado y lo repite la rutina
  return { json: { ok: true } };
}

export async function procesarEvento(ctx, id) {
  const f = await ctx.db.una(`update eventos_externos set intentos=intentos+1 where id=$1 and estado<>'procesado' and intentos < 8 returning *`, [id]);
  if (!f) return;
  try {
    const d = f.payload.data ?? {};
    if (f.tipo === 'email.received') await recibirCorreo(ctx, d);
    else if (['email.delivered', 'email.bounced', 'email.complained', 'email.failed', 'email.suppressed'].includes(f.tipo)) await resultadoEnvio(ctx, f.tipo.slice(6), d);
    await ctx.db.filas(`update eventos_externos set estado='procesado', error=null, procesado=$2 where id=$1`, [id, ctx.ahora()]);
  } catch (e) {
    await ctx.db.filas(`update eventos_externos set estado='error', error=$2 where id=$1`, [id, recortar(e.message, 300)]);
  }
}
export async function repetirEventos(ctx) {
  const filas = await ctx.db.filas(`select id from eventos_externos where origen='resend' and estado<>'procesado' and intentos < 8 order by creado limit 30`);
  for (const f of filas) await procesarEvento(ctx, f.id);
  return { repetidos: filas.length };
}

async function resultadoEnvio(ctx, tipo, d) {
  const para = direccionDe([].concat(d.to ?? [])[0]);
  // El aviso puede llegar antes de que guardemos el id del proveedor: entonces se busca lo que está saliendo hacia esa dirección.
  const e = await ctx.db.una('select e.*, l.email from envios e join leads l on l.id=e.lead_id where e.proveedor_id=$1', [d.email_id ?? ''])
    ?? await ctx.db.una(`select e.*, l.email from envios e join leads l on l.id=e.lead_id where e.estado='enviando' and lower(l.email)=$1 and e.asunto=$2 order by e.reservado desc limit 1`, [para, d.subject ?? '']);
  if (!e) { // correo de servicio: una queja también cuenta para no volver a venderle
    if (tipo === 'complained' && para) await suprimir(ctx, para, 'queja');
    return;
  }
  await ctx.db.filas(`update envios set proveedor_id=coalesce(proveedor_id,$2), estado=case when estado='enviando' then 'enviado' else estado end, enviado=coalesce(enviado,$3) where id=$1`, [e.id, d.email_id ?? null, ctx.ahora()]);
  if (tipo === 'delivered') return ctx.db.filas('update envios set entregado=coalesce(entregado,$2) where id=$1', [e.id, ctx.ahora()]);
  if (tipo === 'bounced' && /^(temporary|transient)$/i.test(d.bounce?.type ?? '')) return ctx.db.filas('update envios set error=$2 where id=$1', [e.id, 'rebote temporal']);
  if (tipo === 'complained') {
    await ctx.db.filas(`update envios set estado='queja', error='marcado como spam' where id=$1`, [e.id]);
    await suprimirEmpresa(ctx, e.email, 'queja');
    return frenarCaptacion(ctx, 'una queja de spam', `queja:${e.id}`);
  }
  await ctx.db.filas(`update envios set estado=$2, error=$3 where id=$1 and estado<>'queja'`, [e.id, tipo === 'failed' ? 'fallido' : 'rebotado', recortar(d.bounce?.message ?? tipo, 300)]);
  if (tipo !== 'failed') await suprimir(ctx, e.email, 'rebote');
  const { vigilarSalud } = await import('./secuencia.js');
  return vigilarSalud(ctx);
}

/** Solo lo que ha escrito ahora: sin el texto citado, que lleva nuestro propio "Unsubscribe". */
export function sinCita(texto) {
  const l = String(texto ?? '').replace(/\r/g, '').split('\n');
  const corte = l.findIndex((x, i) => /^\s*(on .{5,200}wrote:?|-{2,}\s*original message|_{10,}|from:\s.+@)/i.test(x) || (/^\s*on .{5,}$/i.test(x) && /wrote:\s*$/i.test(l[i + 1] ?? '')));
  return (corte >= 0 ? l.slice(0, corte) : l).filter((x) => !/^\s*>/.test(x)).join('\n').trim();
}
const deHtml = (h) => String(h ?? '').replace(/<(blockquote|style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<div class="gmail_quote[\s\S]*$/i, ' ').replace(/<br\s*\/?>|<\/(p|div)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"');

const BAJA = /\b(unsubscribe|opt[- ]?out|remove (me|us|my|this)|take (me|us) off|stop (emailing|contacting|sending|writing|messaging)|do(n'?t| not) (contact|email|e-mail|write|message)|no more emails?|leave (me|us) alone)\b/i;
const LEGAL = /\b(lawyer|attorney|lawsuit|legal action|sue you|suing|cease and desist|ftc|fcc|attorney general|can-?spam|tcpa|small claims|report(ing)? you|harass\w*)\b/i;
export function reglaRapida(texto) {
  if (LEGAL.test(texto)) return 'angry_legal';
  if (BAJA.test(texto) || /^\s*(stop|remove|no more)[\s.!]*$/i.test(texto)) return 'unsubscribe';
  return null;
}
const esAutomatico = (de, h) => /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)([+@-]|$)/i.test(de)
  || (h['auto-submitted'] && !/^no$/i.test(h['auto-submitted'])) || /^(bulk|junk|auto_reply)$/i.test(h.precedence ?? '') || h['x-autoreply'] || h['x-autorespond'];

async function recibirCorreo(ctx, d) {
  if (!d.email_id) return;
  if (await ctx.db.una('select 1 as x from respuestas where proveedor_id=$1 and clasificacion is not null', [d.email_id])) return;
  // El webhook solo trae metadatos; el texto se pide aparte.
  const r = await ctx.fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(d.email_id)}`, { headers: { authorization: `Bearer ${ctx.config.resendKey}` }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Resend no devolvió el correo: HTTP ${r.status}`);
  const m = await r.json();
  return recibirMensaje(ctx, { id: d.email_id, de: m.from ?? d.from, asunto: m.subject ?? d.subject, texto: m.text, html: m.html, mensajeId: m.message_id ?? d.message_id,
    cabeceras: Object.fromEntries(Object.entries(m.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])), autenticacion: m.authentication });
}

/** Buzón de ventas por IMAP: respuestas y rebotes. La posición avanza solo cuando todo quedó guardado. */
export async function leerBuzon(ctx) {
  if (!ctx.buzon) return { omitida: 'sin_buzon' };
  const { posicion, mensajes, reiniciado } = await ctx.buzon.leer(await ctx.ajuste('buzon_posicion')).catch((e) => { throw new Error(`Buzón de ventas: ${e.message}`); });
  if (reiniciado) await alertar(ctx, { clave: `buzon:${posicion.validez}`, mensaje: 'El buzón de ventas se reinició: puede haber respuestas sin leer.' });
  for (const m of mensajes) {
    const id = m.id ?? `${posicion.validez}:${m.uid}`;
    try {
      if (m.rebote) {
        if (m.rebote.permanente || m.rebote.temporal) await resultadoEnvio(ctx, 'bounced', { email_id: m.rebote.original, to: m.rebote.para, bounce: { type: m.rebote.permanente ? 'permanent' : 'temporary', message: m.asunto } });
      } else await recibirMensaje(ctx, { ...m, id, mensajeId: m.id });
    } catch (e) {
      // Un mensaje que falla tres veces se aparta: no puede tapar las bajas que vienen detrás.
      const previo = await ctx.ajuste('buzon_fallo'), veces = previo?.uid === m.uid ? previo.veces + 1 : 1;
      await ctx.fijarAjuste('buzon_fallo', { uid: m.uid, veces });
      if (veces < 3) throw e;
      await alertar(ctx, { clave: `buzon:${posicion.validez}:${m.uid}`, gravedad: 'critica', necesitaDueno: true, mensaje: `No se pudo tratar un correo del buzón de ventas (UID ${m.uid}). Hay que leerlo a mano por si pide la baja: ${e.message}` });
    }
    await ctx.fijarAjuste('buzon_posicion', { validez: posicion.validez, uid: m.uid });
  }
  await ctx.fijarAjuste('buzon_posicion', posicion);
  // SMTP no confirma entregas: 48 h sin rebote cuentan como entregado. Va después de leer, para que un rebote pendiente gane.
  await ctx.db.filas(`update envios set entregado=enviado where estado='enviado' and entregado is null and enviado < $1::timestamptz - interval '48 hours'`, [ctx.ahora()]);
  return { leidos: mensajes.length };
}

async function recibirMensaje(ctx, m) {
  const cab = m.cabeceras ?? {}, de = direccionDe(m.de), dom = dominioCorreo(de);
  if (!dom || [ctx.config.correoVentas, ctx.config.correoServicio].some((x) => direccionDe(x) === de)) return; // nunca contestarnos a nosotros mismos
  const texto = recortar(sinCita(m.texto || deHtml(m.html)), 6000), asunto = recortar(m.asunto, 200).replace(/[\r\n]+/g, ' ');
  // Quien contesta desde otra dirección se reconoce por el mensaje al que responde.
  const hilo = [...`${cab['in-reply-to'] ?? ''} ${cab.references ?? ''}`.matchAll(/<[^<>\s]+>/g)].map((x) => x[0]);
  const lead = await ctx.db.una(`select l.* from leads l join envios e on e.lead_id=l.id where e.proveedor_id = any($1) limit 1`, [hilo]) ?? await ctx.db.una(`select * from leads where lower(email)=$1 or ($2::text is not null and dominio=$2) order by (lower(email)=$1) desc nulls last limit 1`, [de, esCorreoGratuito(dom) ? null : dom]);
  const autentico = ['spf', 'dkim', 'dmarc'].some((k) => m.autenticacion?.[k] === 'pass') && m.autenticacion?.dmarc !== 'fail';
  const cliente = autentico ? await ctx.db.una(`select id, estado from clientes where lower(email)=$1 order by creado desc limit 1`, [de]) : null;
  // Una baja vale aunque el correo parezca automático (listas y buzones de grupo añaden esas cabeceras).
  const auto = Boolean(esAutomatico(de, cab)), regla = /^(mailer-daemon|postmaster)@/i.test(de) ? null : reglaRapida(`${/^re:/i.test(asunto) ? '' : asunto}\n${texto}`);
  const rapida = auto && regla !== 'unsubscribe' ? null : regla;
  await ctx.db.filas(`insert into respuestas (id, lead_id, cliente_id, de, asunto, texto, proveedor_id, mensaje_id, creado) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (proveedor_id) do nothing`,
    [nuevoId('res'), lead?.id ?? null, cliente?.id ?? null, de, asunto, texto, m.id, recortar(m.mensajeId, 300) || null, ctx.ahora()]);
  const fila = await ctx.db.una('select * from respuestas where proveedor_id=$1', [m.id]);
  if (fila.clasificacion) return; // ya tratada
  if (auto && !rapida) return aplicarRespuesta(ctx, fila, { clasificacion: 'out_of_office', respuesta: null, volver: null });
  // Cualquier respuesta humana para la secuencia ya, antes de saber qué dice.
  if (lead) {
    await ctx.db.filas(`update leads set estado='respondio', proxima_accion=null, actualizado=$2 where id=$1 and estado in ('nuevo','calificado','con_contacto','en_secuencia','perdido')`, [lead.id, ctx.ahora()]);
    await ctx.db.filas(`update envios set estado='rechazado', error='ya_respondio' where lead_id=$1 and estado in ('borrador','aprobado')`, [lead.id]);
  }
  if (rapida) return aplicarRespuesta(ctx, fila, { clasificacion: rapida, respuesta: null, volver: null });
  await ctx.encargar({ rol: 'respondedor', clave: `respondedor:${fila.id}`, prioridad: 2, entrada: {
    respuestaId: fila.id, de, asunto, texto: recortar(texto, 4000), es_cliente: Boolean(cliente), empresa: lead?.empresa ?? null, hoja: await hojaDeHechos(ctx) } });
}

export async function hojaDeHechos(ctx) {
  const c = ctx.config, n = await numeroDemo(ctx);
  return [...ofertaTexto(c), `The trial includes ${c.minutosPrueba} call minutes; the plan includes ${c.minutosMes} minutes per month.`,
    'It works by forwarding calls the office does not answer to a number we provide. The business keeps its own number.',
    'Appointments are requests: the office confirms them, because we do not see its calendar.', 'It can speak English and Spanish.',
    'Calls are transcribed and callers are told so at the start.', 'Customers can cancel from their account page. We do not have testimonials or published results.',
    'We found the company through public information: a job posting or its Google listing, and its own website.', 'These emails are written with AI and sent automatically; say so plainly if asked. There is no sales call.',
    `Company: ${c.razonSocial}, ${c.direccionPostal}.`, n ? `The demo line is ${telefonoBonito(n)}.` : 'The demo is available as a web page.'];
}

const PROMESA = /\b(guarantee[ds]?|refund|discount|for free|free month|waive|lawyer|legal advice|we promise|our (clients|customers) (say|love|report)|testimonial|integrat\w+ with|i'?m (a )?(real )?(human|person)|never miss|proven)\b/i;
/** Barrera de las respuestas automáticas. */
export function revisarContestacion(ctx, texto, hoja, pregunta = '') {
  const m = [], t = String(texto ?? '');
  const palabras = t.split(/\s+/).filter(Boolean).length;
  if (palabras < 5 || palabras > 170) m.push('longitud');
  if (/(https?:|www\.)/i.test(t) || /\S+@\S+/.test(t)) m.push('enlace');
  if (/<[a-z/!][^>]*>/i.test(t) || /\{\{|\[[^\]]*\]/.test(t)) m.push('formato');
  if (PROMESA.test(t)) m.push('promesa');
  const ok = new Set([...hoja.flatMap(numeros), ...cifrasOferta(ctx.config)]);
  if (numeros(t).some((n) => !ok.has(n))) m.push('cifra_fuera_de_la_hoja');
  if (/\b(are you|is this|talking to|written by) (an? )?(ai|bot|robot|human|real|person|machine)\b/i.test(pregunta) && !/\bAI\b/.test(t)) m.push('no_reconoce_ser_ia');
  return m;
}

const PARA = { angry_legal: 'escalada', unsubscribe: 'cerrada', no: 'cerrada', out_of_office: 'cerrada' };
/** Qué se hace con cada clase de respuesta. Idempotente: se puede repetir tras una caída. */
export async function aplicarRespuesta(ctx, fila, { clasificacion, respuesta, volver, accion = 'ninguna' }) {
  const f = await ctx.db.una('select * from respuestas where id=$1', [fila.id]);
  if (!f || f.estado !== 'nueva') return;
  const ahora = ctx.ahora();
  const cerrar = (estado) => ctx.db.filas('update respuestas set clasificacion=$2, estado=$3 where id=$1', [f.id, clasificacion, estado]);
  const lead = (estado) => f.lead_id && ctx.db.filas(`update leads set estado=$2, proxima_accion=null, actualizado=$3 where id=$1 and estado not in ('cliente','baja')`, [f.lead_id, estado, ahora]);
  const escrito = f.lead_id ? await ctx.db.una('select email, dominio from leads where id=$1', [f.lead_id]) : null;
  const callar = async (motivo) => { // a quien contesta y también a la dirección y empresa a las que escribimos
    for (const x of new Set([f.de, escrito?.email].filter(Boolean))) await suprimirEmpresa(ctx, x, motivo);
    if (escrito?.dominio) await suprimir(ctx, escrito.dominio, motivo);
  };
  if (clasificacion === 'unsubscribe') await callar('baja_por_respuesta');
  if (clasificacion === 'no') { for (const x of new Set([f.de, escrito?.email].filter(Boolean))) await suprimir(ctx, x, 'no_interesado'); await lead('perdido'); }
  if (clasificacion === 'angry_legal') {
    await callar('enfado_o_amenaza_legal');
    await alertar(ctx, { clave: `legal:${f.id}`, mensaje: `Respuesta ${f.id} con enfado o amenaza legal. No se contesta. Hay que leerla.`, gravedad: 'critica', necesitaDueno: true });
  }
  if (clasificacion === 'out_of_office' && f.lead_id) {
    // Una ausencia no es una respuesta: se retoma cuando vuelva, nunca antes de una semana.
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(volver ?? '') ? new Date(`${volver}T15:00:00Z`).getTime() + DIA : 0;
    const cuando = new Date(Math.min(Math.max(dia || 0, ahora.getTime() + 7 * DIA), ahora.getTime() + 45 * DIA));
    await ctx.db.filas(`update leads set estado=case when exists (select 1 from envios where lead_id=$1 and reservado is not null) then 'en_secuencia' else estado end, proxima_accion=$2, actualizado=$3
      where id=$1 and estado in ('con_contacto','en_secuencia','respondio')`, [f.lead_id, cuando, ahora]);
  }
  if (PARA[clasificacion]) return cerrar(PARA[clasificacion]);

  if (clasificacion === 'customer_support' && !f.cliente_id) accion = 'escalar'; // no sabemos quién es: nada de datos de cuenta
  if (clasificacion === 'interested') await lead('interesado');
  if (accion === 'enlace_panel' && f.cliente_id) {
    const { enlacePanel } = await import('../web/index.js');
    const c = await ctx.db.una('select email, nombre_negocio from clientes where id=$1', [f.cliente_id]);
    if (enlacePanel) {
      // El enlace va siempre al correo registrado, no a quien escribe: un remitente falso no gana nada.
      await ctx.avisar({ clave: `soporte:${f.id}`, canal: 'email', para: c.email, clienteId: f.cliente_id, asunto: 'Your account link',
        texto: `Hello,\n\nHere is a sign-in link for ${c.nombre_negocio}. You can change your details, see billing or cancel from there:\n\n${await enlacePanel(ctx, f.cliente_id)}\n\n${ctx.config.marca}` });
      return cerrar('contestada');
    }
    accion = 'escalar';
  }
  const hoja = await hojaDeHechos(ctx);
  const motivos = accion === 'escalar' ? ['el agente pide ayuda'] : !respuesta ? ['sin contestación'] : revisarContestacion(ctx, respuesta, hoja, f.texto);
  const { n } = await ctx.db.una(`select count(*)::int as n from respuestas where lower(de)=$1 and estado='contestada' and creado > $2`, [f.de, new Date(ahora.getTime() - 7 * DIA)]);
  if (n >= 4) motivos.push('demasiadas contestaciones en una semana');
  if (await ctx.ajuste('freno_general', false) === true) motivos.push('freno_general');
  if (f.cliente_id === null && await suprimido(ctx.db, f.de)) motivos.push('suprimido');
  // Por SMTP no hay clave de idempotencia: si ya se intentó y no consta que fallara, no se repite.
  if (f.reservado && (!f.cliente_id || ahora - new Date(f.reservado) > 20 * HORA)) motivos.push('envío de resultado desconocido');
  if (motivos.length) {
    await alertar(ctx, { clave: `respuesta:${f.id}`, mensaje: `Respuesta ${f.id} (${clasificacion}) sin contestar: ${motivos.join(', ')}` });
    return cerrar('escalada');
  }
  await ctx.db.filas('update respuestas set clasificacion=$2, contestacion=$3, reservado=coalesce(reservado,$4) where id=$1', [f.id, clasificacion, respuesta, ahora]);
  try { await ctx.correo.enviar(await contestacion(ctx, { ...f, contestacion: f.contestacion ?? respuesta })); } catch (e) {
    if (e.noSalio || (f.cliente_id && !e.definitivo)) { await ctx.db.filas('update respuestas set reservado=null where id=$1', [f.id]); throw e; } // seguro que no salió, o Resend no lo duplica: se repite
    await alertar(ctx, { clave: `respuesta:${f.id}`, mensaje: `Respuesta ${f.id}: el envío falló o quedó en duda y no se repite (${e.message})` });
    return cerrar('escalada');
  }
  return cerrar('contestada');
}

async function contestacion(ctx, f) {
  const c = ctx.config, l = f.lead_id && await ctx.db.una('select * from leads where id=$1', [f.lead_id]);
  const de = f.cliente_id ? c.correoServicio : (c.correoVentas || c.correoServicio), numero = await numeroDemo(ctx);
  const demo = !f.cliente_id && l?.token ? [`Demo page: ${c.urlPublica}/demo/${l.token}`, numero && `Demo line: ${telefonoBonito(numero)}, code ${l.codigo_demo}`, `Start the trial: ${c.urlPublica}/start`].filter(Boolean).join('\n') : null;
  const pie = [c.marca, `${c.razonSocial}, ${c.direccionPostal}`, l && !f.cliente_id ? `Unsubscribe: ${urlBaja(ctx, l.id)}` : null].filter(Boolean).join('\n');
  const asunto = /^re:/i.test(f.asunto ?? '') ? f.asunto : `Re: ${f.asunto || 'your message'}`;
  return { de, para: f.de, asunto, texto: [f.contestacion, demo, pie].filter(Boolean).join('\n\n'), responderA: direccionDe(de), idem: `contesta-${f.id}`, canal: de === c.correoServicio ? undefined : 'ventas',
    cabeceras: { ...(f.mensaje_id && /^<[^<>\s]+>$/.test(f.mensaje_id) ? { 'In-Reply-To': f.mensaje_id, References: f.mensaje_id } : {}), ...(l && !f.cliente_id ? cabecerasBaja(ctx, l.id) : {}) } };
}
