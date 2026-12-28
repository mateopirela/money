// Plazas y cerrojos sobre store.create(), la única operación atómica del almacén.
// Una plaza libre se gana con create(). Cualquier cambio de una plaza existente se hace con su cerrojo.
import { newId } from '../core/util.mjs';
import { sleep } from './stripe.mjs';

const LEASE_MS = 5 * 60e3;   // más que la suma de esperas de red de una operación completa

export async function withLock(ctx, name, fn, tries = 20) {
  const id = `lock:${name}`, nonce = newId(), { store } = ctx;
  for (let i = 0; i < tries; i++) {
    if (await store.create('flags', id, { nonce, at: ctx.now().toISOString() })) {
      try { return await fn(); } finally {
        try { if ((await store.get('flags', id))?.nonce === nonce) await store.del('flags', id); } catch { /* caduca solo */ }
      }
    }
    // Un proceso que murió deja el cerrojo puesto. Solo uno puede retirarlo: el que gana la marca de ese nonce.
    const cur = await store.get('flags', id);
    const age = cur ? ctx.now() - new Date(cur.at) : 0;
    if (cur && age > LEASE_MS && await store.create('flags', `${id}:stale:${cur.nonce}:${Math.floor(age / LEASE_MS)}`, { at: ctx.now().toISOString() })) {
      if ((await store.get('flags', id))?.nonce === cur.nonce) await store.del('flags', id);
      continue;
    }
    if (i < tries - 1) await sleep(ctx, 250);
  }
  throw new Error('lock busy');
}

const seatId = (n, no) => `${n.id}:${no}`;
const numbers = (n) => Array.from({ length: n.seats }, (_, i) => i + 1);

export async function freeSeats(ctx, n) {
  let free = 0;
  for (const no of numbers(n)) if (!(await ctx.store.get('seats', seatId(n, no)))) free++;
  return free;
}

// Plaza para una suscripción pagada: la que ya tenga o una libre. null = no quedan.
export async function takeSeat(ctx, n, { subId, sessionId }) {
  for (const no of numbers(n)) if ((await ctx.store.get('seats', seatId(n, no)))?.subId === subId) return no;
  for (const no of numbers(n)) if (await ctx.store.create('seats', seatId(n, no), { subId, sessionId, at: ctx.now().toISOString() })) return no;
  return null;
}

export async function releaseSeat(ctx, nicheId, no, subId) {
  if (!no) return;
  const id = `${nicheId}:${no}`;
  await withLock(ctx, `seat:${id}`, async () => {
    if ((await ctx.store.get('seats', id))?.subId === subId) await ctx.store.del('seats', id);
  });
}
