import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { esc } from '../core/util.mjs';

/** La huella en la dirección hace que un cambio de estilo o de escena se vea al momento. En Vercel public/ no está a mano y va sin ella. */
const asset = (path) => {
  try { return `${path}?v=${createHash('sha256').update(readFileSync(new URL(`../../public${path}`, import.meta.url))).digest('hex').slice(0, 10)}`; } catch { return path; }
};
const CSS = asset('/style.css'); const SCENE = asset('/scene.js');
const MARK = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path fill="#4a1020" d="M3 4h26v8H3z"/><path fill="#e2401f" d="M3 12h6.5a3.25 4 0 0 1-6.5 0zm13 0h6.5a3.25 4 0 0 1-6.5 0z"/><path fill="#4a1020" d="M9.5 12H16a3.25 4 0 0 1-6.5 0zm13 0H29a3.25 4 0 0 1-6.5 0zM5 19h22v9H5z"/></svg>';

/** Armazón común. Lo usan las páginas propias y las de captación. */
export function makeLayout(ctx) {
  const { brand, baseUrl, postalAddress } = ctx.config;
  return ({ title, description = '', body, canonical, jsonLd, noindex = false, home = false }) => {
    const url = canonical ? new URL(canonical, `${baseUrl}/`).href : '';
    const full = title.includes(brand) ? title : `${title} | ${brand}`;
    // Los datos estructurados no se ejecutan; aun así, ningún "<" puede cerrar la etiqueta.
    const ld = jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : '';
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
${noindex ? '<meta name="robots" content="noindex, nofollow">' : ''}
${url ? `<link rel="canonical" href="${esc(url)}">
<meta property="og:url" content="${esc(url)}">` : ''}
<meta property="og:title" content="${esc(full)}">
<meta property="og:type" content="website">
${description ? `<meta property="og:description" content="${esc(description)}">` : ''}
<meta name="theme-color" content="#ffcb45">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/font.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${CSS}">
<script src="/site.js" defer></script>${home ? `<script src="${SCENE}" defer></script>` : ''}
${ld}
</head>
<body${home ? ' class="portada"' : ''}>
<a class="skip" href="#main">Skip to content</a>
<header class="mast"><div class="wrap">
<a class="brand" href="/">${MARK}<span>${esc(brand)}</span></a>
<nav aria-label="Main"><a href="/free-check">Free check</a><a href="/#sample">Example</a><a href="/#price">Pricing</a><a class="btn small" href="/#start">Start trial</a></nav>
</div></header>
<main id="main">
${body}
</main>
<footer class="foot"><div class="wrap">
<p><strong>${esc(brand)}</strong> watches public pages of Shopify stores and mails you what changed, every Monday.</p>
<ul><li><a href="/#price">Pricing</a></li><li><a href="/free-check">Free competitor check</a></li><li><a href="/reports">Niche reports</a></li><li><a href="/manage">Manage your account</a></li><li><a href="/privacy">Privacy</a></li><li><a href="/terms">Terms</a></li></ul>
${postalAddress ? `<p class="addr">${esc(postalAddress)}</p>` : ''}
</div></footer>
</body>
</html>`;
  };
}
