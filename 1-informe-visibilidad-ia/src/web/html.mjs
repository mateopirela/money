// Plantillas con escape por defecto: solo pasa sin escapar lo que ya salió de html`` o de raw().
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Safe(String(s));
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const render = (v) => (v === null || v === undefined || v === false || v === true ? '' : v instanceof Safe ? v.s : Array.isArray(v) ? v.map(render).join('') : esc(v));
export const html = (parts, ...vals) => new Safe(parts.reduce((out, p, i) => out + p + (i < vals.length ? render(vals[i]) : ''), ''));
/** JSON dentro de <script type="application/ld+json">: «<» no puede cerrar la etiqueta. */
export const jsonLd = (o) => raw(`<script type="application/ld+json">${JSON.stringify(o).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}</script>`);
export const safeUrl = (u) => { try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.href : null; } catch { return null; } };
export const usd = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0 })}`;
export const day = (iso) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
