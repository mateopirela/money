// Plantilla única del sitio. Todo se dibuja en el servidor y funciona sin JavaScript.
import { readFileSync } from 'node:fs';
import { escapar, hash } from '../nucleo/util.js';
import { leerConfig } from '../nucleo/config.js';

// Fuentes, imagen fija y escena en 3D, servidas desde aquí con la versión en la dirección.
const leer = (f) => readFileSync(new URL(f, import.meta.url));
const TIPOS = { woff2: 'font/woff2', webp: 'image/webp', js: 'text/javascript; charset=utf-8' };
export const archivos = Object.fromEntries(['barlow-400.woff2', 'barlow-600.woff2', 'condensed-600.woff2', 'condensed-700.woff2', 'noche.webp', 'nochem.webp', 'escena.js'].map((n) => {
  const datos = leer(n === 'escena.js' ? './escena.js' : `./activos/${n}`);
  return [n, { datos, tipo: TIPOS[n.split('.').pop()], version: hash(datos.toString('latin1')).slice(0, 10) }];
}));
export const activo = (n) => `/activos/${n}?v=${archivos[n].version}`;
export const CSS = leer('./estilo.css').toString('utf8').replace(/url\(([\w.-]+)\)/g, (_, n) => `url(${activo(n)})`);
const VERSION = hash(CSS).slice(0, 10);
const e = escapar;

export const usd = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n);
export const fecha = (d, zona = 'America/New_York', o = { month: 'long', day: 'numeric', year: 'numeric' }) =>
  d ? new Intl.DateTimeFormat('en-US', { timeZone: zona, ...o }).format(new Date(d)) : '';
export const fechaHora = (d, zona) => fecha(d, zona, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
export const telefono = (t) => { const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(t ?? ''); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : (t ?? ''); };

const LOGO = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><circle class="luna" cx="16" cy="16" r="16"/><path class="auricular" d="M8 19.5a8 7 0 0 1 16 0"/><path class="auricular" d="M8 19.5v2M24 19.5v2"/></svg>';

/** config y panel son opcionales: captación llama solo con los campos del contrato. */
export function pagina({ titulo, descripcion = '', cuerpo, indexar = true, ruta = '/', config = leerConfig(), panel = false, clase = '', guion = '' }) {
  const m = e(config.marca), url = e(config.urlPublica + ruta);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(titulo)}</title>
${descripcion ? `<meta name="description" content="${e(descripcion)}">` : ''}
${indexar ? `<link rel="canonical" href="${url}">
<meta property="og:title" content="${e(titulo)}"><meta property="og:description" content="${e(descripcion)}"><meta property="og:url" content="${url}"><meta property="og:type" content="website">` : '<meta name="robots" content="noindex, nofollow">'}
<meta name="theme-color" content="#121738">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle fill='%23ff6a4a' cx='16' cy='16' r='16'/%3E%3Cpath fill='none' stroke='%23121738' stroke-width='4.5' stroke-linecap='round' d='M8 21.5v-2a8 7 0 0 1 16 0v2'/%3E%3C/svg%3E">
<link rel="preload" href="${activo('condensed-700.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/estilo.css?v=${VERSION}">
${guion ? `<script src="${guion}" defer></script>
` : ''}</head>
<body class="${e(clase)}">
<a class="saltar" href="#contenido">Skip to content</a>
<header class="cabecera"><div class="ancho">
<a class="marca" href="${panel ? '/panel' : '/'}">${LOGO}<span>${m}</span></a>
<nav aria-label="Main">${panel ? '<a href="/panel/account">Account</a>' : '<a class="ocultable" href="/#pricing">Pricing</a><a href="/panel">Sign in</a><a class="boton chico" href="/start">Start trial</a>'}</nav>
</div></header>
<main id="contenido">${cuerpo}</main>
<footer class="pie"><div class="ancho">
<p>${e(config.razonSocial || config.marca)}${config.direccionPostal ? `, ${e(config.direccionPostal)}` : ''}</p>
<nav aria-label="Legal"><a href="/#pricing">Pricing</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/ai-disclosure">AI disclosure</a><a href="/guides">Guides</a><a href="/panel">Sign in or cancel</a></nav>
</div></footer>
</body>
</html>`;
}

const PRIVADA = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'same-origin' };
export const privada = (html, estado = 200, cabeceras = {}) => ({ estado, html, cabeceras: { ...PRIVADA, ...cabeceras } });
export const ir = (redirigir, cabeceras = {}) => ({ redirigir, cabeceras: { 'cache-control': 'no-store', ...cabeceras } });

export function mensaje(ctx, { titulo, texto, enlace, estado = 200, extra = '', panel = false }) {
  return privada(pagina({ titulo: `${titulo} | ${ctx.config.marca}`, indexar: false, config: ctx.config, panel,
    cuerpo: `<div class="ancho angosto hueco"><h1>${e(titulo)}</h1><p class="entrada">${e(texto)}</p>${extra}${enlace ? `<p><a class="boton" href="${e(enlace[0])}">${e(enlace[1])}</a></p>` : ''}</div>` }), estado);
}

// Correo transaccional: el mismo contenido en texto y en HTML sencillo.
export function correo(ctx, parrafos, boton) {
  const pie = [ctx.config.razonSocial || ctx.config.marca, ctx.config.direccionPostal].filter(Boolean).join(', ');
  return {
    texto: [...parrafos, ...(boton ? [`${boton[1]}: ${boton[0]}`] : []), pie].join('\n\n'),
    html: `<div style="font:16px/1.5 Arial,sans-serif;color:#17212b;max-width:560px">${parrafos.map((p) => `<p>${e(p)}</p>`).join('')}${
      boton ? `<p><a href="${e(boton[0])}" style="display:inline-block;background:#ff6a4a;color:#121738;font-weight:bold;padding:12px 18px;text-decoration:none;border-radius:6px">${e(boton[1])}</a></p><p style="font-size:13px;color:#52606b">${e(boton[0])}</p>` : ''
    }<p style="font-size:13px;color:#52606b">${e(pie)}</p></div>`,
  };
}

// Campos de formulario con etiqueta, ayuda y error enlazados.
export function campo({ n, et, v = '', tipo = 'text', ayuda = '', error, req = false, extra = '', area = 0 }) {
  const d = [ayuda && `${n}-a`, error && `${n}-e`].filter(Boolean).join(' ');
  const at = `id="${n}" name="${n}"${req ? ' required' : ''}${d ? ` aria-describedby="${d}"` : ''}${error ? ' aria-invalid="true"' : ''} ${extra}`;
  return `<div class="campo${error ? ' mal' : ''}"><label for="${n}">${e(et)}${req ? '' : ' <span class="opc">optional</span>'}</label>${
    ayuda ? `<p class="ayuda" id="${n}-a">${e(ayuda)}</p>` : ''}${
    area ? `<textarea ${at} rows="${area}">${e(v)}</textarea>` : `<input type="${tipo}" ${at} value="${e(v)}">`}${
    error ? `<p class="error" id="${n}-e">${e(error)}</p>` : ''}</div>`;
}
export function selector({ n, et, v, opciones, ayuda = '', error, vacio }) {
  return `<div class="campo${error ? ' mal' : ''}"><label for="${n}">${e(et)}</label>${ayuda ? `<p class="ayuda" id="${n}-a">${e(ayuda)}</p>` : ''}<select id="${n}" name="${n}"${ayuda ? ` aria-describedby="${n}-a"` : ''}>${
    vacio ? `<option value="">${e(vacio)}</option>` : ''}${opciones.map(([k, t]) => `<option value="${e(k)}"${String(k) === String(v) ? ' selected' : ''}>${e(t)}</option>`).join('')}</select>${error ? `<p class="error">${e(error)}</p>` : ''}</div>`;
}
export const casilla = ({ n, et, si = false, error, html, req = false }) =>
  `<div class="casilla${error ? ' mal' : ''}"><input type="checkbox" id="${n}" name="${n}" value="1"${si ? ' checked' : ''}${req ? ' required' : ''}${error ? ` aria-describedby="${n}-e" aria-invalid="true"` : ''}><label for="${n}">${html ?? e(et)}</label>${error ? `<p class="error" id="${n}-e">${e(error)}</p>` : ''}</div>`;
