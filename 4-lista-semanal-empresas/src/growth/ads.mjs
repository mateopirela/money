// Campaña de búsqueda para Google Ads Editor. Sale en pausa: gastar dinero lo activa el dueño de la cuenta.
import { niches } from '../core/util.mjs';
import { brand, currentIssue, siteUrl } from './shared.mjs';
import { copyFor } from './copy.mjs';
import { stopped } from './measure.mjs';

const COLS = ['Campaign', 'Campaign type', 'Campaign status', 'Budget', 'Budget type', 'Bid strategy type', 'Networks', 'Languages', 'Location', 'EU political ads', 'Ad group', 'Ad group status', 'Keyword', 'Criterion type', 'Status', 'Ad type', 'Final URL', 'Path 1', 'Path 2', ...Array.from({ length: 9 }, (_, i) => `Headline ${i + 1}`), ...Array.from({ length: 4 }, (_, i) => `Description ${i + 1}`)];
const NEGATIVE = ['jobs', 'job', 'salary', 'resume', 'careers', 'career', 'interview', 'internship', 'training', 'certification', 'course', 'jobs near me', 'work from home', 'free'];
const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function adsPlan(ctx) {
  const cap = Number(ctx.env.ADS_DAILY_CAP_USD || 5);
  if (!(cap > 0)) throw new Error('ADS_DAILY_CAP_USD debe ser un número mayor que 0');
  const campaign = `${brand(ctx)} search`, rows = [];
  const add = (r) => rows.push({ Campaign: campaign, ...r });
  add({ 'Campaign type': 'Search', 'Campaign status': 'Paused', Budget: cap.toFixed(2), 'Budget type': 'Daily', 'Bid strategy type': 'Maximize clicks', Networks: 'Google Search', Languages: 'en', 'EU political ads': "Doesn't have EU political ads" });
  add({ Location: 'United States' });
  for (const k of NEGATIVE) add({ Keyword: k, 'Criterion type': 'Campaign Negative Phrase' });

  for (const n of niches()) {
    // Sin datos publicados la página no tiene nada que enseñar: no se paga por mandar gente allí.
    if (await stopped(ctx, n.id) || !await currentIssue(ctx, n.id)) continue;
    const c = copyFor(n), group = { 'Ad group': n.name };
    add({ ...group, 'Ad group status': 'Enabled' });
    for (const k of c.keywords) for (const type of ['Exact', 'Phrase']) add({ ...group, Keyword: k, 'Criterion type': type, Status: 'Enabled' });
    const headlines = [...c.headlines, 'See 3 Companies Free', '10-Company Sample by Email', `$${n.priceUsd} a Month, Cancel Anytime`, `Only ${n.seats} Buyers per Niche`, '14-Day Refund', 'No Contact Data Included'];
    const descriptions = [
      'Companies hiring in the US for a relevant role. New list every week, from public boards.',
      'Each row: the company, the role, why it matters and which job title to look for.',
      'See this week\'s numbers and three sample companies before you give us an email address.',
      `Sold to ${n.seats} agencies per niche. Company and role only, no personal contacts.`,
    ];
    const long = [...headlines.filter((h) => h.length > 30), ...descriptions.filter((d) => d.length > 90)];
    if (long.length) throw new Error(`Texto de anuncio demasiado largo: ${long[0]}`);
    add({ ...group, 'Ad type': 'Responsive search ad', Status: 'Enabled', 'Final URL': `${siteUrl(ctx)}/n/${n.id}?utm_source=google&utm_medium=cpc&utm_campaign=search&utm_content=${n.id}`, 'Path 1': 'weekly-list', ...Object.fromEntries(headlines.map((h, i) => [`Headline ${i + 1}`, h])), ...Object.fromEntries(descriptions.map((d, i) => [`Description ${i + 1}`, d])) });
  }
  return { csv: `${[COLS, ...rows.map((r) => COLS.map((c) => r[c]))].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`, dailyCapUsd: cap };
}
