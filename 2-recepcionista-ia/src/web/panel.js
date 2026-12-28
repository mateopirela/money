// Panel del cliente. Cada consulta lleva el cliente de la sesión: un id ajeno no existe.
import { e164, emailValido, escapar as e, hash, ErrorHttp } from '../nucleo/util.js';
import { vecinos } from './vecinos.js';
import { pagina, privada, ir, mensaje, campo, casilla, selector, correo, usd, fecha, fechaHora, telefono } from './plantilla.js';
import { camposPerfil, leerPerfil, zonaDe, ZONAS } from './perfil.js';
import { abrirSesion, accesoVigente, cabe, cerrarSesion, enlacePanel, exigirCsrf, hashIp, leerFirmado, sesion, usarAcceso } from './seguridad.js';
import { cancelar, portal, reactivar } from './stripe.js';
import { terminosOferta } from './oferta.js';
import { aPagar, cajaTerminos, guardarConsentimiento, textoSms } from './alta.js';

const PESTANAS = [['/panel', 'Today'], ['/panel/calls', 'Calls'], ['/panel/messages', 'Messages'], ['/panel/appointments', 'Visits'], ['/panel/settings', 'Settings'], ['/panel/line', 'Line'], ['/panel/billing', 'Billing']];
const ESTADO = { pendiente_pago: 'Not started', prueba: 'Free trial', activo: 'Active', pausado: 'Paused', cancelado: 'Ended' };
const RESULTADO = { urgencia: 'Emergency', cita: 'Visit requested', recado: 'Message taken', informacion: 'Question answered', comercial: 'Sales call', numero_equivocado: 'Wrong number', colgo: 'Caller hung up', otro: 'Other', sin_datos: 'No details left' };
const POR_PAGINA = 25;

function vista(ctx, s, ruta, titulo, cuerpo, { ok = '', mal = '', estado = 200 } = {}) {
  const c = s.cliente;
  return privada(pagina({ titulo: `${titulo} | ${ctx.config.marca}`, indexar: false, config: ctx.config, panel: true, cuerpo: `
<nav class="pestanas" aria-label="Account sections"><div class="ancho">${PESTANAS.map(([r, t]) => `<a href="${r}"${r === ruta ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</div></nav>
<div class="ancho hueco">${avisoCuenta(c)}${ok ? `<div class="aviso bueno" role="status"><p>${e(ok)}</p></div>` : ''}${mal ? `<div class="aviso malo" role="alert"><p>${e(mal)}</p></div>` : ''}<h1>${e(titulo)}</h1>${cuerpo}</div>` }), estado);
}
function avisoCuenta(c) {
  const z = c.zona_horaria;
  if (c.estado === 'pausado') return '<div class="aviso malo"><p><strong>Your receptionist is paused.</strong> We could not charge your card. <a href="/panel/billing">Update your card</a> to turn it back on, and keep call forwarding off until then.</p></div>';
  if (c.estado === 'cancelado') return '<div class="aviso"><p><strong>Your subscription has ended.</strong> Your records are still here. Make sure call forwarding is off. <a href="/panel/billing">Restart the service</a></p></div>';
  if (c.estado === 'pendiente_pago') return '<div class="aviso"><p><strong>Your signup is not finished.</strong> <a href="/panel/billing">Add a card</a> to get your number.</p></div>';
  if (c.impago_desde) return '<div class="aviso malo"><p><strong>Your card was declined.</strong> <a href="/panel/billing">Update it</a> to keep your receptionist answering.</p></div>';
  if (c.cancela_el) return `<div class="aviso"><p>Your subscription ends on ${e(fechaHora(c.cancela_el, z))}. <a href="/panel/billing">Undo cancellation</a></p></div>`;
  return '';
}
const boton = (s, accion, texto, clase = '', ocultos = {}) => `<form method="post" action="${accion}"><input type="hidden" name="csrf" value="${s.csrf}">${Object.entries(ocultos).map(([k, v]) => `<input type="hidden" name="${k}" value="${e(v)}">`).join('')}<button class="${clase}">${texto}</button></form>`;
const lista = (filas, vacio) => (filas.length ? `<ul class="lista">${filas.join('')}</ul>` : `<p class="vacio">${vacio}</p>`);
const tel = (t) => (e164(t) ? `<a href="tel:${e(e164(t))}">${e(telefono(e164(t)))}</a>` : e(t || 'No number'));

// Protege la ruta: sin sesión, a la entrada; en POST, además, el token del formulario.
const con = (fn) => async (ctx, req) => {
  const s = await sesion(ctx, req);
  if (!s) return req.metodo === 'POST' ? ir('/panel') : entrada(ctx);
  if (req.metodo === 'POST') {
    const f = req.formulario();
    try { exigirCsrf(s, f); } catch (x) { return mensaje(ctx, { estado: 403, titulo: 'This form expired', texto: x.message, enlace: ['/panel', 'Back to your account'], panel: true }); }
    return fn(ctx, s, req, f);
  }
  return fn(ctx, s, req);
};

const entrada = (ctx, { estado = 200, error = '' } = {}) => privada(pagina({ titulo: `Sign in | ${ctx.config.marca}`, indexar: false, config: ctx.config, cuerpo: `<div class="ancho angosto hueco"><h1>Sign in</h1>
<p class="entrada">Enter your email and we will send you a link. No password.</p>${error ? `<div class="aviso malo" role="alert"><p>${e(error)}</p></div>` : ''}
<form class="formulario" method="post" action="/panel/login">${campo({ n: 'email', et: 'Email', tipo: 'email', req: true, extra: 'autocomplete="email"' })}<button>Email me a link</button></form>
<p class="nota">Want to cancel? Sign in and open Billing, or use the cancel link in any of our emails.</p></div>` }), estado);

async function pedirEnlace(ctx, req) {
  const email = String(req.formulario().email ?? '').trim().toLowerCase();
  if (!emailValido(email)) return entrada(ctx, { estado: 422, error: 'Enter a valid email address.' });
  // Misma respuesta exista o no la cuenta.
  const listo = mensaje(ctx, { titulo: 'Check your email', texto: `If ${email} has an account, a sign-in link is on its way. It works once and expires in 15 minutes.` });
  if (!await cabe(ctx, `login:ip:${hashIp(ctx, req.ip)}`, 20, 60) || !await cabe(ctx, `login:correo:${hash(email).slice(0, 24)}`, 5, 60)) return listo;
  const cuentas = await ctx.db.filas(`select id, nombre_negocio, email from clientes where email=$1 and borrado is null and (estado <> 'pendiente_pago' or not exists
    (select 1 from clientes o where o.email=$1 and o.estado <> 'pendiente_pago' and o.borrado is null)) order by creado desc limit 3`, [email]);
  for (const c of cuentas) await mandarEnlace(ctx, c, await enlacePanel(ctx, c.id), 'Your sign-in link', [`Use this link to open the ${ctx.config.marca} account for ${c.nombre_negocio}. It works once and expires in 15 minutes.`, 'If you did not ask for it, ignore this email.'], 'Sign in');
  return listo;
}
async function mandarEnlace(ctx, c, url, asunto, parrafos, texto) {
  const clave = `acceso:${hash(url).slice(0, 24)}`;
  await ctx.avisar({ clave, canal: 'email', para: c.email, clienteId: c.id, asunto, ...correo(ctx, parrafos, [url, texto]) });
  // El enlace es una llave: una vez enviado no se queda escrito en la bandeja.
  await ctx.db.filas(`update avisos set texto='(sign-in link)', html=null where clave=$1 and estado in ('enviado','simulado','fallido')`, [clave]);
}
// El enlace solo abre un botón. Así los antivirus que visitan los enlaces del correo no lo gastan.
async function verEnlace(ctx, req) {
  if (!await accesoVigente(ctx, req.params.token)) return caducado(ctx);
  return privada(pagina({ titulo: `Sign in | ${ctx.config.marca}`, indexar: false, config: ctx.config, cuerpo: `<div class="ancho angosto hueco"><h1>One more click</h1><p class="entrada">Confirm it is you opening this link.</p><form method="post"><button>Continue to my account</button></form></div>` }));
}
const caducado = (ctx) => mensaje(ctx, { estado: 410, titulo: 'This link has expired', texto: 'Sign-in links work once and last 15 minutes. Ask for a new one.', enlace: ['/panel', 'Get a new link'] });
async function entrar(ctx, req) {
  const a = await usarAcceso(ctx, req.params.token);
  if (!a) return caducado(ctx);
  if (a.email_nuevo) await ctx.db.filas('update clientes set email=$2 where id=$1 and borrado is null', [a.cliente_id, a.email_nuevo]);
  return ir('/panel', await abrirSesion(ctx, a.cliente_id));
}

// Misma cuenta que hace recepcion para reponer crédito: mes natural UTC, un minuto como mínimo por llamada.
async function uso(ctx, c) {
  const prueba = c.estado === 'prueba', h = ctx.ahora(), mes = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), 1));
  const fin = c.prueba_hasta && c.prueba_hasta < h ? c.prueba_hasta : null, desde = prueba ? c.creado : fin > mes ? fin : mes;
  const r = await ctx.db.una('select coalesce(sum(greatest(duracion_s,60)),0)::int as s from llamadas where cliente_id=$1 and duracion_s > 0 and creado >= $2', [c.id, desde]);
  return { usados: Math.floor(r.s / 60), incluidos: prueba ? ctx.config.minutosPrueba : ctx.config.minutosMes, desde, prueba };
}
const medidor = (u, z) => `<p>${u.usados} of ${u.incluidos} included minutes used since ${e(fecha(u.desde, z, { month: 'long', day: 'numeric' }))}.</p><div class="medidor${u.usados >= u.incluidos ? ' lleno' : ''}" role="img" aria-label="${u.usados} of ${u.incluidos} minutes used"><span style="width:${Math.min(100, Math.round(u.usados / u.incluidos * 100))}%"></span></div>`;

const filaLlamada = (l, z) => `<li${l.resultado === 'urgencia' ? ' class="urgente"' : ''}><div class="arriba"><a href="/panel/calls/${encodeURIComponent(l.id)}"><strong>${e(telefono(l.de) || 'Unknown caller')}</strong></a><span>${e(fechaHora(l.inicio ?? l.creado, z))}</span></div><p>${e(l.resumen || RESULTADO[l.resultado] || 'Call in progress or summary not ready')}</p></li>`;
const filaRecado = (r, s) => `<li class="${r.urgente && !r.atendido ? 'urgente' : ''}"><div class="arriba"><strong>${r.urgente ? '<span class="sello">Urgent</span> ' : ''}${e(r.nombre || 'Name not given')}</strong><span>${e(fechaHora(r.creado, s.cliente.zona_horaria))}</span></div><p>${e(r.motivo)}</p><p>${tel(r.telefono)}${r.direccion ? `, ${e(r.direccion)}` : ''}</p><div class="acciones">${
  boton(s, `/panel/messages/${encodeURIComponent(r.id)}`, r.atendido ? 'Mark as open' : 'Mark as handled', 'chico plano', { atendido: r.atendido ? '' : '1' })}${r.llamada_id ? `<a class="boton chico plano" href="/panel/calls/${encodeURIComponent(r.llamada_id)}">Read the call</a>` : ''}</div></li>`;
const CITA = { solicitada: 'Waiting for you to confirm', confirmada: 'Confirmed', cancelada: 'Cancelled' };
function filaCita(c, s, ahora) {
  const z = s.cliente.zona_horaria, futura = new Date(c.fin) > ahora, a = `/panel/appointments/${encodeURIComponent(c.id)}`;
  return `<li><div class="arriba"><strong>${e(fechaHora(c.inicio, z))} to ${e(fecha(c.fin, z, { hour: 'numeric', minute: '2-digit' }))}</strong><span>${CITA[c.estado]}</span></div><p>${e(c.nombre)}, ${tel(c.telefono)}</p><p>${e([c.servicio, c.direccion].filter(Boolean).join(', '))}</p>${c.notas ? `<p class="nota">${e(c.notas)}</p>` : ''}${
    futura && c.estado !== 'cancelada' ? `<div class="acciones">${c.estado === 'solicitada' ? boton(s, a, 'Confirm visit', 'chico', { hacer: 'confirmar' }) : ''}${boton(s, a, 'Cancel visit', 'chico plano', { hacer: 'cancelar' })}</div><p class="nota">${c.con_sms ? 'The caller agreed to texts, so we will text them.' : 'The caller did not agree to texts. Please call them yourself.'}</p>` : ''}</li>`;
}
// La cita tiene permiso de SMS si durante la llamada se envió la confirmación al mismo número (recepcion solo la crea con un sí).
const CITAS = `select c.*, exists(select 1 from avisos a where a.clave='cita:'||c.id||':cliente' and a.canal='sms' and a.para=c.telefono)
  and not exists(select 1 from supresion s where s.valor=c.telefono) as con_sms from citas c where c.cliente_id=$1`;

async function hoy(ctx, s) {
  const c = s.cliente, p = [c.id];
  const [u, linea, urgentes, citas, llamadas] = [await uso(ctx, c), await lineaDe(ctx, c),
    await ctx.db.filas('select * from recados where cliente_id=$1 and urgente and not atendido order by creado desc limit 10', p),
    await ctx.db.filas(`${CITAS} and c.estado='solicitada' and c.fin > $2 order by c.inicio limit 10`, [c.id, ctx.ahora()]),
    await ctx.db.filas('select * from llamadas where cliente_id=$1 order by creado desc limit 5', p)];
  const viva = ['prueba', 'activo'].includes(c.estado);
  return vista(ctx, s, '/panel', c.nombre_negocio, `<div class="dos-col"><div>
${urgentes.length ? `<h2>Urgent and still open</h2>${lista(urgentes.map((r) => filaRecado(r, s)))}<br>` : ''}
<h2>Visits to confirm</h2>${lista(citas.map((x) => filaCita(x, s, ctx.ahora())), 'No visits are waiting for you.')}<br>
<h2>Latest calls</h2>${lista(llamadas.map((l) => filaLlamada(l, c.zona_horaria)), 'No calls yet. They show up here as soon as the first one is forwarded.')}</div>
<div><h2>Your line</h2>${linea?.numero ? `<p class="numero">${e(telefono(linea.numero))}</p><p>${linea.desvio_verificado ? 'Working. Calls are reaching your receptionist.' : 'Forwarding is not confirmed yet. <a href="/panel/line">See the steps</a>'}</p>` : `<p>${viva ? 'We are setting up your number. You will get an email when it is ready.' : 'There is no active number.'}</p>`}
<h2>Minutes</h2>${medidor(u, c.zona_horaria)}</div></div>`);
}

const lineaDe = (ctx, c) => ctx.db.una(`select numero, estado, desvio_verificado from lineas where cliente_id=$1`, [c.id]);
const pag = (q) => Math.max(0, Math.min(1000, Number.parseInt(q.page, 10) || 0));
const pasar = (ruta, n, hay) => `<p>${n > 0 ? `<a href="${ruta}?page=${n - 1}">Newer</a> ` : ''}${hay ? `<a href="${ruta}?page=${n + 1}">Older</a>` : ''}</p>`;

async function llamadas(ctx, s, req) {
  const n = pag(req.query), f = await ctx.db.filas('select * from llamadas where cliente_id=$1 order by creado desc limit $2 offset $3', [s.cliente.id, POR_PAGINA + 1, n * POR_PAGINA]);
  return vista(ctx, s, '/panel/calls', 'Calls', lista(f.slice(0, POR_PAGINA).map((l) => filaLlamada(l, s.cliente.zona_horaria)), 'No calls yet.') + pasar('/panel/calls', n, f.length > POR_PAGINA));
}
async function llamada(ctx, s, req) {
  const l = await ctx.db.una('select * from llamadas where id=$1 and cliente_id=$2', [req.params.id, s.cliente.id]);
  if (!l) return noEsta(ctx, s);
  const t = Array.isArray(l.transcripcion) ? l.transcripcion : [];
  return vista(ctx, s, '/panel/calls', telefono(l.de) || 'Unknown caller', `<p class="entrada">${e(fechaHora(l.inicio ?? l.creado, s.cliente.zona_horaria))}${l.duracion_s ? `, ${Math.max(1, Math.round(l.duracion_s / 60))} min` : ''}. ${e(RESULTADO[l.resultado] ?? '')}</p>
<h2>Summary</h2><p>${e(l.resumen || 'The summary is not ready yet.')}</p><h2>Transcript</h2>${t.length ? `<div class="charla solo"><ol>${t.map((x) => `<li${x.quien === 'assistant' ? ' class="ia"' : ''}><b>${x.quien === 'assistant' ? 'Desk' : 'Caller'}</b><span>${e(x.texto)}</span></li>`).join('')}</ol></div><p class="nota">Transcripts are automatic and can contain mistakes.</p>` : '<p class="vacio">There is no transcript for this call.</p>'}`);
}
const noEsta = (ctx, s) => vista(ctx, s, '', 'Not found', '<p>That record does not exist in your account.</p>', { estado: 404 });

async function recados(ctx, s, req) {
  const n = pag(req.query), f = await ctx.db.filas('select * from recados where cliente_id=$1 order by atendido, urgente desc, creado desc limit $2 offset $3', [s.cliente.id, POR_PAGINA + 1, n * POR_PAGINA]);
  return vista(ctx, s, '/panel/messages', 'Messages', lista(f.slice(0, POR_PAGINA).map((r) => filaRecado(r, s)), 'No messages.') + pasar('/panel/messages', n, f.length > POR_PAGINA));
}
async function marcarRecado(ctx, s, req, f) {
  const r = await ctx.db.una('update recados set atendido=$3 where id=$1 and cliente_id=$2 returning id', [req.params.id, s.cliente.id, f.atendido === '1']);
  return r ? ir('/panel/messages') : noEsta(ctx, s);
}

const HECHO = { confirmada: 'Visit confirmed.', cancelada: 'Visit cancelled.' };
async function citas(ctx, s, req) {
  const ahora = ctx.ahora();
  const f = await ctx.db.filas(`${CITAS} and c.fin > $2 order by c.inicio limit 100`, [s.cliente.id, ahora]);
  const viejas = await ctx.db.filas(`${CITAS} and c.fin <= $2 order by c.inicio desc limit 25`, [s.cliente.id, ahora]);
  const sms = { si: ' We texted the caller.', no: ' The caller did not agree to texts, so please call them.' }[req.query.sms] ?? '';
  return vista(ctx, s, '/panel/appointments', 'Visits', `<p>Times are in ${e(ZONAS.find(([z]) => z === s.cliente.zona_horaria)?.[1] ?? s.cliente.zona_horaria)} time.</p>${lista(f.map((c) => filaCita(c, s, ahora)), 'No upcoming visits.')}${viejas.length ? `<br><h2>Past</h2>${lista(viejas.map((c) => filaCita(c, s, ahora)))}` : ''}`,
    { ok: HECHO[req.query.done] ? HECHO[req.query.done] + sms : '' });
}
async function cambiarCita(ctx, s, req, f) {
  const nuevo = { confirmar: 'confirmada', cancelar: 'cancelada' }[f.hacer];
  const c = await ctx.db.una(`${CITAS} and c.id=$2`, [s.cliente.id, req.params.id]);
  if (!c || !nuevo) return noEsta(ctx, s);
  const cambio = await ctx.db.una(`update citas set estado=$3 where id=$1 and cliente_id=$2 and fin > $4 and estado = any($5) returning id`,
    [c.id, s.cliente.id, nuevo, ctx.ahora(), nuevo === 'confirmada' ? ['solicitada'] : ['solicitada', 'confirmada']]);
  if (!cambio) return ir('/panel/appointments');
  if (c.con_sms) {
    const z = s.cliente.zona_horaria, cuando = `${fecha(c.inicio, z, { weekday: 'long', month: 'long', day: 'numeric' })}, ${fecha(c.inicio, z, { hour: 'numeric', minute: '2-digit' })} to ${fecha(c.fin, z, { hour: 'numeric', minute: '2-digit' })}`;
    const texto = `${s.cliente.nombre_negocio.slice(0, 60)}: your visit on ${cuando} is ${nuevo === 'confirmada' ? 'confirmed' : 'cancelled'}.${s.cliente.telefono_negocio ? ` Questions? Call ${telefono(s.cliente.telefono_negocio)}.` : ''} Reply STOP to opt out.`;
    await ctx.avisar({ clave: `cita:${c.id}:panel:${nuevo}`, canal: 'sms', para: c.telefono, clienteId: s.cliente.id, texto: texto.normalize('NFKD').replace(/[^\x20-\x7e]/g, ' ') }).catch((x) => console.error('aviso de cita:', x.message));
  }
  return ir(`/panel/appointments?done=${nuevo}&sms=${c.con_sms ? 'si' : 'no'}`);
}

function formularioAjustes(ctx, s, { perfil, v = {}, err = {}, ok = '', mal = '', estado = 200 }) {
  const c = s.cliente, n = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => [a + i, String(a + i)]);
  return vista(ctx, s, '/panel/settings', 'Settings', `<p class="entrada">What your receptionist knows and how it books. Changes apply to the next call.</p>
<form class="formulario" method="post" action="/panel/settings" novalidate><input type="hidden" name="csrf" value="${s.csrf}">
<h2>Your company</h2>${campo({ n: 'negocio', et: 'Company name', v: v.negocio ?? c.nombre_negocio, req: true, error: err.negocio, extra: 'maxlength="120"' })}${camposPerfil(perfil, err)}
${campo({ n: 'politicas', et: 'Facts callers ask about', area: 3, v: (perfil.politicas ?? []).join('\n'), ayuda: 'One per line, like "Licensed and insured". Only add what is true and current.' })}
<h2>Visits</h2>${selector({ n: 'zona', et: 'Time zone', v: v.zona ?? c.zona_horaria, opciones: ZONAS })}
${selector({ n: 'modo_agenda', et: 'When a caller picks a time', v: perfil.modo_agenda ?? 'solicitud', opciones: [['solicitud', 'It is a request. We confirm it'], ['confirmada', 'It is confirmed on the call']], ayuda: 'We cannot see your calendar. Choose the second option only if these hours are always free.' })}
${selector({ n: 'duracion_ventana_min', et: 'Length of a visit window', v: perfil.duracion_ventana_min ?? 120, opciones: [[60, '1 hour'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours']] })}
${selector({ n: 'citas_por_ventana', et: 'Visits per window', v: perfil.citas_por_ventana ?? 1, opciones: n(1, 20) })}${selector({ n: 'dias_antelacion', et: 'Days ahead it can offer', v: perfil.dias_antelacion ?? 14, opciones: n(1, 60) })}
<h2>Urgent calls</h2>${campo({ n: 'telefono_dueno', et: 'Mobile for urgent alerts', tipo: 'tel', v: v.telefono_dueno ?? telefono(c.telefono_dueno), error: err.telefono_dueno, ayuda: 'Without it, alerts go to your email only.' })}
${casilla({ n: 'sms_ok', et: textoSms(ctx), si: v.sms_ok ?? Boolean(c.telefono_dueno) })}${casilla({ n: 'transferir', et: 'Offer to connect emergency callers to that mobile. It must be different from your business phone.', si: v.transferir ?? perfil.transferir_urgencias === true })}
<p><button>Save changes</button></p></form>`, { ok, mal: mal || Object.values(err).join(' '), estado });
}
async function guardarAjustes(ctx, s, req, f) {
  const c = s.cliente, { perfil, errores: err } = leerPerfil(f, c.perfil);
  const nombre = String(f.negocio ?? '').trim().slice(0, 120), dueno = e164(f.telefono_dueno);
  const entre = (v, a, b, d) => { const n = Number.parseInt(v, 10); return n >= a && n <= b ? n : d; };
  if (!nombre) err.negocio = 'Enter your company name.';
  if (f.telefono_dueno && !dueno) err.telefono_dueno = 'Enter a 10-digit US mobile number, or leave it empty.';
  else if (f.telefono_dueno && !f.sms_ok) err.telefono_dueno = 'Tick the box below to get texts at this number, or leave the number empty.';
  else if (f.transferir && (!dueno || dueno === c.telefono_negocio)) err.telefono_dueno = 'To connect emergency callers, add a mobile that is different from your business phone.';
  Object.assign(perfil, { nombre, politicas: String(f.politicas ?? '').split(/\r?\n/).map((x) => x.trim().slice(0, 150)).filter(Boolean).slice(0, 20), modo_agenda: f.modo_agenda === 'confirmada' ? 'confirmada' : 'solicitud',
    duracion_ventana_min: entre(f.duracion_ventana_min, 60, 240, 120), citas_por_ventana: entre(f.citas_por_ventana, 1, 20, 1), dias_antelacion: entre(f.dias_antelacion, 1, 60, 14), transferir_urgencias: Boolean(f.transferir) });
  if (Object.keys(err).length) return formularioAjustes(ctx, s, { perfil, v: f, err, estado: 422 });
  // Si cambió de estado y dejó la zona como estaba, se sigue al estado.
  const mudado = c.perfil?.zona?.estado && c.perfil.zona.estado !== f.estado_us && f.zona === c.zona_horaria;
  const zona = !mudado && ZONAS.some(([z]) => z === f.zona) ? f.zona : zonaDe(f.estado_us, perfil.zona.zips);
  if (dueno && dueno !== c.telefono_dueno) await guardarConsentimiento(ctx, c.id, 'sms_dueno', `${textoSms(ctx)} (${dueno})`, req);
  await ctx.db.filas('update clientes set nombre_negocio=$2, telefono_dueno=$3, zona_horaria=$4, perfil=$5 where id=$1', [c.id, nombre, dueno, zona, JSON.stringify(perfil)]);
  try { await vecinos.sincronizarPerfil(ctx, c.id); return ir('/panel/settings?saved=1'); } catch (x) {
    console.error('sincronizarPerfil:', x.message);
    return ir('/panel/settings?saved=later');
  }
}

async function verLinea(ctx, s) {
  const c = s.cliente, l = await lineaDe(ctx, c);
  if (!l?.numero) return vista(ctx, s, '/panel/line', 'Your line', `<p>${['prueba', 'activo'].includes(c.estado) ? 'We are setting up your number. It usually takes a few minutes and you will get an email when it is ready.' : 'You do not have an active number. Make sure call forwarding is off on your business phone.'}</p>`);
  return vista(ctx, s, '/panel/line', 'Your line', `<p>Your receptionist answers at</p><p class="numero">${e(telefono(l.numero))}</p>
<div class="aviso ${l.desvio_verificado ? 'bueno' : ''}"><p>${l.desvio_verificado ? `<strong>Working.</strong> The first call arrived on ${e(fechaHora(l.desvio_verificado, c.zona_horaria))}.` : '<strong>Waiting for the first call.</strong> Turn on forwarding, then test it.'}</p></div>
<h2>Forward the calls you miss</h2><p>Keep giving customers your usual number, ${e(telefono(c.telefono_negocio))}. Set your phone to forward only calls you do not answer.</p>
${vecinos.operadoras(l.numero).map((o) => `<details><summary>${e(o.nombre)}</summary><p>${e(o.pasos)}</p></details>`).join('')}
<h2 class="tramo-corto">Test it</h2><p>From a different phone, call ${e(telefono(c.telefono_negocio))} and let it ring. Your receptionist should pick up. If your voicemail answers first, set forwarding to start sooner. Codes and fees can differ by plan, so ask your phone company if one does not work.</p>`);
}

async function cobro(ctx, s, req) {
  const c = s.cliente, u = await uso(ctx, c), z = c.zona_horaria, viva = ['prueba', 'activo', 'pausado'].includes(c.estado);
  const mes = usd((c.precio_centimos ?? ctx.config.precioMensualUsd * 100) / 100), inst = c.instalacion_pagada ? 0 : (c.instalacion_centimos ?? 0) / 100;
  const datos = [['Status', ESTADO[c.estado]],
    ...(c.estado === 'prueba' ? [['Trial ends', fechaHora(c.prueba_hasta, z)], ['First charge', `${usd(c.precio_centimos / 100 + inst)}${inst ? ` (${usd(inst)} setup plus ${mes})` : ''}`]] : []),
    ...(c.estado === 'activo' && !c.cancela_el ? [['Next charge', `${mes} on ${fecha(c.periodo_hasta, z)}`]] : []), ...(c.cancela_el ? [['Service ends', fechaHora(c.cancela_el, z)]] : []), ...(viva ? [['Then', `${mes} every month until you cancel`]].filter(() => c.estado === 'prueba') : [])];
  const ok = { cancelled: c.estado === 'cancelado' ? 'Your subscription is cancelled. You will not be charged again.' : 'Your cancellation is recorded. You will not be charged again.', pending: 'Your cancellation is recorded. We are finishing it with our payment company and will email you when it is done.', resumed: 'Your subscription continues.' }[req.query.done] ?? '';
  let cuerpo = `<div class="dos-col"><div><dl class="datos">${datos.map(([a, b]) => `<dt>${a}</dt><dd>${e(b)}</dd>`).join('')}</dl>`;
  if (viva && c.stripe_cliente) cuerpo += boton(s, '/panel/billing/portal', 'Update card or see invoices');
  if (c.cancela_el) cuerpo += `<br>${boton(s, '/panel/billing/resume', 'Keep my subscription', 'plano')}`;
  else if (viva) cuerpo += `<h2 class="tramo-corto">Cancel</h2><p>${c.estado === 'activo' && !c.impago_desde ? `Your receptionist keeps answering until ${e(fecha(c.periodo_hasta, z))}, the end of the month you paid for.` : 'It ends right away and you are not charged.'}</p><p><a class="boton plano" href="/panel/billing/cancel">Cancel subscription</a></p>`;
  if (['cancelado', 'pendiente_pago'].includes(c.estado)) cuerpo += `<h2>${c.estado === 'cancelado' ? 'Restart the service' : 'Finish signing up'}</h2><form method="post" action="/panel/billing/start"><input type="hidden" name="csrf" value="${s.csrf}">${cajaTerminos(terminosOferta(ctx, c))}${casilla({ n: 'acepta_pago', et: 'I agree to the subscription terms above, including the automatic monthly charge until I cancel.', req: true })}<button>Continue to payment page</button></form>`;
  return vista(ctx, s, '/panel/billing', 'Billing', `${cuerpo}</div><div><h2>Minutes</h2>${medidor(u, z)}<p class="nota">${u.prueba ? 'If you use them all, the receptionist stops answering until your paid plan starts.' : `Extra minutes are never charged. At ${Math.floor(u.incluidos * 1.5)} minutes the receptionist pauses until the 1st.`}</p></div></div>`, { ok, mal: req.query.error ? 'We could not reach our payment company. Please try again in a few minutes.' : '' });
}
const errorCobro = (x) => { console.error('cobro:', x.message); return ir('/panel/billing?error=1'); };

const paginaBaja = (ctx, c, csrf, accion) => {
  const ya = c.estado !== 'activo' || c.impago_desde;
  return `<p class="entrada">${ya ? 'Your receptionist will stop answering right away and your card will not be charged.' : `Your receptionist keeps answering until ${e(fechaHora(c.periodo_hasta, c.zona_horaria))}. Your card will not be charged again.`}</p>
<form method="post" action="${accion}">${csrf ? `<input type="hidden" name="csrf" value="${csrf}">` : ''}<button class="peligro">Yes, cancel my subscription</button></form><p class="nota"><br>Remember to turn off call forwarding on your business phone${ya ? '' : ' when the service ends'}. We will email you a confirmation.</p>`;
};
// Enlace firmado de los correos: cancela sin iniciar sesión. Solo sirve para eso.
const deEnlace = async (ctx, req) => { const id = leerFirmado(ctx, 'cancelar', req.params.token); return id && ctx.db.una('select * from clientes where id=$1 and borrado is null', [id]); };
const sinEnlace = (ctx) => mensaje(ctx, { estado: 404, titulo: 'This link does not work', texto: 'Sign in and open Billing to cancel.', enlace: ['/panel', 'Sign in'] });
const yaEsta = (ctx, c) => mensaje(ctx, { titulo: 'Your subscription is cancelled', texto: c.cancela_el ? `It ends on ${fechaHora(c.cancela_el, c.zona_horaria)}. You will not be charged again.` : 'You will not be charged again. Turn off call forwarding on your business phone.', enlace: ['/panel', 'Sign in'] });

const TABLAS = { calls: 'llamadas', messages: 'recados', visits: 'citas' };
async function exportar(ctx, s) {
  const c = s.cliente, datos = { exported: ctx.ahora().toISOString(), company: { name: c.nombre_negocio, contact: c.contacto_nombre, email: c.email, business_phone: c.telefono_negocio, alert_mobile: c.telefono_dueno, time_zone: c.zona_horaria, status: c.estado, settings: c.perfil } };
  datos.calls = (await ctx.db.filas('select id, de as caller, inicio as started, fin as ended, duracion_s as seconds, resultado as result, resumen as summary, transcripcion as transcript from llamadas where cliente_id=$1 order by creado', [c.id]));
  datos.messages = await ctx.db.filas('select creado as created, urgente as urgent, nombre as name, telefono as phone, direccion as address, motivo as message, atendido as handled from recados where cliente_id=$1 order by creado', [c.id]);
  datos.visits = await ctx.db.filas('select inicio as starts, fin as ends, estado as status, nombre as name, telefono as phone, direccion as address, servicio as service, notas as notes from citas where cliente_id=$1 order by inicio', [c.id]);
  datos.consents = await ctx.db.filas('select tipo as type, texto as text, creado as accepted from consentimientos where cliente_id=$1 order by creado', [c.id]);
  return { texto: JSON.stringify(datos, null, 2), cabeceras: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="account-data.json"', 'cache-control': 'no-store' } };
}
async function borrar(ctx, s, req, f) {
  const c = s.cliente;
  if (String(f.confirma ?? '').trim().toUpperCase() !== 'DELETE') return cuenta(ctx, s, req, { mal: 'Type DELETE to confirm.', estado: 422 });
  await ctx.db.filas('update clientes set borrado=$2 where id=$1', [c.id, ctx.ahora()]); // cierra todas las sesiones y ordena la baja aunque Stripe falle
  await cancelar(ctx, c.id, { inmediata: true });
  await vecinos.liberarCliente(ctx, c.id).catch((x) => console.error('liberarCliente:', x.message));
  await ctx.avisar({ clave: `borrado:${c.id}`, canal: 'email', para: c.email, asunto: 'Your data has been deleted', ...correo(ctx, [`We cancelled the subscription for ${c.nombre_negocio} and deleted its calls, transcripts, messages, visits and settings.`,
    'We keep payment records and your acceptance of the terms, because the law requires it.', 'Turn off call forwarding on your business phone now if you have not done it.']) });
  await ctx.db.tx(async (t) => {
    // Copias de las llamadas en eventos y tareas.
    await t.filas(`delete from tareas_agente where entrada::text like '%'||$1||'%' or exists (select 1 from llamadas l where l.cliente_id=$1 and entrada::text like '%'||l.id||'%')`, [c.id]);
    await t.filas(`update eventos_externos set payload='{}' where payload->>'linea_id' in (select id from lineas where cliente_id=$1) or (origen='stripe' and payload::text like '%'||$1||'%')`, [c.id]);
    for (const tabla of Object.values(TABLAS)) await t.filas(`delete from ${tabla} where cliente_id=$1`, [c.id]);
    await t.filas('delete from respuestas where cliente_id=$1', [c.id]);
    await t.filas('delete from avisos where cliente_id=$1', [c.id]);
    await t.filas('delete from accesos where cliente_id=$1', [c.id]); await t.filas('delete from sesiones where cliente_id=$1', [c.id]);
    await t.filas(`update clientes set nombre_negocio='Deleted account', contacto_nombre=null, email='deleted@example.invalid', telefono_negocio=null, telefono_dueno=null, perfil='{}', lead_id=null, stripe_sesion_url=null where id=$1`, [c.id]);
  });
  return { ...mensaje(ctx, { titulo: 'Your data is deleted', texto: 'The subscription is cancelled and your records are gone. Turn off call forwarding on your business phone now.' }) };
}
function cuenta(ctx, s, req, o = {}) {
  const c = s.cliente;
  return vista(ctx, s, '', 'Account', `<dl class="datos"><dt>Company</dt><dd>${e(c.nombre_negocio)}</dd><dt>Contact</dt><dd>${e(c.contacto_nombre ?? '')}</dd><dt>Sign-in email</dt><dd>${e(c.email)}</dd><dt>Business phone</dt><dd>${e(telefono(c.telefono_negocio))}</dd></dl>
<form class="formulario" method="post" action="/panel/account/email"><input type="hidden" name="csrf" value="${s.csrf}"><h2>Change your email</h2>${campo({ n: 'email', et: 'New email', tipo: 'email', req: true, ayuda: 'We send a link to the new address. The change happens when you open it.' })}<button>Send link</button></form>
<h2 class="tramo-corto">Your data</h2><p>Download your calls, transcripts, messages, visits and settings in one file.</p><p><a class="boton plano" href="/panel/account/export">Download my data</a></p>
<form class="formulario" method="post" action="/panel/account/delete"><input type="hidden" name="csrf" value="${s.csrf}"><h2>Delete everything</h2><p>This cancels your subscription right away, gives up your number and deletes your records. It cannot be undone and the current month is not refunded.</p>${campo({ n: 'confirma', et: 'Type DELETE to confirm', req: true, extra: 'autocomplete="off"' })}<button class="peligro">Delete my account and data</button></form>
<h2 class="tramo-corto">Sign out</h2>${boton(s, '/panel/logout', 'Sign out', 'plano')}`, { ok: req.query.sent ? 'Check the new address for the link.' : '', ...o });
}

export const rutas = [
  ['GET', '/panel', con(hoy)],
  ['POST', '/panel/login', pedirEnlace],
  ['GET', '/panel/login/:token', verEnlace],
  ['POST', '/panel/login/:token', entrar],
  ['POST', '/panel/logout', con(async (ctx, s) => ir('/', await cerrarSesion(ctx, s)))],
  ['GET', '/panel/calls', con(llamadas)],
  ['GET', '/panel/calls/:id', con(llamada)],
  ['GET', '/panel/messages', con(recados)],
  ['POST', '/panel/messages/:id', con(marcarRecado)],
  ['GET', '/panel/appointments', con(citas)],
  ['POST', '/panel/appointments/:id', con(cambiarCita)],
  ['GET', '/panel/settings', con((ctx, s, req) => formularioAjustes(ctx, s, { perfil: s.cliente.perfil, ok: { 1: 'Saved. Your receptionist uses this from the next call.', later: 'Saved. Your receptionist will pick up the changes within the hour.' }[req.query.saved] ?? '' }))],
  ['POST', '/panel/settings', con(guardarAjustes)],
  ['GET', '/panel/line', con(verLinea)],
  ['GET', '/panel/billing', con(cobro)],
  ['POST', '/panel/billing/portal', con(async (ctx, s) => { try { return ir(await portal(ctx, s.cliente)); } catch (x) { return errorCobro(x); } })],
  ['POST', '/panel/billing/resume', con(async (ctx, s) => { try { await reactivar(ctx, s.cliente); return ir('/panel/billing?done=resumed'); } catch (x) { return errorCobro(x); } })],
  ['POST', '/panel/billing/start', con(async (ctx, s, req, f) => {
    if (!f.acepta_pago || !['cancelado', 'pendiente_pago'].includes(s.cliente.estado)) return ir('/panel/billing');
    await guardarConsentimiento(ctx, s.cliente.id, 'suscripcion', terminosOferta(ctx, s.cliente).resumen, req);
    return aPagar(ctx, s.cliente.id);
  })],
  ['GET', '/panel/billing/cancel', con((ctx, s) => (['prueba', 'activo', 'pausado'].includes(s.cliente.estado) && !s.cliente.cancela_el ? vista(ctx, s, '/panel/billing', 'Cancel your subscription?', `${paginaBaja(ctx, s.cliente, s.csrf, '/panel/billing/cancel')}<p><a href="/panel/billing">Go back without cancelling</a></p>`) : ir('/panel/billing')))],
  ['POST', '/panel/billing/cancel', con(async (ctx, s) => ir(`/panel/billing?done=${(await cancelar(ctx, s.cliente.id)).pendiente ? 'pending' : 'cancelled'}`))],
  ['GET', '/cancel/:token', async (ctx, req) => {
    const c = await deEnlace(ctx, req);
    if (!c) return sinEnlace(ctx);
    if (c.estado === 'cancelado' || c.cancela_el || c.cancelacion_pedida) return yaEsta(ctx, c);
    return privada(pagina({ titulo: `Cancel | ${ctx.config.marca}`, indexar: false, config: ctx.config, cuerpo: `<div class="ancho angosto hueco"><h1>Cancel your subscription for ${e(c.nombre_negocio)}?</h1>${paginaBaja(ctx, c, '', `/cancel/${encodeURIComponent(req.params.token)}`)}</div>` }));
  }],
  ['POST', '/cancel/:token', async (ctx, req) => {
    const c = await deEnlace(ctx, req);
    if (!c) return sinEnlace(ctx);
    if (c.estado !== 'cancelado' && !c.cancela_el) await cancelar(ctx, c.id);
    return yaEsta(ctx, await ctx.db.una('select * from clientes where id=$1', [c.id]));
  }],
  ['GET', '/panel/account', con(cuenta)],
  ['POST', '/panel/account/email', con(async (ctx, s, req, f) => {
    const email = String(f.email ?? '').trim().toLowerCase();
    if (!emailValido(email)) return cuenta(ctx, s, req, { mal: 'Enter a valid email address.', estado: 422 });
    if (!await cabe(ctx, `correo:${s.cliente.id}`, 5, 60)) return cuenta(ctx, s, req, { mal: 'Too many attempts. Try again in an hour.', estado: 429 });
    await mandarEnlace(ctx, { ...s.cliente, email }, await enlacePanel(ctx, s.cliente.id, { emailNuevo: email }), 'Confirm your new email', [`Open this link to use this address for the ${ctx.config.marca} account of ${s.cliente.nombre_negocio}. It expires in 15 minutes.`, 'If you did not ask for it, ignore this email.'], 'Confirm this address');
    return ir('/panel/account?sent=1');
  })],
  ['GET', '/panel/account/export', con(exportar)],
  ['POST', '/panel/account/delete', con(borrar)],
];
