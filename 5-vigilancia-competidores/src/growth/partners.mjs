// Socios. El código solo atribuye altas; el precio de $149 lo dan únicamente los códigos de config.partnerCodes.
// La comisión es una propuesta: aquí no se calcula ni se paga nada (payouts: 'manual_off').
import { randomBytes } from 'node:crypto';
import { isEmail, normDomain, normEmail, sha } from '../core/util.mjs';
import { call, listAll } from './deps.mjs';

export const COMMISSION_PROPOSAL_PCT = 20;

/** ¿Este código da el precio de $149? Misma regla que el alta. */
export const bundleCode = (ctx, code) => {
  const c = String(code || '').trim().toLowerCase();
  return c ? ctx.config.partnerCodes.find((p) => p.toLowerCase() === c) || null : null;
};
export const partnerLink = (ctx, code) => `${ctx.config.baseUrl}/?${new URLSearchParams({ src: 'partner', ref: code })}#start`;

/** Crea el código. Si el correo ya tenía uno se le manda allí: la pantalla no revela códigos ajenos. */
export async function createPartner(ctx, { email, site }) {
  const mail = normEmail(email); const domain = normDomain(site);
  const errors = {};
  if (!isEmail(mail)) errors.email = 'Enter a valid email address.';
  if (!domain) errors.site = 'Enter your website, like youragency.com.';
  if (Object.keys(errors).length) return { errors };
  const code = `p-${randomBytes(5).toString('hex')}`;
  if (await ctx.store.insert('partnerEmails', sha(mail), { code })) {
    await ctx.store.insert('partners', code, { code, email: mail, site: domain, createdAt: ctx.now().toISOString(), commissionProposalPct: COMMISSION_PROPOSAL_PCT, payouts: 'manual_off' });
    return { code, link: partnerLink(ctx, code) };
  }
  const { code: old } = await ctx.store.get('partnerEmails', sha(mail));
  const link = partnerLink(ctx, old);
  await call(ctx, 'sendEmail', {
    key: `partner-code:${old}:${ctx.now().toISOString().slice(0, 7)}`, to: mail, kind: 'transactional', subject: 'Your partner link',
    text: `Here is your ${ctx.config.brand} partner link:\n\n${link}\n`, html: `<p>Here is your partner link:</p><p><a href="${link.replaceAll('&', '&amp;')}">${link.replaceAll('&', '&amp;')}</a></p>`,
  });
  return { existing: true };
}

/** Altas y pagos por código de socio, para cuando el dueño decida pagar. Sin datos personales. */
export async function partnerReport(ctx) {
  const by = new Map((await listAll(ctx, 'partners')).map((p) => [p.code, { code: p.code, site: p.site, payouts: p.payouts, signups: 0, paying: 0 }]));
  for (const c of await listAll(ctx, 'customers')) {
    const row = c.source?.channel === 'partner' && by.get(c.source.ref);
    if (!row) continue;
    row.signups += 1;
    if (c.status === 'active') row.paying += 1;
  }
  return [...by.values()];
}
