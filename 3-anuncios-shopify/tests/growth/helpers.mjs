import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function fresh(env = {}) {
  for (const k of ['OUTREACH_ENABLED', 'OUTREACH_SMTP_URL', 'OUTREACH_FROM', 'OUTREACH_DAILY_MAX', 'OUTREACH_IMAP_URL', 'BUSINESS_NAME', 'POSTAL_ADDRESS', 'RESEND_API_KEY', 'MAIL_FROM', 'MAIL_DRY_RUN']) delete process.env[k];
  Object.assign(process.env, { DATA_DIR: mkdtempSync(join(tmpdir(), 'growth-')), PUBLIC_URL: 'https://ads.example.com', APP_SECRET: 'x'.repeat(40) }, env);
}
export const READY = { OUTREACH_ENABLED: 'true', OUTREACH_SMTP_URL: 'smtps://hello%40ourfirm.example:pw@mail.ourfirm.example', OUTREACH_FROM: 'hello@ourfirm.example',
  BUSINESS_NAME: 'Our Firm LLC', POSTAL_ADDRESS: '100 Main St, Suite 5, Austin, TX 78701' };
// miércoles 13:00 en Nueva York
export const OPEN = Date.parse('2027-01-13T18:00:00Z');
export const DAY = 86400e3;

export const ad = (i, o = {}) => ({ ad_archive_id: `a${i}`, page_id: `p${i}`, page_name: `Shop ${i}`, page_likes: 5000, is_active: true, display_format: 'image', images: ['x'], cards: [],
  start_date: new Date(OPEN - 90 * DAY).toISOString(), link_url: `https://shop${i}.com/products/chew`, title: '', body: `Dog chews number ${i} for daily use`, ...o });
/** Sin red: cualquier fetch que no esté previsto es un fallo de la prueba. */
globalThis.fetch = async (u) => { throw new Error(`unexpected network: ${u}`); };
export const req = (method, headers = {}, body = '') => Object.assign((async function* gen() { if (body) yield Buffer.from(body); })(), { method, headers: { 'user-agent': 'Mozilla/5.0 test', host: 'ads.example.com', ...headers }, socket: { remoteAddress: '1.2.3.4' } });
export const u = (p) => new URL(p, 'https://ads.example.com');
