// Única puerta a treg. Aplica sus reglas: tope por llamada, idempotencia, etiqueta de cliente y registro de gasto.
export class ErrorTreg extends Error {
  constructor(mensaje, datos) { super(mensaje); this.name = 'ErrorTreg'; Object.assign(this, datos); }
}

// La IA nunca inicia llamadas: la FCC exige consentimiento previo para voces artificiales.
const PROHIBIDAS = [/^agentline\.calls\.create/, /\.calls\.create$/];

export function crearTreg(ctx) {
  const { config, db } = ctx;

  async function gastadoMicro(desde, clienteId, soloDiscrecional = false) {
    const r = await db.una(
      `select coalesce(sum(micro_usd),0)::bigint as t from gasto where proveedor='treg' and creado >= $1
       and ($2::text is null or cliente_id = $2)
       and not ($3 and cliente_id is not null and concepto in ('agentline.numbers.renew','agentline.numbers.inbound_credit.add'))`, [desde, clienteId ?? null, soloDiscrecional]);
    return Number(r.t);
  }

  /**
   * @param {string} herramienta id del catálogo, p. ej. "agentline.agents.create"
   * @param {object} o
   * @param {string} [o.metodo] GET por defecto
   * @param {object} [o.query] parámetros, incluidos los de la ruta (agent_id, number_id...)
   * @param {object} [o.datos] cuerpo JSON
   * @param {number} o.maxUsd coste máximo de ESTA llamada; 0 = debe ser gratis
   * @param {string} [o.clienteId] etiqueta de cliente
   * @param {string} [o.idem] clave de idempotencia; obligatoria si cuesta dinero o tiene efectos
   * @param {boolean} [o.critico] salta el tope diario y mensual (avisos de urgencia y renovar el número de quien paga)
   * @param {boolean} [o.esencial] salta solo el diario: crédito de llamadas de clientes, ya acotado por sus minutos y su tope mensual
   * @returns {Promise<{datos:any, costeUsd:number, callId:string|null, vacio:boolean}>}
   */
  async function llamar(herramienta, o = {}) {
    const { metodo = 'GET', query = {}, datos, maxUsd = 0, clienteId, idem, critico = false, esencial = false, tiempoMs = 30000 } = o;
    if (PROHIBIDAS.some((p) => p.test(herramienta))) {
      throw new ErrorTreg('Las llamadas salientes con voz de IA están prohibidas en este producto', { codigo: 'prohibida' });
    }
    if (!config.tregToken && !config.tregPorProxy && !ctx.fetchSimulado) {
      throw new ErrorTreg('Falta TREG_TOKEN', { codigo: 'sin_credencial' });
    }
    if (maxUsd > 0) {
      if (!idem) throw new ErrorTreg('Una llamada con coste necesita clave de idempotencia', { codigo: 'sin_idem' });
      if (!critico) {
        const ahora = ctx.ahora();
        const dia = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate()));
        if (!esencial && await gastadoMicro(dia, null, true) + maxUsd * 1e6 > config.topeTregDiarioUsd * 1e6) {
          throw new ErrorTreg('Tope diario de treg alcanzado', { codigo: 'tope_diario' });
        }
        if (clienteId) {
          const mes = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1));
          if (await gastadoMicro(mes, clienteId) + maxUsd * 1e6 > config.topeTregClienteMesUsd * 1e6) {
            throw new ErrorTreg('Tope mensual del cliente alcanzado', { codigo: 'tope_cliente' });
          }
        }
      }
    }
    const url = new URL(`https://treg.to/call/${herramienta}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const cabeceras = { accept: 'application/json', 'X-Treg-Route-Max-Cost': String(maxUsd) };
    if (config.tregToken) cabeceras['X-Treg-Token'] = config.tregToken;
    if (datos !== undefined) cabeceras['content-type'] = 'application/json';
    if (idem) cabeceras['Idempotency-Key'] = idem;
    cabeceras['X-Treg-Meta'] = `customer=${clienteId ?? 'interno'},product=recepcionista`;

    let r;
    try {
      r = await ctx.fetch(url, {
        method: metodo, headers: cabeceras,
        body: datos === undefined ? undefined : JSON.stringify(datos),
        signal: AbortSignal.timeout(tiempoMs),
      });
    } catch (e) {
      // Puede haberse cobrado: quien llama debe repetir con la MISMA clave de idempotencia.
      throw new ErrorTreg(`Sin respuesta de treg: ${e.message}`, { codigo: 'sin_respuesta', reintentable: true });
    }
    const micro = Number(r.headers.get('x-treg-cost-micro') || 0);
    const callId = r.headers.get('x-treg-call-id');
    if (micro > 0) {
      await db.filas(`insert into gasto (proveedor, concepto, cliente_id, micro_usd, referencia, creado)
        values ('treg',$1,$2,$3,$4,$5)`, [herramienta, clienteId ?? null, micro, callId, ctx.ahora()]);
    }
    const texto = await r.text();
    let cuerpo; try { cuerpo = texto ? JSON.parse(texto) : null; } catch { cuerpo = texto; }
    const vacio = r.headers.get('x-treg-result-state') === 'empty';
    if (!r.ok && !vacio) {
      throw new ErrorTreg(`treg ${herramienta}: HTTP ${r.status}`, {
        codigo: r.headers.get('x-treg-error-code') || (r.status === 451 ? 'baja_voluntaria' : 'http'),
        estado: r.status, cuerpo, callId,
        reintentable: [409, 424, 429].includes(r.status) || r.status >= 500,
      });
    }
    return { datos: cuerpo, costeUsd: micro / 1e6, callId, vacio, pendiente: r.status === 202 };
  }

  async function saldoUsd() {
    const cab = config.tregToken ? { 'X-Treg-Token': config.tregToken } : {};
    const r = await ctx.fetch('https://treg.to/home', { headers: cab, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new ErrorTreg(`No se pudo leer el saldo: HTTP ${r.status}`, { estado: r.status });
    return Number((await r.json()).balance_micro) / 1e6;
  }

  return { llamar, saldoUsd, gastadoMicro };
}
