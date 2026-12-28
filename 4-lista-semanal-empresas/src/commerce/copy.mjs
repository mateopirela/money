// Correos a clientes. En inglés, cortos y sin adornos.
import { esc } from '../core/util.mjs';
import { brand, weekLabel, safeHref } from '../growth/shared.mjs';

const top = (issue, n) => [...issue.items].sort((a, b) => b.score - a.score).slice(0, n);

export function listEmail(ctx, n, issue, url, { welcome = false } = {}) {
  const list = n.name.toLowerCase().replace('revops and crm', 'RevOps and CRM');
  const rows = issue?.items?.length ? top(issue, 5) : [];
  const count = issue?.items?.length ?? 0;
  const html = [], text = [];
  const p = (s) => { html.push(`<p>${esc(s)}</p>`); text.push(s); };
  if (welcome) p(`Thanks for subscribing. You get a new ${list} list every week.`);
  if (rows.length) {
    p(`Week of ${weekLabel(issue.week)}: ${count} ${count === 1 ? 'company' : 'companies'}. ${rows.length < count ? `Top ${rows.length}:` : 'Here they are:'}`);
    html.push('<ol>');
    for (const r of rows) {
      const href = safeHref(r.url), role = href ? `<a href="${esc(href)}">${esc(r.role)}</a>` : esc(r.role);
      html.push(`<li><b>${esc(r.company)}</b>: ${role}<br>${esc(r.why)}</li>`);
      text.push(`- ${r.company}: ${r.role}\n  ${r.why ?? ''}`);
    }
    html.push('</ol>');
  } else p('Your first list arrives with the next weekly issue.');
  html.push(`<p><a href="${esc(url)}">${rows.length ? 'Open the full list' : 'Open your page'}</a></p>`);
  text.push(`${rows.length ? 'Full list' : 'Your page'}: ${url}`);
  p('This link is private to you. Use it to manage billing, cancel, or ask for your money back in the first 14 days.');
  return { subject: welcome ? `Your ${list} list` : `${count} companies: ${list}, week of ${weekLabel(issue.week)}`, html: html.join('\n'), text: text.join('\n\n') };
}

// `why`: 'seats' (se ocupó la última plaza) o 'duplicate' (ya estaba suscrito).
export function refundedEmail(ctx, n, why) {
  const lines = [
    why === 'duplicate' ? `You already have a subscription to the ${n.name} list, so we did not start a second one.` : `The last seat for the ${n.name} list was taken before your payment went through.`,
    'We canceled this new subscription and refunded the full amount. Your bank may take 5 to 10 days to show it.',
    why === 'duplicate' ? 'Your existing subscription has not changed.' : 'You will not be charged again. Sorry about that.', brand(ctx),
  ];
  return { subject: 'Your payment was refunded', html: lines.map((l) => `<p>${esc(l)}</p>`).join('\n'), text: lines.join('\n\n') };
}
