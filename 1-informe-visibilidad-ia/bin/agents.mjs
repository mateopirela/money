// Estado de los agentes y del embudo. Solo lee.
import { createContext } from '../src/ops/context.mjs';
import { funnel } from '../src/acquire/outreach.mjs';
import { getSetting } from '../src/acquire/util.mjs';
import { TASKS } from '../src/ops/scheduler.mjs';
import { all } from '../src/db.mjs';

const ctx = createContext();
console.log('Última vuelta de cada tarea');
for (const t of TASKS) console.log(`  ${t.name.padEnd(10)} ${getSetting(ctx, `task.${t.name}`) || 'nunca'}`);
console.log('\nTrabajos', all(ctx.db, 'SELECT type, status, COUNT(*) AS n FROM jobs GROUP BY type, status').map((r) => `${r.type} ${r.status}: ${r.n}`));
console.log('\nEmbudo', JSON.stringify(funnel(ctx), null, 2));
console.log(`\nGasto en treg: $${ctx.treg.spentUsd().toFixed(3)}; queda $${ctx.treg.remainingUsd().toFixed(2)} del presupuesto`);
