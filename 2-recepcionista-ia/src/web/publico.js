// Páginas públicas: portada, demostración personalizada, robots y mapa del sitio.
import { e164, emailValido, escapar as e } from '../nucleo/util.js';
import { vecinos } from './vecinos.js';
import { CSS, pagina, mensaje, campo, casilla, usd, telefono, ir } from './plantilla.js';
import { cabe, hashIp } from './seguridad.js';
import { terminosOferta } from './oferta.js';

const turno = (quien, texto) => `<li${quien === 'Desk' ? ' class="ia"' : ''}><b>${quien}</b><span>${e(texto)}</span></li>`;
const demo = async (ctx) => { try { return (await vecinos.numeroDemo(ctx))?.numero ?? null; } catch { return null; } };
const llamar = (n) => `<a href="tel:${e(n)}">${e(telefono(n))}</a>`;

async function portada(ctx) {
  const k = ctx.config, m = e(k.marca), o = terminosOferta(ctx), numero = await demo(ctx);
  const parte = [['Time', '11:42 PM, Tuesday'], ['Caller', 'Dana, (813) 555-0142'], ['Problem', 'Water heater leaking, garage floor wet'], ['Address', '18 Example Ave, Tampa'], ['Status', '<span class="sello">Urgent</span>'], ['Done', 'Owner alerted by text and email']];
  const faq = [
    ['Do I have to change my phone number?', 'No. You keep your number and turn on call forwarding for the calls you miss. We send you the steps for your carrier. You can turn it off at any time from your own phone.'],
    ['Will callers know it is an AI?', 'Yes. The first sentence of every call says that it is an AI assistant and that the call is transcribed.'],
    ['Does it put appointments on my calendar?', 'Not directly. It offers times inside your office hours, saves the request and tells you. Your office confirms the visit, because we cannot see your calendar.'],
    ['What does it say about prices?', 'Only the prices you give us, word for word. If you have not published a price, it says the office will go over it.'],
    ['What if someone reports a gas smell or another danger?', 'It tells the caller to get to safety and call 911 or the gas company first. It is not an emergency service and never replaces 911.'],
    [`What happens after ${k.minutosMes} minutes in a month?`, `We don't bill extra minutes. We keep answering up to ${Math.floor(k.minutosMes * 1.5)} minutes, then the receptionist pauses until the 1st of the next month. We email you as you get close. The trial includes ${k.minutosPrueba} minutes, and stops answering if you use them all.`],
    ['How do I cancel?', 'Online, from your account or from the link in our emails. Two clicks, no phone call. During the trial it ends right away and you pay nothing. After that, service runs until the end of the month you paid for.'],
  ];
  const cuerpo = `<section class="portada"><div class="ancho"><div>
<h1>When you can't pick up, the call still gets answered.</h1>
<p class="entrada">${m} is an AI phone receptionist for plumbing and HVAC companies. It takes the calls you miss, writes down the job, requests a visit, and texts you when it can't wait.</p>
<p><a class="boton" href="/start">Start ${k.diasPrueba}-day trial</a></p>
<p class="nota">$0 today, card required. ${usd(k.precioMensualUsd)} a month after the trial, plus ${usd(k.precioInstalacionUsd)} setup. Cancel online.</p>
${numero ? `<div class="probar"><p>Hear it yourself. Call the demo line:<br>${llamar(numero)}</p></div>` : ''}
</div>
<div class="parte" role="group" aria-label="Example of a call record"><div><div class="cab"><strong>Call slip</strong><span>Example</span></div><dl>${parte.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl></div></div>
</div></section>

<section class="tramo"><div class="ancho"><h2>What happens when nobody answers</h2>
<p class="entrada angosto">Today that call goes to voicemail, or to the next company on the list. With ${m}, it goes like this.</p>
<ol class="noche">
<li><time>5:30 PM</time><div><h3>You close the office</h3><p>Missed calls forward to your ${m} number. Calls you pick up never reach it.</p></div></li>
<li><time>11:42 PM</time><div><h3>A homeowner calls about a leak</h3><p>The receptionist says it is an AI, asks what is going on, and gets the name, number and address.</p></div></li>
<li><time>11:44 PM</time><div><h3>Your phone buzzes</h3><p>Burst pipes, sewage and the other emergencies you choose go to your mobile right away, with a number to call back.</p></div></li>
<li><time>7:30 AM</time><div><h3>The rest is waiting for you</h3><p>Messages, visit requests and full transcripts are in your account. You confirm the visits you want.</p></div></li>
</ol></div></section>

<section class="tramo blanco"><div class="ancho charla"><div><h2>How a call sounds</h2>
<p>This one is not an emergency, so it ends with a visit request instead of a text at midnight.</p>
<p class="nota">We wrote this example to show the flow. It is not a recording of a real customer. Real calls vary.</p></div>
<div><span class="ejemplo">Example call</span><ol>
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

<section class="tramo"><div class="ancho lados"><div><h2>What it does</h2><ul>
<li>Answers when you can't, day or night.</li><li>Tells every caller it is an AI.</li><li>Takes the name, callback number, address and problem.</li><li>Requests visits inside the hours you set.</li><li>Sends urgent calls to your phone and email.</li><li>Speaks English and Spanish.</li></ul></div>
<div><h2>What it won't do</h2><ul>
<li>Quote a price you haven't published.</li><li>Promise an arrival time. Your office confirms every visit, unless you choose otherwise.</li><li>Call people. It only answers calls that come in.</li><li>Send marketing texts to your callers.</li><li>Diagnose a problem or give repair instructions.</li><li>Replace 911 or the gas company.</li></ul></div></div></section>

<section class="tramo blanco" id="pricing"><div class="ancho"><h2>One plan, month to month</h2>
<div class="factura"><table><caption class="trampa">Price breakdown</caption><tbody>
<tr><td>Today</td><td>$0</td></tr>
<tr><td>Setup, one time<br><span class="nota">Your number, your services and hours loaded, forwarding steps</span></td><td>${usd(k.precioInstalacionUsd)}</td></tr>
<tr><td>Monthly service<br><span class="nota">${k.minutosMes} minutes of calls a month. Trial includes ${k.minutosPrueba}</span></td><td>${usd(k.precioMensualUsd)}</td></tr>
<tr class="total"><td>Charged when the ${k.diasPrueba}-day trial ends</td><td>${o.total}</td></tr></tbody></table>
<p class="nota">Then ${usd(k.precioMensualUsd)} renews every month until you cancel. Cancel during the trial and you pay nothing.</p>
<p><a class="boton" href="/start">Start ${k.diasPrueba}-day trial</a></p></div></div></section>

<section class="tramo"><div class="ancho"><h2>Questions owners ask</h2>${faq.map(([q, a]) => `<details><summary>${e(q)}</summary><p>${e(a)}</p></details>`).join('')}</div></section>

<section class="cierre"><div class="ancho"><h2>Set it up before you close tonight.</h2><p>Fill in your services and hours, add a card, and forward your missed calls.</p><p><a class="boton" href="/start">Start ${k.diasPrueba}-day trial</a></p></div></section>`;
  return { html: pagina({ titulo: `${k.marca}: AI phone receptionist for plumbing and HVAC companies`, descripcion: 'An AI receptionist that answers the calls your plumbing or HVAC company misses, takes the details, requests visits and texts you about emergencies.', cuerpo, ruta: '/', config: k }), cabeceras: { 'cache-control': 'public, max-age=300' } };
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
${numero && l.codigo_demo ? `<div class="parte"><div><div class="cab"><strong>Hear your version</strong></div><p>Call the demo line and say your code when it asks. It will answer as your receptionist.</p><p class="numero">${llamar(numero)}</p><p>Your code</p><p class="numero">${e(l.codigo_demo)}</p></div></div>`
    : `<div class="parte"><div><div class="cab"><strong>What it would know</strong><span>Draft</span></div><dl>${sabe.map(([a, b]) => `<div><dt>${a}</dt><dd>${e(b)}</dd></div>`).join('') || '<div><dt>Company</dt><dd>' + e(nombre) + '</dd></div>'}</dl></div></div>`}</div></section>
<section class="tramo blanco"><div class="ancho charla"><div><h2>How your line could answer</h2>${numero && sabe.length ? `<dl class="datos">${sabe.map(([a, b]) => `<dt>${a}</dt><dd>${e(b)}</dd>`).join('')}</dl>` : ''}<p class="nota">We wrote this example. It is not a real call, and ${e(nombre)} is not a customer of ours. Anything we got wrong, you can correct at signup.</p></div>
<div><span class="ejemplo">Example call</span><ol>${saludo(p, nombre).map(([q, t]) => turno(q, t)).join('')}</ol></div></div></section>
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
