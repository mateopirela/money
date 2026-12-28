// Una fila por problema. Repetirse no crea otra: sube el contador si vuelve después de resolverse.
import { nuevoId } from '../nucleo/util.js';

/** Devuelve { nueva: true } si acaba de abrirse o de volver a abrirse. */
export async function abrirAlerta(ctx, { clave, tipo, gravedad = 'aviso', mensaje, detalle = {}, necesitaDueno = false }) {
  const ahora = ctx.ahora();
  const datos = [clave, mensaje, JSON.stringify(detalle), gravedad, necesitaDueno, ahora];
  const creada = await ctx.db.una(
    `insert into alertas (id, clave, mensaje, detalle, gravedad, necesita_dueno, primera, ultima, tipo)
     values ($7,$1,$2,$3,$4,$5,$6,$6,$8) on conflict (clave) do nothing returning id`, [...datos, nuevoId('ale'), tipo]);
  if (creada) return { nueva: true, id: creada.id };
  const reabierta = await ctx.db.una(
    `update alertas set mensaje=$2, detalle=$3, gravedad=$4, necesita_dueno=$5, primera=$6, ultima=$6,
       estado='abierta', veces=veces+1, resuelta=null, nota=null, avisada=null
     where clave=$1 and estado='resuelta' returning id`, datos);
  if (reabierta) return { nueva: true, id: reabierta.id };
  const f = await ctx.db.una(
    `update alertas set mensaje=$2, detalle=$3, gravedad=$4, necesita_dueno=$5, ultima=$6 where clave=$1 returning id`, datos);
  return { nueva: false, id: f.id };
}

// Cierra las de un tipo que ya no se observan.
export async function resolverAusentes(ctx, tipo, clavesPresentes) {
  const f = await ctx.db.filas(
    `update alertas set estado='resuelta', resuelta=$1 where tipo=$2 and estado <> 'resuelta' and not (clave = any($3)) returning clave`,
    [ctx.ahora(), tipo, clavesPresentes]);
  return f.map((x) => x.clave);
}
