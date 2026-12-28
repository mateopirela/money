import { createContext, missing } from '../src/ops/context.mjs';
import { startScheduler } from '../src/ops/scheduler.mjs';
import { createApp } from '../src/web/server.mjs';

const ctx = createContext();
const gaps = missing(ctx.config);
for (const g of gaps) ctx.log(`falta ${g.name} (${g.part})`);
const fatal = gaps.filter((g) => g.part === 'web');
if (fatal.length && process.env.NODE_ENV === 'production') {
  console.error('No se puede arrancar en producción sin BASE_URL https y ENCRYPTION_KEY.');
  process.exit(1);
}
const server = createApp(ctx);
server.listen(ctx.config.port, () => ctx.log(`web en el puerto ${ctx.config.port}`));
const stop = startScheduler(ctx);

for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  stop();
  server.close(() => { ctx.db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 10_000).unref();
});
