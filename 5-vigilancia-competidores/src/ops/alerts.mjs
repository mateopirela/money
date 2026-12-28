// Alertas sin repetir. Solo las que nadie más puede resolver (saldo, cuenta suspendida, legal,
// dinero que devolver) llegan al dueño, juntas y como mucho en un correo al día.
import { esc } from '../core/util.mjs';
import { calendarDays, dayKey, listAll, safeError } from './common.mjs';
import { sendEmail } from './email.mjs';

const REMIND_DAYS = 3;

/** `message` va en inglés o español, pero nunca con datos personales: se ve en `status` y en el registro. */
export async function raiseAlert(ctx, { id, kind, message, needsOwner = false, data = {} }) {
  const at = ctx.now().toISOString();
  const doc = await ctx.store.update('alerts', id, (cur) => {
    const open = cur?.status === 'open';
    return {
      kind, message, needsOwner, data, status: 'open',
      firstAt: open ? cur.firstAt : at, lastAt: at,
      count: open ? cur.count + 1 : 1,
      notifiedAt: open ? cur.notifiedAt || null : null,
    };
  });
  if (doc.count === 1) ctx.log('alert', { alertId: id, kind, needsOwner });
  return doc;
}

export async function resolveAlert(ctx, id) {
  const cur = await ctx.store.get('alerts', id);
  if (cur?.status !== 'open') return;
  await ctx.store.update('alerts', id, (d) => (d ? { ...d, status: 'resolved', resolvedAt: ctx.now().toISOString() } : null));
}

/** Un correo al día como máximo, y solo si hay algo nuevo o algo que sigue abierto tras 3 días. */
export async function sendOwnerDigest(ctx) {
  const open = (await listAll(ctx, 'alerts', { status: 'open' })).filter((a) => a.needsOwner);
  const due = open.filter((a) => !a.notifiedAt || calendarDays(a.notifiedAt, ctx.now()) >= REMIND_DAYS);
  if (!due.length) return { status: 'nothing' };
  if (!ctx.config.email.ownerAlert) return { status: 'no_owner_address', pending: due.length };

  const blocks = [];
  for (const a of due) {
    // El texto original solo viaja al buzón del dueño; la alerta guarda la referencia.
    const src = a.data?.inboundId ? await ctx.store.get('inbound', a.data.inboundId) : null;
    blocks.push({ msg: a.message, since: a.firstAt.slice(0, 10), quote: src?.text ? `From: ${src.from}\nSubject: ${src.subject || ''}\n\n${src.text.slice(0, 1500)}` : '' });
  }
  const text = `These items need you. Everything else is running on its own.\n\n${blocks
    .map((b) => `- ${b.msg} (since ${b.since})${b.quote ? `\n\n${b.quote.replace(/^/gm, '> ')}\n` : ''}`).join('\n')}\n`;
  const html = `<p>These items need you. Everything else is running on its own.</p><ul>${blocks
    .map((b) => `<li>${esc(b.msg)} (since ${b.since})${b.quote ? `<pre style="white-space:pre-wrap">${esc(b.quote)}</pre>` : ''}</li>`).join('')}</ul>`;
  let r;
  try {
    r = await sendEmail(ctx, {
      key: `owner-digest:${dayKey(ctx.now())}`, to: ctx.config.email.ownerAlert, kind: 'transactional',
      subject: `${ctx.config.brand}: ${due.length === 1 ? '1 item needs' : `${due.length} items need`} you`, text, html,
    });
  } catch (e) { r = { status: 'failed', reason: safeError(e) }; }
  if (r.status === 'sent') {
    for (const a of due) {
      // Un aviso puntual queda entregado; uno de estado (saldo, cuenta) sigue abierto hasta que se arregle.
      await ctx.store.update('alerts', a.id, (d) => (d ? {
        ...d, notifiedAt: ctx.now().toISOString(), ...(d.data?.handOver ? { status: 'resolved', resolvedAt: ctx.now().toISOString() } : {}),
      } : null));
    }
  }
  return { status: r.status, items: due.length };
}
