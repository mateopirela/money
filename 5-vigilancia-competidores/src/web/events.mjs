import { newId } from '../core/util.mjs';

/** Deja constancia de un hecho de negocio. Con `id` fijo, repetirlo no lo duplica. Nunca rompe el flujo. */
export async function track(ctx, type, { id = newId('evt'), customerId, channel, data = {} } = {}) {
  try {
    return await ctx.store.insert('events', id, {
      type, at: ctx.now().toISOString(), ...(customerId ? { customerId } : {}), ...(channel ? { channel } : {}), data,
    });
  } catch {
    ctx.log('event.error', { type });
    return false;
  }
}
