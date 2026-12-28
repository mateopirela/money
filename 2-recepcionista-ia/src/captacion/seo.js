// Guías públicas y página para agencias. Las guías son datos; las versiones nuevas de la base pasan los mismos controles.
import { nuevoId, escapar, emailValido, ErrorHttp } from '../nucleo/util.js';
import { pagina } from '../web/plantilla.js'; // no desde index.js: web importa captación y el ciclo falla según quién cargue primero
import { cabe, hashIp } from '../web/seguridad.js';
import { diaLocal, norm } from './reglas.js';
import { alertar, comprar, parada } from './comun.js';
import { textoWeb } from './fuente.js';
import { numeros } from './guardas.js';
import { registrarInteres } from './interes.js';
import plomeria from './guias/plomeria.js';
import hvac from './guias/hvac.js';
import fueraDeHorario from './guias/fuera-de-horario.js';
import costes from './guias/costes.js';
import desvio from './guias/desvio.js';
import perdidas from './guias/perdidas.js';
import guion from './guias/guion-hvac.js';

// Orden y temas elegidos con volumen real de búsquedas en EE. UU. (treg, diciembre de 2026); ver docs/captacion.md.
export const GUIAS = [fueraDeHorario, hvac, plomeria, costes, desvio, perdidas, guion];
const e = escapar;
export const rutasSeo = (config) => ['/guides', ...GUIAS.map((g) => `/guides/${g.slug}`), ...(config?.sociosActivo ? ['/partners'] : [])];

const s = { type: 'string' }, varios = (items) => ({ type: 'array', items }), obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const ESQUEMA_GUIA = obj({ slug: s, titulo: s, descripcion: s, entrada: s,
  secciones: varios(obj({ titulo: s, parrafos: varios(s), lista: varios(s), pasos: varios(s), tabla: { anyOf: [{ type: 'null' }, obj({ cabecera: varios(s), filas: varios(varios(s)), nota: s })] } })),
  fuentes: varios(obj({ titulo: s, url: s, cita: s })) });

const usd = (n) => `$${Number(n).toLocaleString('en-US')}`;
const relleno = (c) => (t) => String(t).replace(/\{(mensual|instalacion|minutos|prueba|marca)\}/g, (_, k) => ({ mensual: usd(c.precioMensualUsd), instalacion: usd(c.precioInstalacionUsd), minutos: c.minutosMes, prueba: c.diasPrueba, marca: c.marca }[k]));

export function dibujar(ctx, g) {
  const r = relleno(ctx.config), t = (x) => e(r(x));
  const secciones = g.secciones.map((x) => `<section><h2>${t(x.titulo)}</h2>${(x.parrafos ?? []).map((p) => `<p>${t(p)}</p>`).join('')}${
    x.pasos?.length ? `<ol>${x.pasos.map((p) => `<li>${t(p)}</li>`).join('')}</ol>` : ''}${x.lista?.length ? `<ul>${x.lista.map((p) => `<li>${t(p)}</li>`).join('')}</ul>` : ''}${
    x.tabla ? `<div style="overflow-x:auto" tabindex="0" role="region" aria-label="${t(x.titulo)}"><table><thead><tr>${x.tabla.cabecera.map((c) => `<th scope="col">${t(c)}</th>`).join('')}</tr></thead><tbody>${
      x.tabla.filas.map((f) => `<tr>${f.map((c, i) => (i ? `<td>${t(c)}</td>` : `<th scope="row">${t(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table></div><p class="nota">${t(x.tabla.nota)}</p>` : ''}</section>`).join('\n');
  const otras = GUIAS.filter((x) => x.slug !== g.slug).slice(0, 4).map((x) => `<li><a href="/guides/${x.slug}">${t(x.titulo)}</a></li>`).join('');
  return `<article class="ancho angosto hueco legal"><h1>${t(g.titulo)}</h1><p class="entrada">${t(g.entrada)}</p>${secciones}
<section><h2>Sources</h2>${g.fuentes.length ? `<ul>${g.fuentes.map((f) => `<li><a href="${e(f.url)}" rel="nofollow noopener">${t(f.titulo)}</a></li>`).join('')}</ul>` : `<p>${t(g.propio ?? '')}</p>`}<p class="nota">Last checked ${e(g.actualizado)}. Written with AI. Published by ${t('{marca}')}, which sells an AI receptionist for these trades.</p></section>
<section><h2>Hear one answer</h2><p>${t('{marca} answers the calls your office cannot take. It says it is an AI, collects the job and texts you. The trial lasts {prueba} days and asks for a card.')}</p><p><a class="boton" href="/start">Start the trial</a></p></section>
<nav aria-label="More guides"><h2>More guides</h2><ul>${otras}</ul></nav></article>`;
}

const publicada = async (ctx, slug) => (await ctx.db.una(`select contenido, creado from guias where slug=$1 and estado='publicada' order by creado desc limit 1`, [slug]));
export async function guiaVigente(ctx, slug) {
  const base = GUIAS.find((g) => g.slug === slug);
  if (!base) return null;
  const n = await publicada(ctx, slug);
  // Si el archivo del repo es más nuevo que la versión de la base, manda el archivo.
  return n && diaLocal(new Date(n.creado)) > base.actualizado ? { ...n.contenido, actualizado: diaLocal(new Date(n.creado)) } : base;
}

const PROHIBIDO = /\b(guarantee[ds]?|testimonial|our customers (say|love)|studies show|experts agree|#1|number one|best in class|never miss|we helped|case study|proven)\b/i;
const plano = (g) => [g.titulo, g.descripcion, g.entrada, ...g.secciones.flatMap((x) => [x.titulo, ...(x.parrafos ?? []), ...(x.lista ?? []), ...(x.pasos ?? []), ...(x.tabla ? [...x.tabla.cabecera, ...x.tabla.filas.flat(), x.tabla.nota] : [])])].join('\n');
/** `textos`: { url: texto leído por nuestro código }. Una fuente solo vale si su cita está en lo que se leyó. */
export function revisarGuia(g, { base, textos }) {
  const m = [], t = plano(g);
  if (!base || g.slug !== base.slug) m.push('slug');
  if (g.fuentes.length < Math.max(1, base?.fuentes.length ?? 1)) m.push('faltan_fuentes');
  for (const f of g.fuentes) if (!/^https:\/\//.test(f.url) || norm(f.cita).length < 12 || !norm(textos[f.url]).includes(norm(f.cita))) m.push(`cita_no_encontrada:${f.url}`);
  const ok = new Set([...numeros(plano(base ?? g)), ...g.fuentes.flatMap((f) => numeros(f.cita))]);
  const inventadas = [...new Set(numeros(t))].filter((n) => !ok.has(n));
  if (inventadas.length) m.push(`cifras_sin_fuente:${inventadas.slice(0, 5).join(',')}`);
  if (PROHIBIDO.test(t)) m.push('promesa');
  if (/<[a-z/!][^>]*>|\{\{|https?:/i.test(t)) m.push('formato');
  const n = t.split(/\s+/).length, nb = plano(base ?? g).split(/\s+/).length;
  if (n < nb * 0.7 || n > nb * 1.4) m.push('cambio_demasiado_grande');
  return m;
}
export async function recibirGuia(ctx, tarea, { guia }) {
  if (!guia) return;
  const base = await guiaVigente(ctx, tarea.entrada.guia.slug);
  const motivos = revisarGuia(guia, { base, textos: Object.fromEntries(tarea.entrada.textos.map((x) => [x.url, x.texto])) });
  await ctx.db.filas(`insert into guias (id, slug, contenido, estado, motivos, creado) values ($1,$2,$3,$4,$5,$6) on conflict (id) do nothing`,
    [`guia_${tarea.id}`, tarea.entrada.guia.slug, JSON.stringify(guia), motivos.length ? 'rechazada' : 'publicada', JSON.stringify(motivos), ctx.ahora()]);
}

/** Una guía al día hasta repasar todas cada mes: se vuelven a leer sus fuentes y el editor compara. */
export async function repasarGuias(ctx) {
  const freno = await parada(ctx);
  if (freno) return { omitida: freno };
  const mes = diaLocal(ctx.ahora()).slice(0, 7);
  for (const g of GUIAS.filter((x) => x.fuentes.length)) {
    const clave = `editor_seo:${g.slug}:${mes}`;
    if (await ctx.db.una('select 1 as x from tareas_agente where clave=$1', [clave])) continue;
    const vigente = await guiaVigente(ctx, g.slug), textos = [];
    for (const [i, f] of vigente.fuentes.entries()) {
      try { const x = await comprar(ctx, 'treg.web.extract', { datos: { url: f.url }, maxUsd: 0.005, idem: `cap:guia:${mes}:${g.slug}:${i}`, sirve: (d) => textoWeb(d).length > 200 }); textos.push({ url: f.url, texto: textoWeb(x?.datos) }); }
      catch (err) { if (['tope_captacion', 'tope_diario'].includes(err.codigo)) return { omitida: err.codigo }; textos.push({ url: f.url, texto: '' }); }
    }
    if (textos.some((x) => !x.texto)) await alertar(ctx, { clave: `guia_fuente:${clave}`, mensaje: `No se pudo releer alguna fuente de la guía ${g.slug}`, gravedad: 'info' });
    await ctx.encargar({ rol: 'editor_seo', clave, prioridad: 9, entrada: { guia: vigente, textos } });
    return { encargada: g.slug };
  }
  return { alDia: true };
}

// --- Rutas
const html = (ctx, datos) => ({ html: pagina({ config: ctx.config, ...datos }), cabeceras: { 'cache-control': 'public, max-age=3600' } });
export const verIndice = async (ctx) => html(ctx, { titulo: `Phone answering guides for plumbing and HVAC | ${ctx.config.marca}`, ruta: '/guides', indexar: true,
  descripcion: 'Practical, sourced guides on answering calls, call forwarding, emergency scripts and costs for plumbing and HVAC companies.',
  cuerpo: `<div class="ancho angosto hueco"><h1>Guides for plumbing and HVAC offices</h1><p class="entrada">Answering calls, forwarding them, and working out what they are worth. Figures link to their source.</p><ul class="lista">${
    GUIAS.map((g) => `<li><h2 style="font-size:1.35rem"><a href="/guides/${g.slug}">${e(g.titulo)}</a></h2><p>${e(g.descripcion)}</p></li>`).join('')}</ul></div>` });
export async function verGuia(ctx, req) {
  const g = await guiaVigente(ctx, req.params.slug);
  if (!g) return { estado: 404, texto: 'Not found' };
  return html(ctx, { titulo: g.titulo, descripcion: g.descripcion, cuerpo: dibujar(ctx, g), indexar: true, ruta: `/guides/${g.slug}` });
}

const formulario = (v = {}, error = '') => `<form class="formulario" method="post" action="/partners">${error ? `<p class="error" role="alert">${e(error)}</p>` : ''}
<div class="campo"><label for="name">Your name</label><input id="name" name="name" autocomplete="name" required maxlength="80" value="${e(v.name)}"></div>
<div class="campo"><label for="email">Work email</label><input id="email" name="email" type="email" autocomplete="email" required maxlength="120" value="${e(v.email)}"></div>
<div class="campo"><label for="agency">Agency name and website</label><input id="agency" name="agency" required maxlength="160" value="${e(v.agency)}"></div>
<div class="campo"><label for="note">How many plumbing or HVAC clients do you have? <span class="opc">optional</span></label><textarea id="note" name="note" rows="3" maxlength="400">${e(v.note)}</textarea></div>
<div class="trampa" aria-hidden="true"><label for="url2">Leave empty</label><input id="url2" name="url2" tabindex="-1" autocomplete="off"></div>
<button type="submit">Ask about the program</button></form>`;
const paginaSocios = (ctx, dentro, estado = 200) => ({ estado, html: pagina({ config: ctx.config, titulo: `Partner program for web agencies | ${ctx.config.marca}`, ruta: '/partners', indexar: estado === 200,
  descripcion: 'For web and marketing agencies with plumbing or HVAC clients: 20% of the subscription for the first year of each referred client.',
  cuerpo: `<div class="ancho angosto hueco legal"><h1>For agencies that work with plumbers and HVAC contractors</h1>${dentro}</div>` }) });
const terminos = (c) => `<p class="entrada">You build their website and bring in the calls. We answer the ones their office misses.</p>
<h2>The terms in short</h2><ul><li>You get 20% of the monthly subscription that each client you refer actually pays during its first 12 months. The setup fee and taxes are not included.</li>
<li>At the current price of ${usd(c.precioMensualUsd)} a month, that is ${usd((c.precioMensualUsd * 0.2).toFixed(2))} a month per client.</li><li>The client signs up and pays us directly, at the public price. Refunded or unpaid months do not count.</li>
<li>You must tell your client that you receive a fee. The FTC expects paid recommendations to be disclosed.</li><li>No calls or mass email in our name.</li></ul>
<h2>How it starts</h2><p>Send the form and we will email you this page and a couple of questions. The program applies only after both sides sign a written agreement, and we pay by hand each month; there is no automatic tracking or payout yet.</p>`;
const cerrado = (ctx) => { if (!ctx.config.sociosActivo) throw new ErrorHttp(404, 'Page not found'); };
export const verSocios = async (ctx) => cerrado(ctx) ?? paginaSocios(ctx, terminos(ctx.config) + formulario());
export async function enviarSocios(ctx, req) {
  cerrado(ctx);
  const f = req.formulario(), hecho = '<p class="entrada">Thank you. We have sent you an email. If it does not arrive, check the address and send the form again.</p>';
  if (f.url2) return paginaSocios(ctx, hecho);
  if (!f.name?.trim() || !f.agency?.trim() || !emailValido(f.email)) return paginaSocios(ctx, terminos(ctx.config) + formulario(f, 'Please fill in your name, a valid email and your agency.'), 422);
  // Mismo cupo por IP que el formulario de la demo: que nadie lo use para escribir a terceros ni agote el correo del día.
  if (!await cabe(ctx, `interes:${hashIp(ctx, req.ip)}`, 5, 60)) return paginaSocios(ctx, '<p class="entrada">Too many attempts. Please try again in an hour.</p>', 429);
  await registrarInteres(ctx, { nombre: f.name, email: f.email, origen: 'partners', nota: [f.agency, f.note].filter(Boolean).join('. ') });
  return paginaSocios(ctx, hecho);
}
