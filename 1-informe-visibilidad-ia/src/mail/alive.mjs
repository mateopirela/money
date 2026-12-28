// ¿Se está leyendo el buzón? Sin leer las bajas no se escribe a nadie.
import { logEvent } from '../db.mjs';
import { getSetting, setSetting } from '../acquire/util.mjs';

const MAX_AGE_MS = 15 * 60_000;

export function inboxRead(ctx) {
  setSetting(ctx, 'inbox.lastRead', ctx.now().toISOString());
  setSetting(ctx, 'inbox.alerted', false);
}

export function inboxStale(ctx) {
  const last = getSetting(ctx, 'inbox.lastRead');
  return !ctx.config.mail.imapUrl || !last || ctx.now() - new Date(last) > MAX_AGE_MS;
}

/** Tras un fallo de lectura: un solo aviso por avería. */
export function inboxFailed(ctx, reason) {
  if (!inboxStale(ctx) || getSetting(ctx, 'inbox.alerted')) return;
  setSetting(ctx, 'inbox.alerted', true);
  logEvent(ctx, 'alert.inbox', null, { reason });
}
