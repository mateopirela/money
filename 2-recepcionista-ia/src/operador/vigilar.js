// Vigilancia cada 5 minutos: mira, arregla lo que es seguro arreglar y deja una alerta por problema.
import { abrirAlerta, resolverAusentes } from './alertas.js';
import { frenar, soltar } from './frenos.js';

const MIN = 60000, DIA = 86400000;
const usd = (n) => `$${n.toFixed(2)}`;
const numero = (v, d) => (Number.isFinite(Number(v)) && v !== null && Number(v) >= 0 ? Number(v) : d);

/** Lo que treg debe poder pagar en los próximos `dias`. Los costes se ajustan sin desplegar. */
export async function necesidadTreg(ctx, dias = 7) {
  const ahora = ctx.ahora().getTime();
  const costeNumero = numero(await ctx.ajuste('coste_numero_usd'), 3);
  const costeMinuto = numero(await ctx.ajuste('coste_minuto_usd'), 0.12);
  const l = await ctx.db.una(
    `select count(*)::int as activas, (count(*) filter (where renueva_el <= $1))::int as renuevan from lineas where estado='activa'`,
    [new Date(ahora + dias * DIA)]);
  const u = await ctx.db.una('select coalesce(sum(duracion_s),0)::int as s from llamadas where creado >= $1', [new Date(ahora - 7 * DIA)]);
  // Una línea recién dada de alta aún no tiene historia: se le suponen 15 minutos por semana.
  const minutos = Math.max(u.s / 60, l.activas * 15) * (dias / 7);
  // Siempre queda sitio para un alta más: su número y el crédito inicial que le pone recepcion.
  const alta = costeNumero + 2;
  return { usd: l.renuevan * costeNumero + minutos * costeMinuto + alta, renuevan: l.renuevan, minutos: Math.round(minutos), alta };
}

const inicioDia = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

// Cada comprobación devuelve los problemas que ve ahora. `alAbrir` se ejecuta solo la primera vez;
// `frena` pone ese freno mientras el problema siga y lo suelta cuando ya nadie lo pide.
const COMPROBACIONES = {
  async aprovisionamiento(ctx) {
    const filas = await ctx.db.filas(
      `select * from (select c.id, coalesce(l.creado, c.actualizado) as desde from clientes c left join lineas l on l.cliente_id=c.id
         where c.estado in ('prueba','activo') and l.estado is distinct from 'activa') x where desde < $1`, [new Date(ctx.ahora().getTime() - 30 * MIN)]);
    const horas = (f) => (ctx.ahora() - new Date(f.desde)) / 3600000;
    // Varios a la vez, o uno durante horas, es un fallo nuestro: se deja de vender hasta arreglarlo.
    const frena = filas.length >= 2 || filas.some((f) => horas(f) > 2) ? 'freno_altas' : null;
    return filas.map((f) => ({ clave: `aprovisionamiento:${f.id}`, gravedad: 'critica', frena,
      mensaje: `El cliente ${f.id} lleva ${horas(f).toFixed(1)} h sin línea`, detalle: { clienteId: f.id } }));
  },

  async aviso_urgente(ctx) {
    const ahora = ctx.ahora().getTime();
    const filas = await ctx.db.filas(
      `select a.id, a.clave, a.canal, a.para, a.estado, a.texto, a.urgente, a.cliente_id, c.email, c.telefono_dueno from avisos a left join clientes c on c.id=a.cliente_id
       where (a.urgente or a.clave like 'alta:%') and a.creado > $1 and (a.estado='fallido' or (a.estado in ('pendiente','enviando') and a.creado < $2))`,
      [new Date(ahora - DIA), new Date(ahora - 10 * MIN)]);
    const r = [];
    for (const a of filas) r.push({
      clave: `aviso_urgente:${a.id}`, gravedad: 'critica', detalle: { avisoId: a.id, clienteId: a.cliente_id },
      mensaje: `Aviso ${a.urgente ? 'urgente' : 'de alta'} ${a.id} (${a.canal}) sin entregar`,
      alAbrir: async () => {
        // Un SMS al dueño del negocio que no sale se le manda por correo; un correo se reintenta una vez.
        if (a.urgente && a.canal === 'sms' && a.email && a.para === a.telefono_dueno) {
          await ctx.avisar({ clave: `respaldo:${a.id}`, canal: 'email', para: a.email, clienteId: a.cliente_id, urgente: true,
            asunto: 'Urgent call alert (text message failed)', texto: `We could not deliver this text message to your phone, so here it is by email:\n\n${a.texto}` });
        } else if (a.estado === 'fallido' && a.canal === 'email') {
          await ctx.db.filas(`update avisos set estado='pendiente', intentos=0, proximo=$2 where id=$1 and estado='fallido'`, [a.id, ctx.ahora()]);
        }
      },
    });
    return r;
  },

  async rutina(ctx) {
    const ahora = ctx.ahora().getTime();
    const estado = new Map((await ctx.db.filas('select * from rutinas')).map((f) => [f.nombre, f]));
    const r = [];
    for (const { nombre, cadaMin } of ctx.rutinas) {
      const f = estado.get(nombre);
      if (!f?.ultima || nombre === 'vigilar') continue;
      const margen = Math.max(3 * cadaMin, cadaMin + 45) * MIN; // 45: el plan gratuito del reloj solo da un tic cada 15 min
      const atrasada = ahora - new Date(f.ultima_ok ?? f.ultima).getTime() > margen;
      if (!atrasada && f.fallos_seguidos < 3) continue;
      // Una clave caducada o una cuenta sin saldo no la arregla ningún agente.
      const necesitaDueno = f.fallos_seguidos >= 3 && /^(Claude no disponible|Buzón de ventas)/.test(f.error ?? '') && ahora - new Date(f.ultima_ok ?? 0).getTime() > 60 * MIN;
      r.push({ clave: `rutina:${nombre}`, gravedad: 'critica', necesitaDueno, detalle: { rutina: nombre, fallosSeguidos: f.fallos_seguidos, error: f.error },
        mensaje: necesitaDueno ? `${f.error.slice(0, 160)}. Revisa la clave y el saldo de esa cuenta` : f.fallos_seguidos ? `La rutina ${nombre} falla (${f.fallos_seguidos} veces seguidas)` : `La rutina ${nombre} está atrasada` });
    }
    return r;
  },

  async tareas(ctx) {
    const ahora = ctx.ahora().getTime();
    // Hasta dos repescas: la primera enseguida, la segunda tras una hora, por si era una caída pasajera.
    await ctx.db.filas(
      `update tareas_agente set estado='pendiente', intentos=0, reservada_hasta=null, reencolados=reencolados+1, reencolada=$1
       where estado='fallida' and reencolados < 2 and (reencolada is null or reencolada < $2)`, [ctx.ahora(), new Date(ahora - 60 * MIN)]);
    const f = await ctx.db.filas(`select rol, count(*)::int as n from tareas_agente
      where estado='fallida' and reencolados >= 2 and creado > $1 group by rol`, [new Date(ahora - 7 * DIA)]);
    const p = await ctx.db.filas(`select rol, count(*)::int as n from tareas_agente
      where estado='pendiente' and coalesce(reencolada, creado) < $1 group by rol`, [new Date(ahora - 6 * 60 * MIN)]);
    return [
      ...f.map((x) => ({ clave: `tareas:fallidas:${x.rol}`, mensaje: `${x.n} tareas de ${x.rol} fallan una y otra vez`, detalle: x })),
      ...p.map((x) => ({ clave: `tareas:esperando:${x.rol}`, mensaje: `${x.n} tareas de ${x.rol} llevan más de 6 h esperando`, detalle: x })),
    ];
  },

  async webhook(ctx) {
    const f = await ctx.db.filas(`select origen, count(*)::int as n from eventos_externos
      where estado in ('recibido','error') and creado < $1 and creado > $2 group by origen`,
    [new Date(ctx.ahora().getTime() - 15 * MIN), new Date(ctx.ahora().getTime() - 7 * DIA)]);
    return f.map((x) => ({ clave: `webhook:${x.origen}`, mensaje: `${x.n} eventos de ${x.origen} sin procesar`, detalle: x }));
  },

  async saldo_treg(ctx) {
    if (!ctx.config.tregToken && !ctx.config.tregPorProxy) return [];
    const saldo = await ctx.treg.saldoUsd();
    if (!Number.isFinite(saldo)) throw new Error('treg no devolvió un saldo legible');
    const n = await necesidadTreg(ctx);
    await ctx.fijarAjuste('saldo_treg', { usd: saldo, necesarioUsd: n.usd, leido: ctx.ahora().toISOString() });
    // Con la alerta abierta se pide un 10 % más, para no abrir y cerrar sin parar.
    const abierta = await ctx.db.una(`select 1 as x from alertas where clave='saldo_treg' and estado <> 'resuelta'`);
    if (saldo >= n.usd * (abierta ? 1.1 : 1)) return [];
    const mes = await necesidadTreg(ctx, 30);
    const recarga = Math.max(10, Math.ceil((mes.usd - saldo) / 5) * 5);
    return [{ clave: 'saldo_treg', gravedad: 'critica', necesitaDueno: true, frena: 'freno_altas', detalle: { saldo, necesario: n.usd, recarga },
      mensaje: `Recargar treg: quedan ${usd(saldo)} y la próxima semana necesita ${usd(n.usd)}. Con ${usd(recarga)} alcanza para un mes. Las altas están en pausa.` }];
  },

  async gasto(ctx) {
    const hoy = inicioDia(ctx.ahora());
    const filas = await ctx.db.filas(
      `select proveedor, coalesce(sum(micro_usd) filter (where creado >= $1),0)::bigint as total,
         coalesce(sum(micro_usd) filter (where creado >= $1 and concepto not like 'agentline.numbers.%'),0)::bigint as hoy,
         coalesce(sum(micro_usd) filter (where creado < $1 and concepto not like 'agentline.numbers.%'),0)::bigint as antes
       from gasto where creado >= $2 group by proveedor`, [hoy, new Date(hoy.getTime() - 7 * DIA)]);
    const r = [];
    for (const f of filas) {
      // Números y crédito de línea son ventas, no una anomalía: cuentan para el tope, no para la media.
      const total = Number(f.total) / 1e6, gastado = Number(f.hoy) / 1e6, media = Number(f.antes) / 7e6;
      const tope = f.proveedor === 'claude' ? ctx.config.topeIaDiarioUsd : ctx.config.topeTregDiarioUsd;
      const dia = hoy.toISOString().slice(0, 10);
      if (total >= 0.9 * tope) r.push({ clave: `gasto:tope:${f.proveedor}:${dia}`, detalle: { total, tope },
        mensaje: `${f.proveedor} lleva ${usd(total)} de los ${usd(tope)} de tope diario: lo que falte espera a mañana` });
      if (gastado <= Math.max(2, 3 * media)) continue;
      r.push({ clave: `gasto:${f.proveedor}:${dia}`, detalle: { hoy: gastado, media, tope },
        mensaje: `Gasto de ${f.proveedor} hoy: ${usd(gastado)} (media ${usd(media)})`,
        // La captación es lo único que puede esperar; las llamadas de los clientes no se cortan.
        // Solo al abrirse: si un operador lo revisa y suelta el freno, se respeta.
        frena: 'freno_captacion', soloAlAbrir: true });
    }
    return r;
  },

  calidad: (ctx) => deLista(ctx, 'alertas_calidad', 'calidad'),
  modulo: (ctx) => deLista(ctx, 'alertas_operador', 'modulo'),

  async linea_muda(ctx) {
    const desde = new Date(ctx.ahora().getTime() - 7 * DIA);
    const f = await ctx.db.filas(
      `select l.id, l.numero, l.cliente_id, c.email from lineas l join clientes c on c.id=l.cliente_id
       where l.estado='activa' and c.estado in ('prueba','activo') and l.desvio_verificado < $1
       and not exists (select 1 from llamadas x where x.linea_id=l.id and x.creado >= $1)`, [desde]);
    return f.map((l) => ({ clave: `linea_muda:${l.id}`, gravedad: 'info', detalle: { lineaId: l.id, clienteId: l.cliente_id },
      mensaje: `La línea ${l.id} lleva 7 días sin llamadas tras verificar el desvío`,
      // Nadie de nuestro lado puede ver su centralita: se le pregunta una vez al mes como mucho.
      alAbrir: () => l.numero && ctx.avisar({ clave: `linea-muda:${l.id}:${ctx.ahora().toISOString().slice(0, 7)}`, canal: 'email', para: l.email, clienteId: l.cliente_id,
        asunto: 'Is your call forwarding still on?',
        texto: `Your receptionist line (${l.numero}) has not received a call in the last 7 days.\n\nIf that is unexpected, call your business number from another phone and let it ring. If the receptionist does not pick up, turn call forwarding on again with the steps in your welcome email.\n\nIf you have simply answered every call yourself, there is nothing to do.` }) }));
  },
};

const GRAVEDAD = { info: 'info', baja: 'info', aviso: 'aviso', media: 'aviso', alta: 'critica', critica: 'critica' };
// Otros módulos dejan sus hallazgos en un ajuste con una lista de textos u objetos.
async function deLista(ctx, ajuste, tipo) {
  const lista = await ctx.ajuste(ajuste, []);
  const limite = ctx.ahora().getTime() - 7 * DIA;
  const r = new Map();
  for (const x of Array.isArray(lista) ? lista : []) {
    const o = typeof x === 'string' ? { mensaje: x } : (x ?? {});
    const cuando = new Date(o.creado ?? o.fecha ?? o.cuando ?? o.en ?? NaN).getTime();
    if (cuando < limite) continue; // lo viejo se da por visto
    const mensaje = String(o.mensaje ?? o.motivo ?? o.texto ?? o.tipo ?? JSON.stringify(o)).slice(0, 300);
    const ref = o.clave ?? o.id ?? o.llamadaId ?? o.llamada_id ?? o.llamada ?? mensaje.slice(0, 80);
    r.set(`${tipo}:${ref}`, { clave: `${tipo}:${ref}`, mensaje, detalle: o,
      gravedad: GRAVEDAD[o.gravedad] ?? 'aviso', necesitaDueno: o.necesitaDueno === true });
  }
  return [...r.values()];
}

export async function vigilar(ctx) {
  const informe = { abiertas: 0, nuevas: 0, resueltas: 0, sinComprobar: 0 };
  const rotas = [], frenan = new Set();
  for (const [tipo, comprobar] of Object.entries(COMPROBACIONES)) {
    try {
      const problemas = await comprobar(ctx);
      for (const p of problemas) {
        const { nueva } = await abrirAlerta(ctx, { tipo, ...p });
        informe.abiertas++;
        if (p.frena) {
          frenan.add(p.frena);
          if (nueva || !p.soloAlAbrir) await frenar(ctx, p.frena, 'alarma', p.mensaje);
        }
        if (nueva) { informe.nuevas++; await p.alAbrir?.(); }
      }
      informe.resueltas += (await resolverAusentes(ctx, tipo, problemas.map((p) => p.clave))).length;
    } catch (e) { // una comprobación rota no tapa a las demás, ni da por resuelto lo que no pudo mirar
      rotas.push(`vigilancia:${tipo}`);
      await abrirAlerta(ctx, { clave: `vigilancia:${tipo}`, tipo: 'vigilancia', mensaje: `No se pudo comprobar ${tipo}`, detalle: { error: String(e.message).slice(0, 300) } });
    }
  }
  await resolverAusentes(ctx, 'vigilancia', rotas);
  informe.sinComprobar = rotas.length;
  // Si algo no se pudo mirar, los frenos se quedan como están.
  if (!rotas.length) for (const f of ['freno_altas', 'freno_captacion']) if (!frenan.has(f)) await soltar(ctx, f, 'alarma');
  return informe;
}
