// Utilidades de prueba: base en memoria, reloj fijo y red falsa que registra cada petición.
import { crearApp } from '../src/app.js';
import { despachar } from '../src/nucleo/http.js';

export const ENV = {
  URL_PUBLICA: 'https://app.example.com', SECRETO_APP: 'x'.repeat(40), CRON_SECRET: 'cron', OPERADOR_TOKEN: 'operador',
  TREG_TOKEN: 'prueba', RESEND_API_KEY: 're_prueba', RESEND_WEBHOOK_SECRET: 'whsec_' + Buffer.from('secreto').toString('base64'),
  CORREO_SERVICIO: 'Desk <hello@example.com>', CORREO_VENTAS: 'Sam <sam@out.example.com>',
  STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_stripe', DIRECCION_POSTAL: '1 Main St, Tampa, FL 33602', RAZON_SOCIAL: 'Example LLC',
};

/** Buzón de ventas falso: cada envío pasa por la red falsa como "POST buzon.prueba/enviar". */
export const buzonDePrueba = (fetch) => ({
  async enviar({ de, para, asunto, texto, cabeceras, idem }) {
    const r = await fetch('https://buzon.prueba/enviar', { method: 'POST', headers: { 'Idempotency-Key': idem }, body: JSON.stringify({ from: de, to: [para], subject: asunto, text: texto, headers: cabeceras }) });
    if (!r.ok) throw Object.assign(new Error(`SMTP ${r.status}`), r.status === 550 ? { rebote: true } : r.status < 500 ? { definitivo: true } : { noSalio: true });
    return { simulado: false, id: (await r.json()).id };
  },
  leer: async () => ({ posicion: { validez: '1', uid: 0 }, mensajes: [] }),
});

/** respuestas: { 'agentline.agents.create': (peticion) => ({ estado, json, coste, cabeceras }) }. La clave es la herramienta de treg o "METODO host/ruta". */
export async function montar({ respuestas = {}, env = {}, fecha = '2026-12-28T18:00:00Z', claude, buzon } = {}) {
  const peticiones = [];
  let reloj = new Date(fecha);
  const fetch = async (url, o = {}) => {
    const u = new URL(url);
    const herramienta = u.hostname === 'treg.to' && u.pathname.startsWith('/call/') ? u.pathname.slice(6) : `${o.method ?? 'GET'} ${u.hostname}${u.pathname}`;
    let cuerpo = o.body; try { cuerpo = JSON.parse(o.body); } catch { /* formulario o vacío */ }
    const p = { herramienta, metodo: o.method ?? 'GET', url: u, query: Object.fromEntries(u.searchParams), cabeceras: o.headers ?? {}, cuerpo };
    peticiones.push(p);
    const f = respuestas[herramienta];
    if (!f) throw new Error(`Petición no prevista en la prueba: ${herramienta}`);
    const r = typeof f === 'function' ? await f(p) : f;
    return new Response(r.texto ?? JSON.stringify(r.json ?? {}), { status: r.estado ?? 200, headers: {
      'content-type': 'application/json', 'x-treg-cost-micro': String(Math.round((r.coste ?? 0) * 1e6)), 'x-treg-call-id': `c${peticiones.length}`, ...(r.cabeceras ?? {}) } });
  };
  const ctx = await crearApp({ env: { ...ENV, ...env }, fetch, buzon: buzon ?? buzonDePrueba(fetch), ahora: () => new Date(reloj), claude });
  return {
    ctx, peticiones, respuestas,
    avanzar: (min) => { reloj = new Date(reloj.getTime() + min * 60000); },
    pedir: (metodo, url, { cabeceras = {}, cuerpo } = {}) => despachar(ctx, { metodo, url, cabeceras,
      crudo: Buffer.from(cuerpo === undefined ? '' : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)), ip: '203.0.113.9' }),
    cerrar: () => ctx.db.cerrar(),
  };
}
