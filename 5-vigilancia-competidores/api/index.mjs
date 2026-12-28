// Función única de Vercel. vercel.json le manda todas las rutas que no son archivos de public/.
import { createContext } from '../src/core/context.mjs';
import { handleRequest } from '../src/web/app.mjs';

let ready;
export default {
  async fetch(request) {
    ready ??= createContext().catch((e) => { ready = undefined; throw e; });
    const base = await ready;
    // Mismo gancho que usa waitUntil() de @vercel/functions, sin añadir la dependencia.
    const vercel = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
    const headers = new Headers(request.headers);
    headers.set('x-client-ip', request.headers.get('x-real-ip') || 'unknown'); // la pone Vercel, no el visitante
    return handleRequest({ ...base, waitUntil: (p) => vercel?.waitUntil?.(p) }, new Request(request, { headers }));
  },
};
