// Vigilante: convierte los avisos en un correo al dueño, vigila el saldo y guarda copias de la base.
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { all, get, logEvent } from '../db.mjs';
import { getSetting, setSetting, DAY } from '../acquire/util.mjs';

const TEXT = {
  'alert.balance': 'Queda poco saldo en treg. Cuando se acabe, se detienen las mediciones.',
  'alert.budget': 'Se alcanzó el presupuesto de treg configurado. La captación espera; los pedidos pagados tienen su propio margen.',
  'alert.legal': 'Alguien respondió con una amenaza legal o una queja seria. Ya se le dio de baja.',
  'alert.spam_complaint': 'Alguien marcó un correo como spam. Ya se le dio de baja.',
  'alert.dispute': 'Un cliente abrió una disputa del cobro. Stripe pide una respuesta con fecha límite.',
  'alert.order_failed': 'Un pedido no se pudo entregar. Se devuelve el dinero solo.',
  'alert.refund_retry': 'Una devolución no salió a la primera. Se está reintentando.',
  'alert.inbox': 'No se pudo leer o enviar correo.',
  'job.failed': 'Un trabajo agotó sus reintentos.',
  'outreach.paused': 'La captación por correo se puso en pausa sola.',
  'outreach.experiment': 'Terminó un lote de captación y ya hay decisión.',
};

export async function checkBalance(ctx) {
  const usd = await ctx.treg.balanceUsd();
  const low = usd < ctx.config.treg.lowBalance;
  if (low && !getSetting(ctx, 'watch.lowBalance')) logEvent(ctx, 'alert.balance', null, { usd });
  setSetting(ctx, 'watch.lowBalance', low);
  setSetting(ctx, 'watch.balanceUsd', usd);
  return usd;
}

/** Junta los avisos nuevos en un solo correo. Los datos personales no van en el aviso. */
export async function sendAlerts(ctx) {
  const since = getSetting(ctx, 'watch.lastEvent', 0);
  const rows = all(ctx.db, "SELECT * FROM events WHERE id>? AND (type LIKE 'alert.%' OR type IN ('job.failed','outreach.paused','outreach.experiment')) ORDER BY id LIMIT 200", since);
  if (!rows.length) return 0;
  const last = rows.at(-1).id;
  if (!ctx.mailer || !ctx.config.ownerEmail) {
    for (const r of rows) ctx.log(`AVISO ${r.type}`);
  } else {
    const types = [...new Set(rows.map((r) => r.type))];
    const text = types.map((t) => {
      const mine = rows.filter((r) => r.type === t);
      const reason = JSON.parse(mine.at(-1).data_json || '{}').reason;
      return `- ${TEXT[t] || t}${mine.length > 1 ? ` (${mine.length} veces)` : ''}${reason ? ` Motivo: ${reason}.` : ''}`;
    }).join('\n');
    await ctx.mailer.send({ from: ctx.config.mail.from, to: ctx.config.ownerEmail, subject: `Avisos: ${ctx.config.brand.name}`, text: `${text}\n`, headers: { 'Auto-Submitted': 'auto-generated' } });
  }
  setSetting(ctx, 'watch.lastEvent', last);
  return rows.length;
}

export function backup(ctx, keep = 7) {
  if (ctx.config.dbPath === ':memory:') return null;
  const dir = join(dirname(ctx.config.dbPath), 'copias');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${ctx.now().toISOString().slice(0, 10)}.sqlite`);
  if (!existsSync(file)) ctx.db.prepare('VACUUM INTO ?').run(file);
  const old = readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.sqlite$/.test(f)).sort().slice(0, -keep);
  for (const f of old) rmSync(join(dir, f));
  return file;
}

/** Los correos de quien no contestó no se guardan para siempre. */
export function forgetOldProspects(ctx) {
  const before = new Date(ctx.now() - 180 * DAY).toISOString();
  const rows = all(ctx.db, "SELECT id FROM prospects WHERE contact_email IS NOT NULL AND updated_at<? AND state IN ('exhausted','bounced','unsubscribed','not_interested','no_contact')", before);
  for (const { id } of rows) {
    ctx.db.prepare("UPDATE messages SET to_addr=CASE WHEN direction='out' THEN NULL ELSE to_addr END, from_addr=CASE WHEN direction='in' THEN NULL ELSE from_addr END, body_text=NULL, body_html=NULL WHERE prospect_id=?").run(id);
    ctx.db.prepare('UPDATE prospects SET contact_name=NULL, contact_title=NULL, contact_email=NULL WHERE id=?').run(id);
  }
  return rows.length;
}

export const health = (ctx) => ({
  failedJobs: Number(get(ctx.db, "SELECT COUNT(*) AS n FROM jobs WHERE status='failed'").n),
  balanceUsd: getSetting(ctx, 'watch.balanceUsd'),
});
