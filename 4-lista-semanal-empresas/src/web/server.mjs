// Servidor propio: la web y, una vez al día, el turno de los agentes en un proceso aparte.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openStore } from '../core/store.mjs';
import { makeServer } from './http.mjs';

const TURNO_UTC = 13 * 60 + 23; // minuto del día
const store = openStore();
const server = makeServer(store);
server.requestTimeout = 60_000;
server.listen(Number(process.env.PORT || 3000), () => console.log('lista: en marcha'));

let child = null;
/** Si el servidor estaba apagado a la hora del turno, o se reinició a medias, lo hace al volver: repetirlo no duplica nada. */
async function reloj() {
  const now = new Date(), day = now.toISOString().slice(0, 10);
  if (child || now.getUTCHours() * 60 + now.getUTCMinutes() < TURNO_UTC) return;
  const last = await store.get('flags', 'turno'), tries = last?.day === day ? last.tries : 0;
  if (tries >= 3 || (tries && last.done)) return;
  await store.put('flags', 'turno', { day, tries: tries + 1, done: false });
  child = spawn(process.execPath, ['--no-warnings', fileURLToPath(new URL('../cli.mjs', import.meta.url)), 'turno'], { stdio: 'inherit', timeout: 45 * 60_000 });
  child.on('exit', (code) => {
    console.log(`turno: terminó con código ${code}`); child = null;
    if (code === 0) store.put('flags', 'turno', { day, tries: tries + 1, done: true }).catch((e) => console.error(`turno: ${e.message}`));
  });
  child.on('error', (e) => { console.error(`turno: ${e.message}`); child = null; });
}
const tick = () => reloj().catch((e) => console.error(`reloj: ${e.message}`));
tick(); setInterval(tick, 5 * 60_000);

for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { child?.kill(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); });
