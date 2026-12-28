import { esc } from '../core/util.mjs';

/** Armazón común. Lo usan las páginas propias y las de captación. */
export function makeLayout(ctx) {
  const { brand, baseUrl, postalAddress } = ctx.config;
  return ({ title, description = '', body, canonical, jsonLd, noindex = false }) => {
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
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
<script src="/site.js" defer></script>
${ld}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="mast"><div class="wrap">
<a class="brand" href="/">${esc(brand)}</a>
<nav aria-label="Main"><a href="/free-check">Free check</a><a href="/#sample">Sample</a><a href="/#price">Price</a><a class="nav-cta" href="/#start">Start trial</a></nav>
</div></header>
<main id="main">
${body}
</main>
<footer class="foot"><div class="wrap">
<p><strong>${esc(brand)}</strong> watches public pages of Shopify stores and mails you what changed, every Monday.</p>
<ul><li><a href="/free-check">Free competitor check</a></li><li><a href="/reports">Niche reports</a></li><li><a href="/manage">Manage your account</a></li><li><a href="/privacy">Privacy</a></li><li><a href="/terms">Terms</a></li></ul>
${postalAddress ? `<p class="addr">${esc(postalAddress)}</p>` : ''}
</div></footer>
</body>
</html>`;
  };
}
