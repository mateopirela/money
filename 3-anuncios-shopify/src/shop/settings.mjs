import { randomBytes } from 'node:crypto';
import { config } from '../core/config.mjs';
import { kvGet } from '../core/db.mjs';

let ephemeral;
export const isProd = () => process.env.NODE_ENV === 'production';
export function appSecret() {
  const s = config().appSecret;
  if (s.length >= 32) return s;
  if (isProd()) throw new Error('APP_SECRET must be set to at least 32 characters in production');
  return s || (ephemeral ??= randomBytes(32).toString('hex'));
}
export const siteName = () => process.env.SITE_NAME || config().business.name || 'Ads From Reviews';
export const contactEmail = () => (config().mail.from.match(/<([^>]+)>/)?.[1] || config().mail.from).trim();
/** Producto 5 (vigilancia de competidores). Vacío = no se menciona. */
export const watchUrl = () => (/^https:\/\//.test(process.env.COMPETITOR_WATCH_URL || '') ? process.env.COMPETITOR_WATCH_URL : '');
export const mailDryRun = () => process.env.MAIL_DRY_RUN === 'true';
const int = (v, d) => (Number.isInteger(Number(v)) && v !== '' && v !== undefined ? Number(v) : d);
/** Muestras nuevas que se producen por día en total; es lo que acota el gasto de quien no paga. */
export const sampleDailyCap = () => int(process.env.SAMPLE_DAILY_CAP, 10);
/** Cuántos proxies propios hay delante. Con 0 se ignora X-Forwarded-For, que cualquiera puede inventar. */
export const proxyHops = () => int(process.env.TRUST_PROXY_HOPS, 0);

/** Qué funciones están encendidas y, si no, por qué. Lo usan las páginas y `ops status`. */
export function switches() {
  const c = config();
  const mail = mailDryRun() ? null
    : !c.mail.resendKey ? 'RESEND_API_KEY is not set' : !c.mail.from ? 'MAIL_FROM is not set' : null;
  const pay = !c.stripe.secretKey ? 'STRIPE_SECRET_KEY is not set'
    : !c.stripe.webhookSecret ? 'STRIPE_WEBHOOK_SECRET is not set (payments could not be confirmed)' : null;
  // Sin el revisor de Claude solo quedan listas de palabras, y se les escapan afirmaciones de salud: no se vende así por defecto.
  const judge = isProd() && !c.anthropic.apiKey && process.env.ALLOW_WITHOUT_JUDGE !== 'true' ? 'ANTHROPIC_API_KEY is not set: ads would go out without the claim reviewer' : null;
  const studio = isProd() ? kvGet('studio') : null; // lo escribe checkStudio al arrancar y cada hora
  const make = judge || (studio?.ok === false ? `ads cannot be drawn: ${studio.error}` : null);
  return {
    mail: { on: !mail, reason: mail || (mailDryRun() ? 'dry run: written to DATA_DIR/outbox, nothing is sent' : null) },
    payments: { on: !pay && !make, reason: pay || make, keys: !pay },
    samples: { on: !mail && !make, reason: mail ? `needs email: ${mail}` : make },
  };
}
