// Alta: formulario, consentimiento guardado y salida hacia Stripe Checkout.
import { e164, emailValido, escapar as e, hash, nuevoId, nuevoToken, ErrorHttp } from '../nucleo/util.js';
import { vecinos } from './vecinos.js';
import { pagina, privada, ir, mensaje, campo, casilla, usd, telefono } from './plantilla.js';
import { camposPerfil, leerPerfil, zonaDe } from './perfil.js';
import { cabe, hashIp, leerFirmado } from './seguridad.js';
import { terminosOferta } from './oferta.js';
import { crearPago } from './stripe.js';

export const textoSms = (ctx) => `Text me urgent call alerts and appointment requests from ${ctx.config.marca} at this mobile number. Message frequency depends on your calls. Message and data rates may apply. Reply STOP to stop. Not required to buy.`;
const textoTerminos = 'I have read and agree to the Terms and the Privacy Policy, and I will only use this service to answer calls to a business I am authorized to represent.';
const textoPago = 'I agree to the subscription terms above, including the automatic monthly charge until I cancel.';

export const perfilInicial = (nombre) => ({ nombre, politicas: [], duracion_ventana_min: 120, citas_por_ventana: 2, dias_antelacion: 14, modo_agenda: 'solicitud', idiomas: ['en', 'es'], voz: null, transferir_urgencias: false });
export const frenado = async (ctx) => (await ctx.ajuste('freno_altas', false)) === true || (await ctx.ajuste('freno_general', false)) === true;

export async function guardarConsentimiento(ctx, clienteId, tipo, texto, req) {
  await ctx.db.filas('insert into consentimientos (id, cliente_id, tipo, texto, ip_hash, creado) values ($1,$2,$3,$4,$5,$6)', [nuevoId('con'), clienteId, tipo, texto, hashIp(ctx, req.ip), ctx.ahora()]);
}
export const cajaTerminos = (o) => `<section class="contrato" aria-labelledby="cond"><h2 id="cond">Your subscription terms</h2><ul>${o.puntos.map((p) => `<li>${e(p)}</li>`).join('')}</ul></section>`;

function dibujar(ctx, { v = {}, perfil = {}, err = {}, token = '', lead = '', estado = 200 }) {
  const o = terminosOferta(ctx), n = Object.keys(err).length;
  const cuerpo = `<div class="ancho angosto hueco"><h1>Start your ${ctx.config.diasPrueba}-day trial</h1>
<p class="entrada">Tell the receptionist about your company. It takes about five minutes, and you can change all of it later.</p>
${n ? `<div class="aviso malo" role="alert"><p><strong>${n === 1 ? 'One thing needs fixing.' : `${n} things need fixing.`}</strong> ${Object.values(err).map(e).join(' ')}</p></div>` : ''}
<form class="formulario" method="post" action="/start" novalidate>
<input type="hidden" name="intento" value="${e(token || nuevoToken())}"><input type="hidden" name="lead" value="${e(lead)}">
<div class="trampa" aria-hidden="true"><label for="website2">Leave this empty</label><input id="website2" name="website2" tabindex="-1" autocomplete="off"></div>
<h2>You and your company</h2>
${campo({ n: 'negocio', et: 'Company name', v: v.negocio, req: true, error: err.negocio, extra: 'autocomplete="organization" maxlength="120"' })}
${campo({ n: 'contacto', et: 'Your name', v: v.contacto, req: true, error: err.contacto, extra: 'autocomplete="name" maxlength="100"' })}
${campo({ n: 'email', et: 'Email', tipo: 'email', v: v.email, req: true, error: err.email, ayuda: 'You sign in with this address. There is no password.', extra: 'autocomplete="email"' })}
${campo({ n: 'telefono_negocio', et: 'Business phone', tipo: 'tel', v: v.telefono_negocio, req: true, error: err.telefono_negocio, ayuda: 'The number your customers call today. You keep it.', extra: 'autocomplete="tel"' })}
${campo({ n: 'telefono_dueno', et: 'Mobile for urgent alerts', tipo: 'tel', v: v.telefono_dueno, error: err.telefono_dueno })}
${casilla({ n: 'sms_ok', et: textoSms(ctx), si: v.sms_ok })}
<h2>How you work</h2>
${camposPerfil(perfil, err)}
<h2>Trial and billing</h2>
${cajaTerminos(o)}
${casilla({ n: 'acepta_pago', et: textoPago, si: v.acepta_pago, req: true, error: err.acepta_pago })}
${casilla({ n: 'acepta_terminos', html: e(textoTerminos).replace('Terms', '<a href="/terms" target="_blank">Terms</a>').replace('Privacy Policy', '<a href="/privacy" target="_blank">Privacy Policy</a>'), si: v.acepta_terminos, req: true, error: err.acepta_terminos })}
<p><button>Start trial and add card</button></p>
<p class="nota">Next step: Stripe's secure page, where you enter your card. $0 is charged today.</p>
</form></div>`;
  return { estado, html: pagina({ titulo: `Start your trial | ${ctx.config.marca}`, descripcion: `Set up an AI receptionist for your plumbing or HVAC company. ${ctx.config.diasPrueba}-day trial, then ${usd(ctx.config.precioMensualUsd)} a month.`, cuerpo, ruta: '/start', config: ctx.config, indexar: !lead && estado === 200 }), cabeceras: { 'cache-control': 'no-store' } };
}
const pausada = (ctx) => mensaje(ctx, { estado: 503, titulo: 'New signups are paused', texto: 'We are not taking new companies at this moment. Nothing was charged. Please try again in a day or two.' });

async function verAlta(ctx, req) {
  if (await frenado(ctx)) return pausada(ctx);
  const l = req.query.lead ? await vecinos.leadPorToken(ctx, String(req.query.lead)) : null;
  if (!l) return dibujar(ctx, {});
  const p = l.perfil_demo ?? {};
  return dibujar(ctx, { lead: req.query.lead, v: { negocio: p.nombre ?? l.empresa, contacto: l.contacto_nombre, email: l.email, telefono_negocio: telefono(l.telefono) },
    perfil: { ...p, zona: { ...(p.zona ?? {}), ciudades: p.zona?.ciudades ?? (l.ciudad ? [l.ciudad] : []), estado: p.zona?.estado ?? l.estado_us } } });
}

async function enviarAlta(ctx, req) {
  const f = req.formulario();
  if (f.website2) return ir('/'); // robot
  if (await frenado(ctx)) return pausada(ctx);
  const { perfil, errores } = leerPerfil(f, perfilInicial(''));
  const err = {}, email = String(f.email ?? '').trim().toLowerCase();
  const negocio = String(f.negocio ?? '').trim().slice(0, 120), contacto = String(f.contacto ?? '').trim().slice(0, 100);
  const telNegocio = e164(f.telefono_negocio), telDueno = e164(f.telefono_dueno);
  if (!negocio) err.negocio = 'Enter your company name.';
  if (!contacto) err.contacto = 'Enter your name.';
  if (!emailValido(email) || email.length > 200) err.email = 'Enter a valid email address.';
  if (!telNegocio) err.telefono_negocio = 'Enter a 10-digit US phone number.';
  if (f.telefono_dueno && !telDueno) err.telefono_dueno = 'Enter a 10-digit US mobile number, or leave it empty.';
  if (f.sms_ok && !f.telefono_dueno) err.telefono_dueno = 'Add the mobile number that should get the alerts.';
  Object.assign(err, errores);
  if (!f.acepta_pago) err.acepta_pago = 'Tick this box to accept the subscription terms.';
  if (!f.acepta_terminos) err.acepta_terminos = 'Tick this box to accept the terms.';
  const token = /^[\w-]{32}$/.test(f.intento ?? '') ? f.intento : nuevoToken();
  if (Object.keys(err).length) return dibujar(ctx, { v: f, perfil, err, token, lead: f.lead, estado: 422 });

  if (!await cabe(ctx, `alta:ip:${hashIp(ctx, req.ip)}`, 8, 60) || !await cabe(ctx, `alta:correo:${hash(email).slice(0, 24)}`, 5, 24 * 60)) {
    return mensaje(ctx, { estado: 429, titulo: 'Too many attempts', texto: 'Please wait an hour and try again. Nothing was charged.' });
  }
  const existe = await ctx.db.una(`select 1 as x from clientes where borrado is null and estado <> 'pendiente_pago' and stripe_suscripcion is not null and (email=$1 or telefono_negocio=$2)`, [email, telNegocio]);
  if (existe) return mensaje(ctx, { titulo: 'This company already has an account', texto: 'Sign in to see your line, change your settings or restart the service. We will email you a link.', enlace: ['/panel', 'Sign in'], estado: 409 });

  const lead = f.lead ? await vecinos.leadPorToken(ctx, f.lead) : null;
  // El intento identifica este formulario: pulsar dos veces no crea dos cuentas.
  let c = await ctx.db.una(
    `insert into clientes (id, nombre_negocio, contacto_nombre, email, telefono_negocio, telefono_dueno, zona_horaria, perfil, lead_id, alta_token, creado, actualizado)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) on conflict (alta_token) do nothing returning id`,
    // Sin permiso no se guarda el móvil: el resto del sistema entiende que un móvil guardado acepta avisos.
    [nuevoId('cli'), negocio, contacto, email, telNegocio, f.sms_ok ? telDueno : null, zonaDe(f.estado_us, perfil.zona.zips), JSON.stringify({ ...perfil, nombre: negocio, transferir_urgencias: Boolean(f.sms_ok) }), lead?.id ?? null, token, ctx.ahora()]);
  if (c) {
    const o = terminosOferta(ctx);
    await guardarConsentimiento(ctx, c.id, 'suscripcion', `${o.resumen}\n${textoPago}`, req);
    await guardarConsentimiento(ctx, c.id, 'terminos', textoTerminos, req);
    if (f.sms_ok) await guardarConsentimiento(ctx, c.id, 'sms_dueno', `${textoSms(ctx)} (${telDueno})`, req);
    await ctx.db.filas(`insert into visitas (tipo, lead_id, creado) values ('alta',$1,$2)`, [lead?.id ?? null, ctx.ahora()]);
  } else c = await ctx.db.una(`select id from clientes where alta_token=$1 and email=$2`, [token, email]);
  if (!c) return dibujar(ctx, { v: f, perfil, lead: f.lead, estado: 409 }); // otro envío usó este intento
  return aPagar(ctx, c.id);
}

export async function aPagar(ctx, clienteId) {
  try { return ir((await crearPago(ctx, clienteId)).url); } catch (e) {
    if (e instanceof ErrorHttp && e.estado === 503) return pausada(ctx);
    console.error('crearPago:', e.message);
    return mensaje(ctx, { estado: 503, titulo: 'We could not open the payment page', texto: 'Your details are saved and nothing was charged. Please try again in a few minutes.', enlace: ['/start', 'Back to signup'] });
  }
}

const pendiente = async (ctx, token) => {
  const id = leerFirmado(ctx, 'retomar', token);
  return id && ctx.db.una('select * from clientes where id=$1 and borrado is null', [id]);
};
const noVale = (ctx) => mensaje(ctx, { estado: 404, titulo: 'This link does not work', texto: 'Start again from the signup page, or sign in if you already have an account.', enlace: ['/start', 'Go to signup'] });

export const rutas = [
  ['GET', '/start', verAlta],
  ['POST', '/start', enviarAlta],
  ['GET', '/start/done', (ctx) => mensaje(ctx, { titulo: 'You are signed up', texto: 'We are setting up your phone number now. Within a few minutes you will get an email with the number and the steps to forward your missed calls.',
    extra: '<p>Until you turn on forwarding, your phone works exactly as before.</p>', enlace: ['/panel', 'Sign in to your account'] })],
  ['GET', '/start/resume/:token', async (ctx, req) => {
    const c = await pendiente(ctx, req.params.token);
    if (!c) return noVale(ctx);
    if (c.estado !== 'pendiente_pago') return ir('/panel');
    const o = terminosOferta(ctx, c);
    return privada(pagina({ titulo: `Finish signing up | ${ctx.config.marca}`, indexar: false, config: ctx.config, cuerpo: `<div class="ancho angosto hueco"><h1>Finish signing up ${e(c.nombre_negocio)}</h1>
<p class="entrada">Your details are saved. The last step is adding a card. Your card has not been charged.</p><form method="post">${cajaTerminos(o)}${casilla({ n: 'acepta_pago', et: textoPago, req: true })}<p><button>Continue to payment page</button></p></form></div>` }));
  }],
  ['POST', '/start/resume/:token', async (ctx, req) => {
    const c = await pendiente(ctx, req.params.token);
    if (!c) return noVale(ctx);
    if (c.estado !== 'pendiente_pago') return ir('/panel');
    if (!req.formulario().acepta_pago) return ir(`/start/resume/${req.params.token}`);
    await guardarConsentimiento(ctx, c.id, 'suscripcion', `${terminosOferta(ctx, c).resumen}\n${textoPago}`, req);
    return aPagar(ctx, c.id);
  }],
];
