// Datos inventados con la forma exacta de las respuestas reales de treg (comprobada el 28-12-2026). Los usan el ensayo y las pruebas.
import { reservar, completar } from '../nucleo/ia.js';

export const ENV_ENSAYO = {
  CAPTACION_ACTIVA: 'si', URL_PUBLICA: 'https://app.example.com', SECRETO_APP: 'x'.repeat(40), TREG_TOKEN: 'ensayo', RESEND_API_KEY: 're_ensayo',
  CORREO_FRIO_AUTORIZADO: 'si', RESEND_WEBHOOK_SECRET: 'whsec_' + Buffer.from('secreto').toString('base64'), CORREO_SERVICIO: 'Desk <hello@example.com>', CORREO_VENTAS: 'Afterhours Desk <desk@out.example.com>',
  DIRECCION_POSTAL: '1 Main St, Tampa, FL 33602', RAZON_SOCIAL: 'Example LLC',
};
const fila = (company, title, location, posted, i) => ({ age_days: 2, company, location, posted, remote: null, salary: null, snippet: null, source: 'linkedin', title, url: `https://jobs.example.com/${i}` });
export const EMPRESAS = {
  'Bluebird Plumbing & Heating': { dominio: 'bluebird.example.com', ciudad: 'Tampa', estado: 'Florida', st: 'FL', dueno: 'Dana Example', correo: 'dana@bluebird.example.com' },
  'Northside Heating & Cooling': { dominio: 'northside.example.net', ciudad: 'Columbus', estado: 'Ohio', st: 'OH', dueno: 'Lee Sample', correo: 'lee@northside.example.net' },
  'Cactus Air Conditioning': { dominio: 'cactus.example.org', ciudad: 'Phoenix', estado: 'Arizona', st: 'AZ', dueno: 'Sam Placeholder', correo: 'sam@cactus.example.org', veredicto: 'catch_all' },
};
export const OFERTAS = [
  fila('Bluebird Plumbing & Heating', 'Customer Service Representative', 'Tampa, FL', '2026-12-26', 1),
  fila('Northside Heating & Cooling', 'HVAC Dispatcher', 'Columbus, OH', '2026-12-24', 2),
  fila('Cactus Air Conditioning', 'Receptionist', 'Phoenix, AZ', '2026-12-27', 3),
  fila('Example Recruiting Group', 'Plumbing Dispatcher', 'Austin, TX', '2026-12-27', 4),   // selección de personal
  fila('Mr. Rooter Plumbing of Example', 'Dispatcher', 'Dallas, TX', '2026-12-27', 5),        // franquicia
  fila('Sample HVAC Supply', 'Counter Sales Associate - HVAC', 'Reno, NV', '2026-12-26', 6),  // distribuidor
  fila('Oldtown Plumbing', 'Dispatcher', 'Macon, GA', '2026-11-20', 7),                       // antigua
  fila('Maple Plumbing', 'Dispatcher', 'Toronto, Ontario, Canada', '2026-12-27', 8),          // fuera de EE. UU.
];
const empresaDe = (p) => Object.entries(EMPRESAS).find(([n, x]) => JSON.stringify(p.cuerpo).includes(x.dominio) || JSON.stringify(p.cuerpo).includes(n)) ?? [];
const via = (output, extra = {}) => ({ json: { output, raw: {}, _treg: { served_by: 'ensayo', outcome: 'hit', ...extra } } });

export function respuestasTreg() {
  const r = {
    'crawl4ai.jobs.search': { json: { rows: OFERTAS, usage: { credits: 0.15 } }, coste: 0.00015 },
    'treg.google.serp.maps': (p) => { const [n, x] = empresaDe(p); return via({ places: n ? [{ name: n, category: /Plumb/.test(n) ? 'Plumber' : 'HVAC contractor', categories: ['HVAC contractor'], city: x.ciudad, region: x.estado, country: 'US', phone: '+1 813-555-0142',
      website: `https://www.${x.dominio}/?utm_source=GBP`, review_count: 240, business_status: 'operational', hours: Object.fromEntries('Monday Tuesday Wednesday Thursday Friday Saturday Sunday'.split(' ').map((d) => [d, 'Open 24 hours'])), url: 'https://maps.example.com/1' }] : [] }); },
    'treg.web.extract': (p) => { const [n, x] = empresaDe(p); return via({ pages: [{ markdown: `# ${n}\nServing ${x.ciudad} and nearby towns.\n## Services\n[Drain cleaning](/drains) [Water heater repair](/heaters) [Furnace repair](/furnace)\nWe answer emergency calls 24 hours a day.\nService call $89, waived with repair.\n${'Licensed and insured technicians. '.repeat(12)}` }] }); },
    'treg.people.search': (p) => { const [n, x] = empresaDe(p); return via({ people: [
      { name: 'Alex Homonym', title: 'Owner', company: n, company_domain: x.dominio, location: 'Walnutport, WY, US', profile_url: null },
      { name: x.dueno, title: 'Owner', company: n, company_domain: x.dominio, location: `${x.ciudad}, ${x.st}, US`, profile_url: null }] }); },
    'treg.people.email.find': (p) => via({ email: empresaDe(p)[1].correo, verified: true }, { domain_match: true }),
    'treg.people.email.verify': (p) => { const v = empresaDe(p)[1].veredicto ?? 'valid'; return via({ valid: v === 'valid', status: v }); },
  };
  for (const k of Object.keys(r)) if (k.startsWith('treg.')) r[`${k}:free`] = r[k];
  return r;
}

const c = (valor, cita = valor) => ({ valor, cita });
const TEXTOS = {
  1: (e, h) => ({ asunto: `An AI receptionist for ${e}`, cuerpo: `Hi {n},\n\nI am writing because ${e} has a public posting for "${h.titulo}". This is an offer of a service, not an application.\n\nWe make an AI phone receptionist for plumbing and HVAC companies. It answers the calls your office cannot take, collects the job details, requests an appointment and texts you when something is an emergency. It tells callers that it is an AI.\n\nWe loaded a demo with facts from your own website, so you can judge it in a couple of minutes.` }),
  2: (e) => ({ asunto: 'What it does on a water heater call', cuerpo: `Hi {n},\n\nA concrete example for ${e}. Someone calls at night about water heater repair, which is on your list of services. The AI asks if water is running, takes the address and callback number, and texts you if it is an emergency. If it can wait, it requests an appointment and your office confirms it.\n\nThe demo below shows it.` }),
};
/** Hace de modelo con respuestas fijas. `cambios` permite a una prueba sustituir un rol. */
export function modelo(cambios = {}) {
  return (t) => {
    if (cambios[t.rol]) return cambios[t.rol](t);
    const x = t.entrada;
    if (t.rol === 'calificador') return { apto: true, oficio: 'hvac', motivo: 'encaja' };
    if (t.rol === 'perfilador') return { servicios: [c('Drain cleaning'), c('Water heater repair'), c('Pool heating', 'We also heat pools')], ciudades: [], zips: [], politicas: [c('Licensed and insured', 'Licensed and insured technicians')],
      tarifas: [{ servicio: 'Service call', texto: '$89, waived with repair', cita: 'Service call $89, waived with repair' }], horario: [], emergencias: { atiende: true, cita: 'We answer emergency calls 24 hours a day' }, espanol: { habla: false, cita: '' } };
    if (t.rol === 'redactor') {
      const m = (TEXTOS[x.paso] ?? TEXTOS[2])(x.destinatario.empresa, { titulo: /"([^"]+)"/.exec(x.hechos.find((h) => h.id === 'oferta')?.texto)?.[1] });
      return { asunto: x.paso > 2 ? `${m.asunto} (${x.paso === 3 ? 'price' : 'last note'})` : m.asunto, cuerpo: m.cuerpo.replace('{n}', x.destinatario.nombre), hechos_usados: x.paso === 1 ? ['oferta'] : ['servicios'] };
    }
    if (t.rol === 'revisor') return { aprobado: true, motivos: [] };
    return null;
  };
}
/** Resuelve la cola como lo haría el agente. Devuelve cuántas tareas hizo. */
export async function trabajar(ctx, cambios) {
  const responder = modelo(cambios); let n = 0;
  for (let i = 0; i < 20; i++) {
    const tareas = await reservar(ctx, { limite: 50 });
    let hechas = 0;
    for (const t of tareas) { const r = responder(t); if (r) { await completar(ctx, t.id, r, 'ensayo'); n++; hechas++; } }
    if (!hechas) break;
  }
  return n;
}

/** Buzón que solo apunta lo que habría salido. */
export const buzonSimulado = (correos, ahora) => ({
  async enviar({ de, para, asunto, texto, cabeceras }) {
    correos.push({ from: de, to: [para], subject: asunto, text: texto, headers: cabeceras, cuando: ahora() });
    return { simulado: false, id: `ensayo-${correos.length}` };
  },
  leer: async () => ({ posicion: { validez: '1', uid: 0 }, mensajes: [] }),
});
