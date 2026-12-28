// Páginas públicas: portada, demostración personalizada, robots y mapa del sitio.
import { e164, emailValido, escapar as e } from '../nucleo/util.js';
import { vecinos } from './vecinos.js';
import { CSS, activo, archivos, pagina, mensaje, campo, casilla, usd, telefono, ir } from './plantilla.js';
import { cabe, hashIp } from './seguridad.js';
import { terminosOferta } from './oferta.js';

const turno = (quien, texto) => `<li${quien === 'Desk' ? ' class="ia"' : ''}><b>${quien}</b><span>${e(texto)}</span></li>`;
const demo = async (ctx) => { try { return (await vecinos.numeroDemo(ctx))?.numero ?? null; } catch { return null; } };
const llamar = (n) => `<a href="tel:${e(n)}">${e(telefono(n))}</a>`;

// La noche en 3D: cada bloque con data-capitulo es una parada de la cámara (escenas/noche.js).
const viaje = (k, m, numero) => `<section class="viaje" data-viaje>
<div class="fijo" aria-hidden="true"><picture><source media="(max-aspect-ratio: 19/20)" srcset="${activo('nochem.webp')}"><img src="${activo('noche.webp')}" alt="" width="1600" height="1000" fetchpriority="high"></picture><canvas></canvas>
<div class="rotulos"><p class="dicho" data-rotulo="dana">My water heater is leaking. The garage floor is all wet.</p>
<p class="dicho ia" data-rotulo="contesta">Thanks for calling Example Plumbing, you've reached our AI assistant and this call is transcribed.</p>
<div class="sms" data-rotulo="aviso"><b>Urgent call <span>11:44 PM</span></b>Dana, (813) 555-0142<br>Water heater leaking<br>18 Example Ave, Tampa<br><small>Example, not a real customer</small></div>
<div class="sms" data-rotulo="manana"><b>Visit request <span>Example</span></b>Kitchen drain running slow<br>Thursday, 8 to 10 AM</div></div></div>
<div class="cap primero" data-capitulo><div class="txt"><h1>Closed for the night. <br>Still answering.</h1><div><p class="entrada">${m} is an AI phone receptionist for plumbing and HVAC companies. It takes the calls you miss and texts you when one can't wait.</p>
<p class="accion"><a class="boton" href="/start">Start ${k.diasPrueba}-day trial</a>${numero ? `<span class="linea-demo">Or call the demo line<br>${llamar(numero)}</span>` : ''}</p>
<p class="nota">$0 today, card required. ${usd(k.precioMensualUsd)} a month after the trial, plus ${usd(k.precioInstalacionUsd)} setup. Cancel online.</p></div></div></div>
${[['11:42 PM', 'A water heater gives out', 'Dana calls your number. You closed at 5:30, so the call forwards to your receptionist.'],
    ['11:43 PM', 'Your line picks up', 'It says it is an AI, asks what is going on, and gets the name, number and address.'],
    ['11:44 PM', 'Your phone buzzes', 'Burst pipes, sewage and the other emergencies you choose go to your mobile right away, with a number to call back.'],
    ['7:30 AM', 'The rest is waiting', 'Messages, visit requests and full transcripts are in your account. You confirm the visits you want.']]
    .map(([h, t, p]) => `<div class="cap" data-capitulo><div class="txt"><h2><time>${h}</time> ${t}</h2><p>${p}</p></div></div>`).join('\n')}
</section>`;

async function portada(ctx) {
  const k = ctx.config, m = e(k.marca), o = terminosOferta(ctx), numero = await demo(ctx);
  const parte = [['Caller', 'Dana, (813) 555-0142'], ['Problem', 'Water heater leaking, garage floor wet'], ['Address', '18 Example Ave, Tampa'], ['Status', '<span class="sello">Urgent</span>'], ['Done', 'Owner alerted by text and email']];
  const faq = [
    ['Do I have to change my phone number?', 'No. You keep your number and turn on call forwarding for the calls you miss. We send you the steps for your carrier. You can turn it off at any time from your own phone.'],
    ['Will callers know it is an AI?', 'Yes. The first sentence of every call says that it is an AI assistant and that the call is transcribed.'],
    ['Does it put appointments on my calendar?', 'Not directly. It offers times inside your office hours, saves the request and tells you. Your office confirms the visit, because we cannot see your calendar.'],
    ['What does it say about prices?', 'Only the prices you give us, word for word. If you have not published a price, it says the office will go over it.'],
    ['What if someone reports a gas smell or another danger?', 'It tells the caller to get to safety and call 911 or the gas company first. It is not an emergency service and never replaces 911.'],
    [`What happens after ${k.minutosMes} minutes in a month?`, `We don't bill extra minutes. We keep answering up to ${Math.floor(k.minutosMes * 1.5)} minutes, then the receptionist pauses until the 1st of the next month. We email you as you get close. The trial includes ${k.minutosPrueba} minutes, and stops answering if you use them all.`],
    ['How do I cancel?', 'Online, from your account or from the link in our emails. Two clicks, no phone call. During the trial it ends right away and you pay nothing. After that, service runs until the end of the month you paid for.'],
  ];
  const cuerpo = `${viaje(k, m, numero)}

<section class="tramo oir"><div class="ancho"><div class="fija"><h2>How a call sounds</h2>
<p>This one can wait, so it ends with a visit request and nobody gets a text at midnight.</p>
<p class="nota">We wrote this example to show the flow. It is not a recording of a real customer. Real calls vary.</p></div>
<div class="charla"><span class="ejemplo">Example call</span><ol>
${turno('Desk', "Thanks for calling Example Plumbing, you've reached our AI assistant and this call is transcribed. How can I help you today?")}
${turno('Caller', "Hi, my kitchen sink's been draining slow all week. Now it's barely moving.")}
${turno('Desk', "I can get a visit requested for that. Is water backing up anywhere else in the house?")}
${turno('Caller', 'No, just the kitchen. How much is it to come out?')}
${turno('Desk', "The service call is $89, and it's waived if you go ahead with the repair. The technician will go over the repair price on site.")}
${turno('Caller', 'Okay. Can somebody come Thursday?')}
${turno('Desk', "I have Thursday between 8 and 10, or between 10 and noon. The office will confirm the one you pick.")}
${turno('Caller', 'Eight to ten.')}
${turno('Desk', "Got it. What's your name, the address, and the best number to reach you?")}
</ol></div></div></section>

<section class="tramo recibe"><div class="ancho"><div><h2>What you get</h2><p>Every call becomes a slip like this one. You read the job, not a voicemail.</p><p class="nota">Example, not a real customer.</p></div>
<div class="parte" role="group" aria-label="Example of a call record"><div class="cab"><strong>Tuesday, 11:42 PM</strong><span>Example</span></div><dl>${parte.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl></div></div></section>

<section class="mitades"><div class="si"><h2>It will</h2><ul>
<li>Answer when you can't, day or night.</li><li>Tell every caller it is an AI.</li><li>Take the name, callback number, address and problem.</li><li>Request visits inside the hours you set.</li><li>Send urgent calls to your phone and email.</li><li>Speak English and Spanish.</li></ul></div>
<div class="no"><h2>It won't</h2><ul>
<li>Quote a price you haven't published.</li><li>Promise an arrival time. Your office confirms every visit, unless you choose otherwise.</li><li>Call people. It only answers calls that come in.</li><li>Send marketing texts to your callers.</li><li>Diagnose a problem or give repair instructions.</li><li>Replace 911 or the gas company.</li></ul></div></section>

<section class="tramo precio" id="pricing"><div class="ancho"><h2>One plan, month to month</h2>
<ol class="plazos"><li><span>Today</span><b>$0</b><p>Add a card and set up your line. The trial includes ${k.minutosPrueba} minutes of calls.</p></li>
<li><span>When the ${k.diasPrueba}-day trial ends</span><b>${o.total}</b><p>${usd(k.precioInstalacionUsd)} setup, one time, plus ${usd(k.precioMensualUsd)} for the first month.</p></li>
<li><span>Every month after</span><b>${usd(k.precioMensualUsd)}</b><p>${k.minutosMes} minutes of calls a month. It renews until you cancel.</p></li></ol>
<div class="pago"><p>Setup covers your number, your services and hours loaded, and the forwarding steps. Cancel during the trial and you pay nothing.</p><a class="boton" href="/start">Start ${k.diasPrueba}-day trial</a></div></div></section>

<section class="tramo dudas"><div class="ancho"><h2>Questions owners ask</h2><div>${faq.map(([q, a]) => `<details><summary>${e(q)}</summary><p>${e(a)}</p></details>`).join('')}</div></div></section>

<section class="cierre"><div class="ancho"><h2>Set it up before you close tonight.</h2><div><p>Fill in your services and hours, add a card, and forward your missed calls.</p><p class="accion"><a class="boton" href="/start">Start ${k.diasPrueba}-day trial</a>${numero ? `<span class="linea-demo">Hear it first<br>${llamar(numero)}</span>` : ''}</p></div></div></section>`;
  return { html: pagina({ titulo: `${k.marca}: AI phone receptionist for plumbing and HVAC companies`, descripcion: 'An AI receptionist that answers the calls your plumbing or HVAC company misses, takes the details, requests visits and texts you about emergencies.', cuerpo, ruta: '/', config: k, clase: 'inicio', guion: activo('escena.js') }), cabeceras: { 'cache-control': 'public, max-age=300' } };
}

const saludo = (p, nombre) => {
  const s = p.servicios?.[0], t = p.tarifas?.[0], c = p.zona?.ciudades?.[0], urg = p.emergencias?.atiende;
  return [['Desk', `Thanks for calling ${nombre}, you've reached our AI assistant and this call is transcribed. How can I help you today?`],
    ['Caller', `Hi, I'm calling about ${s ? (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s) : 'a repair at my house'}.${c ? ` I'm in ${c}.` : ''}`],
    ['Desk', c ? `We do work in ${c}. Is this an emergency, or can it wait for a scheduled visit?` : 'Sure. Is this an emergency, or can it wait for a scheduled visit?'],
    ['Caller', 'It can wait. What does it cost?'],
    ['Desk', t ? `Here is the published price. ${t.servicio}: ${t.texto}. The office can go over anything else with you.` : 'I don\'t have a published price for that, so the office will go over it with you. I can request a visit now if you like.'],
    ['Caller', 'Yes, please.'],
    ['Desk', `What's your name, the address, and the best number to reach you? The office will confirm the time.${urg ? ' If it gets worse before then, call back and say it is an emergency.' : ''}`]];
};

const noExiste = (ctx) => mensaje(ctx, { estado: 404, titulo: 'This page is no longer available', texto: 'The link may have expired. You can still see how the receptionist works.', enlace: ['/', 'See how it works'] });

async function verDemo(ctx, req, { hecho = false, error = '', v = {} } = {}) {
  const l = await vecinos.leadPorToken(ctx, req.params.token);
  if (!l) return noExiste(ctx);
  // Una visita por persona y día: recargar no infla la cuenta.
  if (!hecho && !error && await cabe(ctx, `demo:${l.id}:${hashIp(ctx, req.ip)}`, 1, 24 * 60)) await ctx.db.filas(`insert into visitas (tipo, lead_id, detalle, creado) values ('demo_web',$1,'{}',$2)`, [l.id, ctx.ahora()]);
  const p = l.perfil_demo ?? {}, nombre = p.nombre ?? l.empresa, numero = await demo(ctx), k = ctx.config;
  const sabe = [['Services', p.servicios?.join(', ')], ['Area', p.zona?.ciudades?.join(', ')], ['Prices', p.tarifas?.map((t) => `${t.servicio}: ${t.texto}`).join('; ')], ['Emergencies', p.emergencias ? (p.emergencias.atiende ? 'Yes' : 'Not listed') : null]].filter(([, x]) => x);
  const cuerpo = `<section class="portada"><div class="ancho"><div><h1>${e(nombre)}, after hours</h1>
<p class="entrada">This is how ${e(k.marca)}, an AI phone receptionist, could answer the calls you miss. We put it together from what your company publishes online.</p>
<p><a class="boton" href="/start?lead=${encodeURIComponent(req.params.token)}">Start ${k.diasPrueba}-day trial</a></p><p class="nota">$0 today. Then ${usd(k.precioInstalacionUsd)} setup and ${usd(k.precioMensualUsd)} a month until you cancel.</p></div>
${numero && l.codigo_demo ? `<div class="parte"><div class="cab"><strong>Hear your version</strong></div><p>Call the demo line and say your code when it asks. It will answer as your receptionist.</p><p class="numero">${llamar(numero)}</p><p>Your code</p><p class="numero">${e(l.codigo_demo)}</p></div>`
    : `<div class="parte"><div class="cab"><strong>What it would know</strong><span>Draft</span></div><dl>${sabe.map(([a, b]) => `<div><dt>${a}</dt><dd>${e(b)}</dd></div>`).join('') || '<div><dt>Company</dt><dd>' + e(nombre) + '</dd></div>'}</dl></div>`}</div></section>
<section class="tramo oir"><div class="ancho"><div class="fija"><h2>How your line could answer</h2>${numero && sabe.length ? `<dl class="datos">${sabe.map(([a, b]) => `<dt>${a}</dt><dd>${e(b)}</dd>`).join('')}</dl>` : ''}<p class="nota">We wrote this example. It is not a real call, and ${e(nombre)} is not a customer of ours. Anything we got wrong, you can correct at signup.</p></div>
<div class="charla"><span class="ejemplo">Example call</span><ol>${saludo(p, nombre).map(([q, t]) => turno(q, t)).join('')}</ol></div></div></section>
<section class="tramo" id="details"><div class="ancho angosto"><h2>Get the details by email</h2>
${hecho ? '<div class="aviso bueno" role="status"><p>Thanks. The email is on its way.</p></div>' : `<p>We will send you one email with this demo and how to start. Reply to it if you have questions.</p>
<form class="formulario" method="post" action="/demo/${encodeURIComponent(req.params.token)}#details">${error ? `<div class="aviso malo" role="alert"><p>${e(error)}</p></div>` : ''}
<div class="trampa" aria-hidden="true"><label for="website2">Leave this empty</label><input id="website2" name="website2" tabindex="-1" autocomplete="off"></div>
${campo({ n: 'nombre', et: 'Your name', v: v.nombre, extra: 'autocomplete="name" maxlength="100"' })}${campo({ n: 'email', et: 'Email', tipo: 'email', v: v.email, req: true, extra: 'autocomplete="email"' })}
${casilla({ n: 'ok', et: `Send me one email about ${k.marca} at this address.`, req: true, si: v.ok })}<p><button>Email me the details</button></p></form>`}</div></section>`;
  return { estado: error ? 422 : 200, html: pagina({ titulo: `${nombre} | ${k.marca} demo`, cuerpo, indexar: false, ruta: '/demo', config: k }),
    cabeceras: { 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store', 'referrer-policy': 'same-origin' } };
}

async function interes(ctx, req) {
  const f = req.formulario(), l = await vecinos.leadPorToken(ctx, req.params.token);
  if (!l) return noExiste(ctx);
  if (f.website2) return verDemo(ctx, req, { hecho: true });
  const email = String(f.email ?? '').trim().toLowerCase();
  if (!emailValido(email)) return verDemo(ctx, req, { error: 'Enter a valid email address.', v: f });
  if (!f.ok) return verDemo(ctx, req, { error: 'Tick the box so we know we can email you.', v: f });
  if (!await cabe(ctx, `interes:${hashIp(ctx, req.ip)}`, 5, 60)) return mensaje(ctx, { estado: 429, titulo: 'Too many attempts', texto: 'Please try again in an hour.' });
  await vecinos.registrarInteres(ctx, { leadId: l.id, nombre: String(f.nombre ?? '').trim().slice(0, 100) || null, email, telefono: e164(f.telefono), origen: 'demo_web', nota: String(f.nota ?? '').trim().slice(0, 1000) || null });
  return ir(`/demo/${encodeURIComponent(req.params.token)}?sent=1#details`);
}

export const rutas = [
  ['GET', '/', portada],
  ['GET', '/estilo.css', () => ({ texto: CSS, cabeceras: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' } })],
  ...Object.keys(archivos).map((n) => ['GET', `/activos/${n}`, () => ({ texto: archivos[n].datos, cabeceras: { 'content-type': archivos[n].tipo, 'cache-control': 'public, max-age=31536000, immutable' } })]),
  ['GET', '/demo/:token', (ctx, req) => verDemo(ctx, req, { hecho: req.query.sent === '1' })],
  ['POST', '/demo/:token', interes],
  // /demo no se bloquea aquí: para que un buscador obedezca el noindex tiene que poder leerlo.
  ['GET', '/robots.txt', (ctx) => ({ texto: `User-agent: *\nDisallow: /panel\nDisallow: /cancel\nDisallow: /start/\nSitemap: ${ctx.config.urlPublica}/sitemap.xml\n` })],
  ['GET', '/sitemap.xml', async (ctx) => {
    const seo = await vecinos.rutasSeo(ctx.config);
    const todas = [...new Set(['/', '/start', '/terms', '/privacy', '/ai-disclosure', ...seo.map((r) => (typeof r === 'string' ? r : r.ruta))])];
    return { texto: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${todas.map((r) => `<url><loc>${e(ctx.config.urlPublica + r)}</loc></url>`).join('\n')}\n</urlset>\n`, cabeceras: { 'content-type': 'application/xml; charset=utf-8' } };
  }],
];
