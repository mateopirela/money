// AgentLine de mentira con memoria: cuenta lo que se compra y puede cortar antes o después de cada efecto.
import { montar } from './ayuda.js';
import { hmac } from '../src/nucleo/util.js';
import { secretoLinea } from '../src/recepcion/comun.js';

export const PERFIL = { oficio: 'plumbing', nombre: 'Example Plumbing', servicios: ['Drain cleaning'], zona: { ciudades: ['Tampa'], zips: ['33602'] },
  horario: { lun: [['08:00', '17:00']], mar: [['08:00', '17:00']], mie: [['08:00', '17:00']], jue: [['08:00', '17:00']], vie: [['08:00', '12:00']] },
  emergencias: { atiende: true, tipos: ['burst pipe'] }, tarifas: [{ servicio: 'Service call', texto: '$89, waived with repair' }], citas_por_ventana: 1, transferir_urgencias: true };

export async function montarLinea({ env = {}, fecha, cliente = {}, claude } = {}) {
  const f = { agentes: [], numeros: [], credito: {}, claves: new Set(), sms: [], correos: [], corte: null, n: 0, sinZona: false, transcripciones: {}, listaLlamadas: [], smsFalla: null };
  const accion = (fn) => async (p) => {
    const i = f.n++;
    if (f.corte?.i === i && f.corte.modo === 'antes') throw new Error('corte');
    const r = await fn(p);
    if (f.corte?.i === i && f.corte.modo === 'despues') throw new Error('corte');
    return r;
  };
  const al = {
    'agents.list': () => ({ json: f.agentes }),
    'agents.create': ({ cuerpo }) => { const a = { id: `agt_${f.agentes.length + 1}`, ...cuerpo }; f.agentes.push(a); return { json: a }; },
    'agents.update': ({ cuerpo, query }) => { Object.assign(f.agentes.find((a) => a.id === query.agent_id), cuerpo); return { json: {} }; },
    'webhooks.set': ({ cuerpo }) => { f.webhook = cuerpo; return { json: cuerpo }; },
    'abilities.set': ({ cuerpo }) => { f.habilidades = cuerpo; return { json: {} }; },
    'knowledge.remember': ({ cuerpo }) => { (f.saber ??= {})[cuerpo.key] = cuerpo.text; return { json: {} }; },
    'numbers.list': () => ({ json: { numbers: f.numeros } }),
    'numbers.get': ({ query }) => ({ json: f.numeros.find((n) => n.id === query.number_id) }),
    'numbers.buy': ({ cuerpo }) => {
      if (f.sinZona && cuerpo.area_code) return { estado: 404, json: { detail: 'no numbers' } };
      if (f.numeros.some((n) => n.agent_id === cuerpo.agent_id && n.status === 'active')) return { estado: 409 };
      const n = { id: `num_${f.numeros.length + 1}`, phone_number: `+1813555${String(1000 + f.numeros.length)}`, agent_id: cuerpo.agent_id, status: 'active', area: cuerpo.area_code ?? null, renews_at: '2027-01-27T18:00:00Z' };
      f.numeros.push(n); return { json: { ...n, cost: 3 }, coste: 3 };
    },
    'numbers.release': ({ query }) => { f.numeros.find((n) => n.id === query.number_id).status = 'released'; return { json: {} }; },
    'numbers.renew': ({ query, cuerpo }) => {
      const n = f.numeros.find((x) => x.id === query.number_id);
      if (n.renews_at !== cuerpo.current_renews_at) return { json: { renewed: false, reason: 'already_renewed' } };
      n.renews_at = new Date(Date.parse(n.renews_at) + 30 * 86400000).toISOString(); f.renovaciones = (f.renovaciones ?? 0) + 1;
      return { json: { renewed: true, renews_at: n.renews_at, charged: 3 }, coste: 3 };
    },
    'numbers.inbound_credit.add': ({ query, cuerpo }) => {
      if (f.claves.has(cuerpo.idempotency_key)) return { json: { applied: false } };
      f.claves.add(cuerpo.idempotency_key); f.credito[query.number_id] = (f.credito[query.number_id] ?? 0) + cuerpo.increase_by_usd;
      return { json: { applied: true }, coste: cuerpo.increase_by_usd };
    },
    'numbers.inbound_cap.get': ({ query }) => ({ json: { inbound_remaining_usd: f.credito[query.number_id] - (f.gastado ?? 0) } }),
    'calls.get': ({ query }) => ({ json: f.transcripciones[query.call_id] ?? { status: 'completed' } }),
    'calls.list': () => ({ json: { calls: f.listaLlamadas } }),
  };
  const respuestas = Object.fromEntries(Object.entries(al).map(([k, fn]) => [`agentline.${k}`, accion(fn)]));
  respuestas['agentline.messages.send'] = async ({ cuerpo }) => { if (f.smsFalla) return f.smsFalla(cuerpo); f.sms.push(cuerpo); return { json: { id: `m${f.sms.length}` }, coste: 0.02 }; };
  respuestas['POST api.resend.com/emails'] = ({ cuerpo }) => { f.correos.push(cuerpo); return { json: { id: `e${f.correos.length}` } }; };

  const p = await montar({ respuestas, fecha, claude, env: { TREG_TOPE_DIARIO_USD: '100000', ...env } });
  let c = 0;
  const crearCliente = async (o = {}) => {
    const x = { id: `cli_${++c}`, estado: 'prueba', nombre_negocio: 'Example Plumbing', email: 'owner@example.com', telefono_negocio: '+18135550100', telefono_dueno: '+18135550101', zona_horaria: 'America/New_York', prueba_hasta: '2027-01-11T18:00:00Z', perfil: PERFIL, ...o };
    await p.ctx.db.filas(`insert into clientes (id, estado, nombre_negocio, email, telefono_negocio, telefono_dueno, zona_horaria, prueba_hasta, perfil, creado) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [x.id, x.estado, x.nombre_negocio, x.email, x.telefono_negocio, x.telefono_dueno, x.zona_horaria, x.prueba_hasta, JSON.stringify(x.perfil), p.ctx.ahora()]);
    return x.id;
  };
  // Línea ya activa sin pasar por el alta.
  const crearLinea = async (o = {}) => {
    const clienteId = o.tipo === 'demo' ? null : await crearCliente({ ...cliente, ...o });
    const i = f.numeros.length + 1, id = `lin_${i}`;
    f.numeros.push({ id: `num_${i}`, phone_number: `+1813555${1000 + i}`, agent_id: `agt_x${i}`, status: 'active', renews_at: '2027-01-27T18:00:00Z' });
    f.agentes.push({ id: `agt_x${i}` }); f.credito[`num_${i}`] = 2;
    await p.ctx.db.filas(`insert into lineas (id, cliente_id, tipo, agente_id, numero_id, numero, estado, renueva_el, creado, detalle) values ($1,$2,$3,$4,$5,$6,'activa','2027-01-27T18:00:00Z',$7,$8)`,
      [id, clienteId, o.tipo ?? 'cliente', `agt_x${i}`, `num_${i}`, `+1813555${1000 + i}`, p.ctx.ahora(), JSON.stringify({ activada: p.ctx.ahora().toISOString(), avisada: `num_${i}` })]);
    return { id, clienteId };
  };
  const enviar = (lineaId, cuerpo, { firma, prefijo = '' } = {}) => {
    const crudo = JSON.stringify(cuerpo);
    return p.pedir('POST', `/webhooks/agentline/${lineaId}`, { cuerpo: crudo, cabeceras: { 'x-webhook-signature': prefijo + (firma ?? hmac(secretoLinea(p.ctx, lineaId), crudo)) } });
  };
  let inv = 0;
  const usar = async (lineaId, ability, args = {}, o = {}) => JSON.parse((await enviar(lineaId, { event_type: 'ability.call', invocation_id: o.inv ?? `ac_${++inv}`, call_id: o.call ?? 'call_1', ability, arguments: args, caller: { number: o.de ?? '+18135550150' } })).cuerpo);
  return { ...p, f, crearCliente, crearLinea, enviar, usar, sql: (s, v) => p.ctx.db.filas(s, v) };
}
