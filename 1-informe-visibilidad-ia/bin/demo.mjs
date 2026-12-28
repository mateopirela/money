// Abre la web con datos inventados y los agentes ya trabajando, sin gastar ni enviar nada.
import { createWorld } from '../src/ops/demo.mjs';
import { tick } from '../src/ops/scheduler.mjs';
import { createApp } from '../src/web/server.mjs';
import { get } from '../src/db.mjs';
import { APP, handleStripeEvent } from '../src/web/fulfill.mjs';

const port = Number(process.env.PORT || 8080), base = `http://localhost:${port}`;
const w = createWorld({ baseUrl: base });
const { ctx, sent } = w;
const run = async (n) => { for (let i = 0; i < n; i++) { await tick(ctx); w.advance(0.25); } };
await run(10);
// En local BASE_URL no es https y el guardián no deja escribir a nadie: se simula la compra directamente.
const b = get(ctx.db, 'SELECT * FROM businesses ORDER BY id LIMIT 1');
await handleStripeEvent(ctx, { id: 'evt_demo', type: 'checkout.session.completed', created: 1, data: { object: { id: 'cs_demo', payment_status: 'paid', amount_total: 39900, currency: 'usd', customer: 'cus_demo', subscription: 'sub_demo', invoice: 'in_demo', customer_details: { email: `office@${b.domain}`, name: 'Example' }, metadata: { app: APP, plan: 'monthly', name: b.name, city: b.city, state: b.state, website: b.website, vertical: b.vertical } } } });
await run(4);
createApp(ctx).listen(port, () => {
  const report = get(ctx.db, "SELECT token FROM reports WHERE kind<>'sample' ORDER BY id DESC LIMIT 1"), customer = get(ctx.db, "SELECT access_token FROM customers WHERE plan='monthly'");
  console.log(`Datos inventados. Nada se cobra ni se envía.\n\nWeb          ${base}/\nCiudad       ${base}/cities/dental-implants-tampa-fl\nInforme      ${base}/r/${report?.token}\nCuenta       ${base}/account/${customer?.access_token}\nCorreos simulados: ${sent.length}`);
});
