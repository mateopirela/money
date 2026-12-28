// Frenos compartidos. Se anota quién los puso: una alarma solo suelta los que puso ella.
export const FRENOS = ['freno_captacion', 'freno_altas', 'freno_general'];

export async function leerFrenos(ctx) {
  const r = {};
  for (const f of FRENOS) r[f] = { activo: (await ctx.ajuste(f, false)) === true, motivo: await ctx.ajuste(`motivo_${f}`) };
  return r;
}

export async function ponerFreno(ctx, nombre, activo, { por, motivo = '' }) {
  await ctx.fijarAjuste(nombre, activo);
  await ctx.fijarAjuste(`motivo_${nombre}`, { por, motivo, desde: ctx.ahora().toISOString() });
}

// Para las alarmas: no pisa un freno ya puesto por otro ni suelta el de otro.
export async function frenar(ctx, nombre, por, motivo) {
  if ((await ctx.ajuste(nombre, false)) === true) return false;
  await ponerFreno(ctx, nombre, true, { por, motivo });
  return true;
}
export async function soltar(ctx, nombre, por) {
  if ((await ctx.ajuste(nombre, false)) !== true || (await ctx.ajuste(`motivo_${nombre}`))?.por !== por) return false;
  await ponerFreno(ctx, nombre, false, { por, motivo: 'La causa desapareció' });
  return true;
}
