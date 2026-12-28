// Comprueba la configuración sin gastar ni enviar nada. Con --stripe-webhook crea el aviso de pagos en Stripe.
import { createContext, missing } from '../src/ops/context.mjs';
import { WEBHOOK_EVENTS, STRIPE_VERSION } from '../src/web/stripe.mjs';

const ctx = createContext();
const c = ctx.config;
if (process.argv.includes('--stripe-webhook')) {
  const url = `${c.baseUrl}/webhooks/stripe`;
  const list = await ctx.stripe.request('GET', '/v1/webhook_endpoints', { limit: 100 });
  if (list.data.some((w) => w.url === url)) console.log(`Ya existe un aviso para ${url}. Su secreto está en el panel de Stripe.`);
  else {
    const w = await ctx.stripe.request('POST', '/v1/webhook_endpoints', { url, enabled_events: WEBHOOK_EVENTS, api_version: STRIPE_VERSION });
    console.log(`Creado. Guarda esto como STRIPE_WEBHOOK_SECRET:\n${w.secret}`);
  }
  process.exit(0);
}
const gaps = missing(c);
for (const g of gaps) console.log(`FALTA  ${g.name.padEnd(28)} ${g.part}: ${g.why}`);
const check = async (name, on, fn) => {
  if (!on) return;
  try { console.log(`BIEN   ${name.padEnd(28)} ${await fn()}`); } catch (err) { console.log(`FALLA  ${name.padEnd(28)} ${err.code || err.message}`); process.exitCode = 1; }
};
await check('treg', c.treg.token || c.treg.viaProxy, async () => `saldo $${(await ctx.treg.balanceUsd()).toFixed(3)}`);
await check('Stripe', c.stripe.secretKey, async () => { await ctx.stripe.request('GET', '/v1/balance'); return c.stripe.secretKey.includes('_test_') ? 'modo de prueba' : 'modo real'; });
await check('Correo entrante', c.mail.imapUrl && ctx.mailer, async () => `${(await ctx.mailer.fetchNew()).length} mensajes sin leer`);
console.log(gaps.some((g) => g.part !== 'opcional') ? '\nHay partes apagadas hasta completar lo que falta.' : '\nTodo listo.');
