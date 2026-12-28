// Captador: alta con doble confirmación, baja, muestra y resumen semanal.
import { sign, verify, sha, newId, normEmail, niches } from '../core/util.mjs';
import { DAY, allow, aggregate, brand, commerce, count, cleanSource, currentIssue, esc, findNiche, hostOf, keyOf,  mailer, pipeline, plural, safeHref, siteUrl, spread, weekLabel } from './shared.mjs';
import { copyFor } from './copy.mjs';

const HOUR = 36e5;
export const CONFIRM_DAYS = 7;
// Cortacircuitos de correo, no límite por persona: ese va por visitante en la web y por destinatario aquí, y se mira
// antes. Altas y retiradas tienen cada una el suyo, y es alto para que unos pocos no lo llenen.
const MAILS_PER_HOUR = 300;

const P = 'margin:0 0 16px;font:16px/1.5 Arial,sans-serif;color:#10242b';
const button = (href, label) => `<p style="margin:0 0 24px"><a href="${esc(href)}" style="display:inline-block;background:#d3260f;color:#fff;font:bold 16px Arial,sans-serif;padding:12px 20px;border-radius:4px;text-decoration:none">${esc(label)}</a></p>`;
const wrap = (inner) => `<div style="max-width:600px;margin:0 auto;padding:24px">${inner}</div>`;

// Un correo como lista de bloques, para que la versión de texto y la HTML digan lo mismo.
function render(blocks) {
  const html = [], text = [];
  for (const b of blocks) {
    if (typeof b === 'string') { html.push(`<p style="${P}">${esc(b)}</p>`); text.push(b); }
    else if (b.href) { html.push(button(b.href, b.label)); text.push(`${b.label}: ${b.href}`); }
    else if (b.row) {
      const s = b.row, link = safeHref(s.url);
      const role = link ? `<a href="${esc(link)}" style="color:#10242b">${esc(s.role)}</a>` : esc(s.role);
      html.push(`<div style="border-top:1px solid #b9c9ce;padding:14px 0;font:15px/1.5 Arial,sans-serif;color:#10242b"><strong style="font-size:17px">${esc(s.company)}</strong><br>${role}${s.location ? `, ${esc(s.location)}` : ''}<br>${esc(s.why)}<br><strong>Who to look for:</strong> ${esc(s.lookFor)}</div>`);
      text.push(`${s.company}\n${s.role}${s.location ? `, ${s.location}` : ''}\n${s.why}\nWho to look for: ${s.lookFor}${link ? `\n${link}` : ''}`);
    }
  }
  return { html: wrap(html.join('')), text: text.join('\n\n') };
}

// «unknown»: pudo salir. En un alta basta con pedir que miren el buzón; en los envíos periódicos se reintenta
// mientras la clave protege del duplicado y, cuando deja de hacerlo (skipped), se da por enviado.
async function send(ctx, msg, { periodic = false } = {}) {
  const r = await (await mailer(ctx))(ctx, msg);
  return { ok: r.ok === true || (r.reason === 'unknown' && (!periodic || r.skipped === true)), fresh: r.ok === true && !r.skipped };
}

const unsubLink = (ctx, lead) => `${siteUrl(ctx)}/unsubscribe?token=${sign(ctx.env.LSE_SECRET, 'unsub', { lead })}`;

// La respuesta es la misma para un correo nuevo, uno pendiente y uno ya apuntado; en los tres casos sale un correo.
export async function subscribe(ctx, { email, niche: nicheId, source } = {}) {
  const to = normEmail(email), n = findNiche(nicheId);
  if (!to) return { ok: false, error: 'email' };
  if (!n) return { ok: false, error: 'niche' };
  const id = sha(to), src = cleanSource(source);
  if (!await allow(ctx, `signup:${id}`, 3, DAY, newId())) return { ok: true };
  if (!await allow(ctx, 'signup-all', MAILS_PER_HOUR, HOUR, newId())) return { ok: false, error: 'busy' };

  const now = ctx.now(), old = await ctx.store.get('leads', id);
  if (old?.status === 'active' && old.niche === n.id) {
    const mail = render([`You already get the free ${n.name} email, so there is nothing to confirm. The next one goes out with the next weekly list.`, 'If you did not just fill in our form, you can ignore this.']);
    const { ok } = await send(ctx, { to, subject: `You're already on the ${n.name} list`, ...mail, key: `already:${id}:${newId()}`, unsubscribeUrl: unsubLink(ctx, id) });
    return ok ? { ok: true } : { ok: false, error: 'mail' };
  }

  // A quien se dio de baja se le pregunta de nuevo como mucho una vez al mes: cualquiera puede escribir su correo.
  if (old?.status === 'unsubscribed') {
    if (old.askedAt && now - new Date(old.askedAt) < 30 * DAY) return { ok: true };
    old.askedAt = now.toISOString();
  }

  // Un cambio de nicho queda en `pending` hasta confirmar; mientras, sigue valiendo lo que ya aceptó.
  const pending = { nonce: newId(), niche: n.id, source: src, at: now.toISOString() };
  const lead = old
    ? { ...old, pending }
    : { email: to, niche: n.id, status: 'pending', createdAt: now.toISOString(), confirmedAt: null, source: src, step: 0, pending };
  await ctx.store.put('leads', id, lead);
  if (!old) await count(ctx, 'lead', n.id, src);

  const token = sign(ctx.env.LSE_SECRET, 'confirm', { lead: id, nonce: pending.nonce }, now.getTime() + CONFIRM_DAYS * DAY);
  const mail = render([
    `Someone, hopefully you, asked for the free ${n.name} sample from ${brand(ctx)}: up to 10 companies from the current list, then 3 more each week.`,
    { href: `${siteUrl(ctx)}/confirm?token=${token}`, label: 'Confirm my email' },
    `The link works for ${CONFIRM_DAYS} days. If this wasn't you, do nothing and we won't write again.`,
  ]);
  const { ok } = await send(ctx, { to, subject: `Confirm your email for the ${n.name} sample`, ...mail, key: `confirm:${id}:${pending.nonce}`, unsubscribeUrl: null });
  return ok ? { ok: true } : { ok: false, error: 'mail' };
}

const readConfirm = async (ctx, token) => {
  const p = verify(ctx.env.LSE_SECRET, 'confirm', token, ctx.now().getTime());
  const lead = p?.lead ? await ctx.store.get('leads', p.lead) : null;
  return lead ? { id: p.lead, nonce: p.nonce, lead } : null;
};
export async function peekConfirm(ctx, token) {
  const c = await readConfirm(ctx, token);
  return c && (c.lead.pending?.nonce === c.nonce || (c.lead.status === 'active' && c.lead.nonce === c.nonce)) ? { ok: true, niche: c.lead.pending?.niche ?? c.lead.niche } : { ok: false };
}
export async function confirm(ctx, token) {
  const c = await readConfirm(ctx, token);
  if (!c) return { ok: false };
  const { id, nonce, lead } = c;
  // Segundo clic en el mismo botón.
  if (lead.status === 'active' && lead.nonce === nonce) return { ok: true, niche: lead.niche };
  // Un enlace anterior a la baja, o sustituido por otro más nuevo, ya no vale.
  if (lead.pending?.nonce !== nonce) return { ok: false };
  const { pending, askedAt, ...rest } = lead;
  await ctx.store.del('optouts', id);
  await ctx.store.put('leads', id, { ...rest, niche: pending.niche, source: pending.source, status: 'active', confirmedAt: ctx.now().toISOString(), nonce, step: 0, seen: [], lastWeek: null });
  await count(ctx, 'confirmed', pending.niche, pending.source);
  return { ok: true, niche: pending.niche };
}

export const peekUnsubscribe = (ctx, token) => ({ ok: Boolean(verify(ctx.env.LSE_SECRET, 'unsub', token, ctx.now().getTime())?.lead) });
export async function unsubscribe(ctx, token) {
  const id = verify(ctx.env.LSE_SECRET, 'unsub', token, ctx.now().getTime())?.lead;
  if (!id) return { ok: false };
  // Documento aparte: un envío en curso puede reescribir la ficha, pero no esto.
  await ctx.store.put('optouts', id, { at: ctx.now().toISOString() });
  const lead = await ctx.store.get('leads', id);
  if (lead) {
    const { pending, nonce, seen, ...rest } = lead;
    await ctx.store.put('leads', id, { ...rest, status: 'unsubscribed', unsubscribedAt: ctx.now().toISOString() });
  }
  return { ok: true };
}

const summary = (n, issue) => {
  const a = aggregate(issue), c = copyFor(n), top = a.tools[0];
  const bits = [`Week of ${weekLabel(issue.week)}: ${plural(a.companies, 'company', 'companies')} on the ${n.name} list.`];
  if (a.several) bits.push(`${a.several} had more than one related role open.`);
  if (top && top.n > 1) bits.push(`${top.name} was the tool named most, in ${top.n} of ${a.rows} postings.`);
  if (a.remote) bits.push(`${a.remote} of ${a.rows} ${c.noun} roles were remote.`);
  return bits.join(' ');
};

async function offer(ctx, n, buying) {
  if (buying) return [];
  const s = await (await commerce(ctx)).sellable(ctx, n.id);
  if (!s.ok) return [];
  return [
    `The full list is $${n.priceUsd} a month, cancel anytime, with a refund on request in the first 14 days. We sell it to ${n.seats} companies per niche and ${plural(s.seatsLeft, 'seat')} ${s.seatsLeft === 1 ? 'is' : 'are'} open.`,
    { href: `${siteUrl(ctx)}/n/${n.id}?utm_source=email`, label: 'See the full list' },
  ];
}

export async function runNurture(ctx) {
  if (!ctx.env.POSTAL_ADDRESS) { ctx.log('nurture: falta POSTAL_ADDRESS, no se envía nada'); return { sent: 0 }; }
  const { store } = ctx, now = ctx.now(), issues = new Map(), offers = new Map();
  for (const n of niches()) issues.set(n.id, await currentIssue(ctx, n.id));
  const buying = new Set((await store.list('subs')).filter((r) => r.data.status !== 'canceled').map((r) => `${r.data.niche}:${normEmail(r.data.email)}`));
  let sent = 0;

  for (const { id, data } of await store.list('leads')) {
    if (data.status === 'pending' && now - new Date(data.pending?.at ?? data.createdAt) > 30 * DAY) { await store.del('leads', id); continue; }
    if (data.status !== 'active') continue;
    // Se relee justo antes: la baja pudo llegar mientras se enviaba a los demás.
    const lead = await store.get('leads', id), n = lead && findNiche(lead.niche), issue = n && issues.get(n.id);
    if (lead?.status !== 'active' || !issue || await store.get('optouts', id)) continue;
    const first = lead.step === 0;
    if (!first && !(issue.week > lead.lastWeek)) continue;

    const seen = new Set(lead.seen ?? []);
    const rows = first ? spread(issue.items, 10) : spread(issue.items.filter((s) => !seen.has(keyOf(s))), 3);
    const isBuying = buying.has(`${n.id}:${lead.email}`);
    if (!isBuying && !offers.has(n.id)) offers.set(n.id, await offer(ctx, n, false));
    const blocks = [
      first ? `Here ${rows.length === 1 ? 'is 1 company' : `are ${rows.length} companies`} from the current ${n.name} list, taken from top to bottom rather than only the best ones. ${summary(n, issue)}` : summary(n, issue),
      ...(first || !rows.length ? [] : [`${rows.length === 1 ? 'One company' : `${rows.length} companies`} from this week's list that you haven't seen:`]),
      ...rows.map((row) => ({ row })),
      'There are no contact names here on purpose. "Who to look for" is the job title to search for at that company.',
      ...(isBuying ? [] : offers.get(n.id)),
    ];
    const subject = first ? `Your ${n.name} sample: ${plural(rows.length, 'company', 'companies')}` : `${n.name}: ${plural(aggregate(issue).companies, 'company', 'companies')} in the week of ${weekLabel(issue.week)}`;
    const key = first ? `sample:${id}:${lead.nonce}` : `digest:${id}:${issue.week}`;
    let r = { ok: false };
    try { r = await send(ctx, { to: lead.email, subject, ...render(blocks), key, unsubscribeUrl: unsubLink(ctx, id) }, { periodic: true }); }
    catch (e) { ctx.log(`nurture: un envío falló (${e.name})`); }
    if (!r.ok) continue;
    if (r.fresh) sent++;
    const fresh = await store.get('leads', id);
    if (fresh) await store.put('leads', id, { ...fresh, step: Math.max(fresh.step, 0) + 1, lastWeek: issue.week, ...(fresh.status === 'active' && { seen: [...seen, ...rows.map(keyOf)].slice(-200) }) });
  }
  // Marcas de límite caducadas.
  for (const r of await store.list('flags', { prefix: 'rl:' })) if (now - new Date(r.data.at) > 2 * DAY) await store.del('flags', r.id);
  return { sent };
}

// --- Empresas que piden no aparecer ---
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'mail.com', 'zoho.com', 'yandex.com', 'yandex.ru', 'fastmail.com', 'hey.com', 'tutanota.com', 'tuta.com', 'qq.com', '163.com', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'cox.net', 'mailinator.com']);

export async function removeCompany(ctx, { email, site } = {}) {
  const to = normEmail(email), host = hostOf(String(site ?? '').trim());
  if (!to) return { ok: false, error: 'email' };
  if (!host) return { ok: false, error: 'site' };
  const domain = to.split('@')[1];
  if (FREE_MAIL.has(domain)) return { ok: false, error: 'free-mail' };
  if (host !== domain && !host.endsWith(`.${domain}`)) return { ok: false, error: 'mismatch' };
  if (!await allow(ctx, `removal:${sha(to)}`, 3, DAY, newId())) return { ok: true };
  if (!await allow(ctx, 'removal-all', MAILS_PER_HOUR, HOUR, newId())) return { ok: false, error: 'busy' };
  const token = sign(ctx.env.LSE_SECRET, 'removal', { domain }, ctx.now().getTime() + CONFIRM_DAYS * DAY);
  const mail = render([
    `You asked ${brand(ctx)} to stop listing ${domain}. Confirm and we'll take it out of the current lists and leave it out of future ones.`,
    { href: `${siteUrl(ctx)}/remove?token=${token}`, label: `Remove ${domain}` },
    `The link works for ${CONFIRM_DAYS} days. If this wasn't you, do nothing.`,
  ]);
  const { ok } = await send(ctx, { to, subject: `Confirm removal of ${domain}`, ...mail, key: `removal:${newId()}`, unsubscribeUrl: null });
  return ok ? { ok: true } : { ok: false, error: 'mail' };
}
export const peekRemoval = (ctx, token) => {
  const p = verify(ctx.env.LSE_SECRET, 'removal', token, ctx.now().getTime());
  return p?.domain ? { ok: true, domain: p.domain } : { ok: false };
};
const plain = (v) => String(v ?? '').toLowerCase().replace(/[\s,.]+(inc|llc|ltd|corp|co)\.?$/, '').replace(/[^a-z0-9]/g, '').replace(/(inc|hq)$/, '');
export async function confirmRemoval(ctx, token) {
  const { ok, domain } = peekRemoval(ctx, token);
  if (!ok) return { ok: false };
  const at = ctx.now().toISOString();
  await ctx.store.put('suppressed', domain, { at });
  // Muchos tableros no tienen web guardada. Llamarse igual que el dominio no prueba nada (cualquiera registra
  // acme.io): esos no se retiran aquí, se apuntan para que el agente operador compruebe de quién es el dominio.
  const parts = domain.split('.');
  const label = plain(parts.at(/^(co|com|org|net|ac|gov)$/.test(parts.at(-2)) && parts.length > 2 ? -3 : -2));
  let matched = 0;
  const candidates = [];
  const p = await pipeline(ctx);
  const boards = p.loadBoards ? [...await p.loadBoards(ctx)] : (await ctx.store.list('boards')).map((r) => [r.id, r.data]);
  for (const [id, b] of boards) {
    const h = hostOf(b.site);
    if (h) { if (h === domain || h.endsWith(`.${domain}`)) { matched++; await ctx.store.put('suppressed', id, { at }); } }
    else if (label && (plain(b.slug) === label || plain(b.company) === label)) candidates.push(id);
  }
  // Sin coincidencia, la empresa puede figurar con otro nombre: también lo mira el agente operador.
  const review = candidates.length > 0 || !matched;
  if (review) await ctx.store.put('flags', `removal-check:${domain}`, { at, candidates });
  return { ok: true, domain, matched, review };
}
