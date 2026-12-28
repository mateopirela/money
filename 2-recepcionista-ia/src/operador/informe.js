// Un correo al día como mucho, solo con resultados y con lo que de verdad necesita al dueño.
const DIA = 86400000;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const con = (n) => (n > 0 ? `+${n}` : String(n));

function local(fecha, zona) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(fecha).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour), lunes: p.weekday === 'Mon' };
}

async function foto(ctx) {
  const f = await ctx.db.filas('select estado, count(*)::int as n from clientes group by estado');
  const n = (e) => f.find((x) => x.estado === e)?.n ?? 0;
  return { prueba: n('prueba'), activo: n('activo'), cancelado: n('cancelado') };
}

async function hechos(ctx, desde) {
  const uno = async (sql) => (await ctx.db.una(sql, [desde])).n;
  return {
    altas: await uno(`select count(*)::int as n from clientes where creado >= $1 and estado in ('prueba','activo')`),
    interesados: await uno(`select count(*)::int as n from leads where actualizado >= $1 and estado='interesado'`),
    llamadas: await uno('select count(*)::int as n from llamadas where creado >= $1 and cliente_id is not null'),
    citas: await uno(`select count(*)::int as n from citas where creado >= $1 and estado <> 'cancelada'`),
    gastoUsd: Number((await ctx.db.una('select coalesce(sum(micro_usd),0)::bigint as n from gasto where creado >= $1', [desde])).n) / 1e6,
  };
}

export async function informeDiario(ctx) {
  const para = ctx.config.correoDueno;
  if (!para) return { enviado: false, motivo: 'falta CORREO_DUENO' };
  const ahora = ctx.ahora();
  const hoy = local(ahora, await ctx.ajuste('zona_informe', 'America/Bogota'));
  if (hoy.hora < 8) return { enviado: false, motivo: 'aún no son las 8' };
  const clave = `informe:${hoy.dia}`;
  if (await ctx.db.una('select 1 as x from avisos where clave=$1', [clave])) return { enviado: false, motivo: 'ya salió hoy' };

  // Los resultados se miran una vez por la mañana. El resto del día solo sale algo si hace falta el dueño.
  const matinal = (await ctx.ajuste('informe_revisado')) !== hoy.dia;
  const pendientes = await ctx.db.filas(
    `select id, mensaje from alertas where necesita_dueno and estado <> 'resuelta' and (avisada is null or avisada < $1) order by primera limit 5`,
    [new Date(ahora.getTime() - 3 * DIA)]); // no se insiste a diario con lo mismo
  const semanal = matinal && hoy.lunes;
  const lineas = [];
  let f = null, asunto = 'Hace falta algo tuyo';
  if (matinal) {
    f = await foto(ctx);
    const previa = await ctx.ajuste(semanal ? 'informe_foto_semana' : 'informe_foto', { prueba: 0, activo: 0, cancelado: 0 });
    const h = await hechos(ctx, new Date(await ctx.ajuste(semanal ? 'informe_semana' : 'informe_hasta') ?? ahora.getTime() - (semanal ? 7 : 1) * DIA));
    const pagan = f.activo - previa.activo, bajas = f.cancelado - previa.cancelado;
    if (h.altas) lineas.push(`${plural(h.altas, 'cliente nuevo', 'clientes nuevos')} en prueba`);
    if (pagan) lineas.push(`Clientes de pago: ${f.activo} (${con(pagan)}), $${f.activo * ctx.config.precioMensualUsd} al mes`);
    if (bajas > 0) lineas.push(plural(bajas, 'baja', 'bajas'));
    if (h.interesados) lineas.push(plural(h.interesados, 'empresa interesada', 'empresas interesadas'));
    if (h.citas) lineas.push(plural(h.citas, 'cita conseguida', 'citas conseguidas') + ' para clientes');
    if (h.llamadas) lineas.push(plural(h.llamadas, 'llamada contestada', 'llamadas contestadas'));
    asunto = semanal ? 'Resumen de la semana' : 'Resultados de hoy';
    if (semanal) {
      if (!lineas.length) lineas.push('Sin clientes ni citas nuevas esta semana');
      if (!pagan) lineas.push(`Clientes de pago: ${f.activo}. En prueba: ${f.prueba}`);
      lineas.push(`Gasto de la semana: $${h.gastoUsd.toFixed(2)}`);
    }
  }
  const hayAlgo = lineas.length > 0 || pendientes.length > 0;
  if (hayAlgo) {
    if (pendientes.length) asunto = 'Hace falta algo tuyo';
    const texto = [
      ...(pendientes.length ? ['Necesito de ti:', ...pendientes.map((p) => `- ${p.mensaje}`), ''] : []),
      ...lineas.map((l) => `- ${l}`),
    ].join('\n').trim();
    // Sin urgente: el aviso se reintenta solo y la clave del día impide un segundo correo.
    await ctx.avisar({ clave, canal: 'email', para, asunto: `${ctx.config.marca}: ${asunto}`, texto });
    if (pendientes.length) await ctx.db.filas('update alertas set avisada=$1 where id = any($2)', [ahora, pendientes.map((p) => p.id)]);
  }
  if (matinal) {
    await ctx.fijarAjuste('informe_revisado', hoy.dia);
    await ctx.fijarAjuste('informe_hasta', ahora.toISOString());
    await ctx.fijarAjuste('informe_foto', f);
    if (semanal) { await ctx.fijarAjuste('informe_semana', ahora.toISOString()); await ctx.fijarAjuste('informe_foto_semana', f); }
  }
  return { enviado: hayAlgo, resultados: lineas.length, pendientes: pendientes.length };
}
