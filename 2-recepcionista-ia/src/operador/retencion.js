// Borra lo que ya no hace falta guardar. Conserva la fila (y su id) para contar y para no repetir eventos.
export async function limpiar(ctx) {
  const pedido = Number(await ctx.ajuste('dias_retencion_transcripciones', 180));
  const dias = Number.isFinite(pedido) ? Math.min(Math.max(pedido, 7), 730) : 180;
  const antes = (d) => new Date(ctx.ahora().getTime() - d * 86400000);
  const cuenta = async (sql, p) => (await ctx.db.filas(sql, p)).length;
  return {
    transcripciones: await cuenta(
      `update llamadas set transcripcion=null, auditoria=null where creado < $1 and (transcripcion is not null or auditoria is not null) returning id`, [antes(dias)]),
    // Las tareas llevan copia de transcripciones y correos en la entrada.
    tareas: await cuenta(
      `update tareas_agente set entrada='{}', resultado=null where estado in ('hecha','fallida') and creado < $1 and entrada <> '{}'::jsonb returning id`, [antes(dias)]),
    webhooks: await cuenta(
      `update eventos_externos set payload='{}' where payload <> '{}'::jsonb
       and ((estado='procesado' and creado < $1) or creado < $2) returning id`, [antes(30), antes(dias)]),
  };
}
