import { config } from '../core/config.mjs';
import { signToken, orderUrl } from '../shop/security.mjs';
import { THEMES } from './signal.mjs';

export const unsubscribeUrl = (prospectId) => `${config().publicUrl}/u/${signToken('unsub', prospectId)}`;
const FOOT = '\n\n--\n';
const clean = (s) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/https?:\/\/\S+/gi, '').trim();
const lower = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s).replace(/[.!\s]+$/, '');

/** Todo sale de la ficha: cita, recuento y respuesta de ESA tienda. Sin historia inventada ni persona ficticia. */
export function buildMessage(p, touch = 1) {
  const s = p.signal, { business } = config(), store = clean(s.store).slice(0, 60), product = clean(s.product).slice(0, 80), theme = THEMES[s.theme].label;
  const link = p.sample_order_id ? orderUrl(p.sample_order_id) : '(sample not made yet)';
  const from = s.answer.kind === 'site' ? 'Your own site already has the answer' : 'Another of your buyers already answers it';
  const ads = s.adsRead === 1 ? 'the 1 ad of yours that we found live on Meta, and it does not' : `the ${s.adsRead} ads of yours that we found live on Meta, and none of them`;
  // No se dice que los anuncios respondan a esta duda: eso lo decide el módulo creativo
  const core = touch === 1
    ? `Hi ${store} team,\n\n"${clean(s.doubt.quote)}"\n\nThat is from a review of ${product}. We counted ${s.count} reviews along the same line (${lower(clean(s.summary))}). We also read the text of ${ads} mention ${theme}. We only read text, so a video may cover it.\n\n${from}: "${clean(s.answer.quote)}"\n\nWe made two static image ads for ${product}, using your product photo and only what your reviews and your site already say. They are free to use, on a private page:\n${link}\n\nWe are a new company and this is what we sell: 10 ads like these for $149, once.`
    : `Hi ${store} team,\n\nThe two ${product} ads we made for you are still on your private page:\n${link}\n\nThe reviewer who wrote "${clean(s.doubt.quote)}" is probably not the only one with that doubt, and you already have the answer: "${clean(s.answer.quote)}"\n\nThis is our last email about it.`;
  const foot = `This is an advertisement from ${business.name}, ${business.postalAddress}. Our software prepared it, and the sample ads, from your public pages. We found this address at ${p.contact_source}.\nStop all email from us to ${p.store_domain}: ${unsubscribeUrl(p.id)}`;
  const subject = touch === 1 ? `${s.count} ${store} reviews share a doubt about ${theme}` : `Last note about the two ${store} ads`;
  return { subject: subject.slice(0, 120), text: core + FOOT + foot };
}
export const coreText = (text) => text.split(FOOT)[0];

const shingles = (t) => { const w = coreText(t).toLowerCase().replace(/https?:\S+/g, '').match(/[\p{L}\p{N}$%’']+/gu) || []; return new Set(w.slice(0, -3).map((_, i) => w.slice(i, i + 4).join(' '))); };
/** Jaccard de grupos de 4 palabras, sin el pie legal, que por ley ha de ser igual en todos. */
export function similarity(a, b) {
  const x = shingles(a), y = shingles(b); let both = 0;
  for (const s of x) if (y.has(s)) both++;
  return both / Math.max(1, x.size + y.size - both);
}
