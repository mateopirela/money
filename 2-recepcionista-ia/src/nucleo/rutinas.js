// Reloj: un solo punto de entrada (/cron/tick) ejecuta lo que toque. Con bloqueo para no solaparse.
export async function tick(ctx, { solo = null, forzar = false } = {}) {
  const informe = {};
  for (const r of ctx.rutinas) {
    if (solo && r.nombre !== solo) continue;
    const ahora = ctx.ahora();
    await ctx.db.filas('insert into rutinas (nombre) values ($1) on conflict do nothing', [r.nombre]);
    const toma = await ctx.db.una(
      `update rutinas set ultima=$2, bloqueada_hasta=$3 where nombre=$1
       and (bloqueada_hasta is null or bloqueada_hasta < $2) and ($4 or ultima is null or ultima <= $5) returning nombre`,
      [r.nombre, ahora, new Date(ahora.getTime() + 10 * 60000), forzar, new Date(ahora.getTime() - r.cadaMin * 60000 + 30000)]);
    if (!toma) continue;
    try {
      informe[r.nombre] = (await r.ejecutar(ctx)) ?? 'ok';
      await ctx.db.filas('update rutinas set ultima_ok=$2, bloqueada_hasta=null, error=null, fallos_seguidos=0 where nombre=$1', [r.nombre, ahora]);
    } catch (e) {
      informe[r.nombre] = { error: e.message };
      await ctx.db.filas('update rutinas set bloqueada_hasta=null, error=$2, fallos_seguidos=fallos_seguidos+1 where nombre=$1', [r.nombre, String(e.message).slice(0, 500)]);
    }
  }
  return informe;
}
