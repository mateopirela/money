import test from 'node:test';
import assert from 'node:assert/strict';
import { montar } from './ayuda.js';
import { hmac } from '../src/nucleo/util.js';
import { respuestasTreg, trabajar, OFERTAS } from '../src/captacion/ensayo-datos.js';
import { buscar, investigar, contactar, reverificar, elegirPersonas, ficha } from '../src/captacion/fuente.js';
import { redactar, enviar, enviarUno, hechosDe } from '../src/captacion/secuencia.js';
import { revisarContenido, topeDelDia, cupoHoy } from '../src/captacion/guardas.js';
import { huella, suprimir, suprimido, tokenBaja, gastoMesUsd } from '../src/captacion/comun.js';
import { filtrarOferta, enHorario } from '../src/captacion/reglas.js';
import { perfilDesde } from '../src/captacion/roles.js';
import { sinCita, reglaRapida, leerBuzon, aplicarRespuesta } from '../src/captacion/entrantes.js';
import { registrarInteres, leadPorToken, leadPorCodigo, rutasSeo, embudo } from '../src/captacion/index.js';
import { comparar, decidir, aprender } from '../src/captacion/metricas.js';
import { GUIAS, revisarGuia, recibirGuia, guiaVigente } from '../src/captacion/seo.js';
import { ensayar } from '../src/captacion/ensayo.js';

const RESEND = 'POST buzon.prueba/enviar';
const CUERPO = 'Hi Dana,\n\nBluebird Plumbing has a public job posting for a dispatcher. This is an offer of a service, not an application. We make an AI phone receptionist that answers calls your office cannot take and texts you about emergencies. The demo below uses facts from your website.';
async function montarCap({ respuestas = {}, env = {}, fecha, autorizado = true } = {}) {
  let n = 0;
  const p = await montar({ fecha, env: { CAPTACION_ACTIVA: 'si', CORREO_FRIO_AUTORIZADO: autorizado ? 'si' : '', ...env }, respuestas: { ...respuestasTreg(), [RESEND]: () => ({ json: { id: `re_${++n}` } }), ...respuestas } });
  p.correos = () => p.peticiones.filter((x) => x.herramienta === RESEND || x.herramienta === 'POST api.resend.com/emails');
  return p;
}
let serie = 0;
/** Un lead con contacto y un correo aprobado, listo para salir. */
async function listo(p, { lead = {}, envio = {}, paso = 1 } = {}) {
  const i = ++serie, dominio = `shop${i}.example.net`, ahora = p.ctx.ahora();
  const l = { id: `lead_${i}`, clave: dominio, empresa: 'Bluebird Plumbing', dominio, ciudad: 'Tampa', estado_us: 'FL', oficio: 'plumbing', zona_horaria: 'America/New_York', email: `dana@${dominio}`,
    contacto_nombre: 'Dana Example', contacto_cargo: 'Owner', email_veredicto: 'valid', email_verificado: ahora, estado: 'con_contacto', senal: JSON.stringify({ tipo: 'oferta_empleo', titulo: 'Dispatcher', fecha: '2026-12-26' }),
    token: `token-${'x'.repeat(20)}-${i}`, codigo_demo: String(200000 + i), proxima_accion: ahora, creado: ahora, calificado: ahora, ...lead };
  const e = { id: `env_${i}_${paso}`, lead_id: l.id, paso, asunto: 'An AI receptionist for your office', cuerpo: `${CUERPO} (${'I'.repeat(1)}${String.fromCharCode(97 + i % 26)}${String.fromCharCode(97 + Math.floor(i / 26))})`, estado: 'aprobado', revision: JSON.stringify({ aprobado: true, hechos_usados: ['oferta'] }), creado: ahora, ...envio };
  e.huella ??= huella(e.asunto, e.cuerpo);
  const meter = (t, o) => p.ctx.db.filas(`insert into ${t} (${Object.keys(o)}) values (${Object.keys(o).map((_, k) => `$${k + 1}`)})`, Object.values(o));
  await meter('leads', l); await meter('envios', e);
  return { l, e, id: e.id };
}
const estadoEnvio = async (p, id) => (await p.ctx.db.una('select estado from envios where id=$1', [id])).estado;
const estadoLead = async (p, id) => (await p.ctx.db.una('select estado from leads where id=$1', [id])).estado;
let sid = 0;
function webhook(p, evento, { id = `msg_${++sid}`, ts, firma } = {}) {
  const cuerpo = JSON.stringify(evento), t = ts ?? Math.floor(p.ctx.ahora().getTime() / 1000);
  const s = firma ?? hmac(Buffer.from('secreto'), `${id}.${t}.${cuerpo}`, 'base64');
  return p.pedir('POST', '/webhooks/resend', { cuerpo, cabeceras: { 'svix-id': id, 'svix-timestamp': String(t), 'svix-signature': `v1,${s}` } });
}
/** Simula un correo recibido: el webhook trae los metadatos y la API el texto. */
function recibir(p, { de, texto, asunto = 'Re: An AI receptionist for your office', cabeceras = {}, id = `in_${++sid}`, auth = { spf: 'pass', dkim: 'pass', dmarc: 'pass' } }) {
  p.respuestas[`GET api.resend.com/emails/receiving/${id}`] = { json: { id, from: de, subject: asunto, text: texto, html: null, headers: cabeceras, authentication: auth, message_id: `<${id}@example.net>` } };
  return webhook(p, { type: 'email.received', data: { email_id: id, from: de, to: ['sam@out.example.com'], subject: asunto } });
}

test('recorrido completo: de la oferta al correo, sin red real', async () => {
  const { correos, embudo: e } = await ensayar({ escribir: () => {} });
  assert.equal(correos.length, 4);
  assert.deepEqual([e.total.encontrados, e.total.calificados, e.total.con_contacto, e.total.escritos], [8, 3, 2, 2]);
  const m = correos[0];
  assert.match(m.text, /advertisement from Example LLC, 1 Main St/); assert.match(m.text, /\/demo\//);
  assert.match(m.headers['List-Unsubscribe'], /^<https:\/\/app\.example\.com\/unsubscribe\//); assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.equal(m.html, undefined);
});

test('filtro de ofertas: oficio, puesto, fecha, país, cadenas y personal', () => {
  const ahora = new Date('2026-12-28T18:00:00Z');
  const f = (o) => filtrarOferta({ empresa: 'Bluebird Plumbing', titulo: 'Dispatcher', lugar: 'Tampa, FL 33602', fecha: '2026-12-26', ...o }, ahora);
  assert.deepEqual(f({}), { ciudad: 'Tampa', estado: 'FL', oficio: 'plumbing', dudoso: false });
  assert.equal(f({ empresa: 'Smith & Sons', titulo: 'HVAC Dispatcher' }).dudoso, true);
  for (const [o, motivo] of [[{ empresa: 'Example Staffing' }, 'agencia_de_personal'], [{ empresa: 'Mr. Rooter Plumbing of X' }, 'cadena_o_franquicia'], [{ lugar: 'Toronto, Ontario, Canada' }, 'fuera_de_eeuu_o_sin_estado'],
    [{ fecha: '2026-12-01' }, 'oferta_antigua_o_sin_fecha'], [{ fecha: undefined }, 'oferta_antigua_o_sin_fecha'], [{ titulo: 'HVAC Technician' }, 'otro_puesto'], [{ titulo: 'Truck Dispatcher Driver' }, 'otro_puesto'],
    [{ empresa: 'Sample HVAC Supply' }, 'no_es_contratista'], [{ empresa: 'Sunny Dental', titulo: 'Receptionist' }, 'otro_oficio'], [{ empleados: 5000 }, 'empresa_grande']]) assert.equal(f(o).motivo, motivo, JSON.stringify(o));
});

test('fichas de Maps de dos proveedores se leen igual y los homónimos de otro estado se descartan', () => {
  const dias = 'Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
  const a = ficha({ name: 'X', website: 'https://www.x.example.com/?a=1', state: 'Texas', countryCode: 'US', reviewsCount: 5, category: 'Plumber', hours: dias.map((day) => ({ day, hours: 'Open 24 hours' })) });
  const b = ficha({ name: 'X', website: 'https://x.example.com', region: 'Texas', country: 'US', review_count: 5, category: 'Plumber', hours: Object.fromEntries(dias.map((d) => [d, 'Open 24 hours'])) });
  assert.deepEqual(a, b); assert.equal(a.estado, 'TX'); assert.equal(a.abierto24h, true);
  const l = { dominio: 'x.example.com', estado_us: 'TX' }, p = (o) => ({ name: 'A B', title: 'Owner', company_domain: 'x.example.com', location: 'Austin, TX, US', ...o });
  assert.equal(elegirPersonas([p({}), p({ name: 'C D', location: 'Bath, PA, US' }), p({ name: 'E F', company_domain: 'y.example.com' }), p({ name: 'G H', title: 'Former Owner' })], l).length, 1);
});

test('dedupe: la misma oferta dos veces y dos nombres con la misma web son un lead', async () => {
  const p = await montarCap(); // dos búsquedas devuelven las mismas filas
  await buscar(p.ctx);
  assert.equal((await p.ctx.db.filas('select 1 as x from leads')).length, OFERTAS.length);
  await p.ctx.db.filas(`insert into leads (id, clave, empresa, dominio, estado) values ('otro','bluebird.example.com','Blue Bird','bluebird.example.com','perdido')`);
  await investigar(p.ctx);
  assert.equal((await p.ctx.db.una(`select motivo_descarte as m from leads where empresa like 'Bluebird%'`)).m, 'duplicado');
  await p.cerrar();
});

test('tope mensual: al alcanzarlo no se hace ninguna llamada más', async () => {
  const p = await montarCap({ env: { TOPE_CAPTACION_MES_USD: '1' } });
  await p.ctx.db.filas(`insert into gasto (proveedor, concepto, cliente_id, micro_usd, creado) values ('treg','x','captacion',400000,$1), ('claude','redactor',null,600000,$1), ('claude','auditor_llamadas',null,9000000,$1)`, [p.ctx.ahora()]);
  assert.equal(await gastoMesUsd(p.ctx), 1);
  assert.equal((await buscar(p.ctx)).omitida, 'tope_captacion');
  await p.ctx.db.filas(`insert into leads (id, clave, empresa, ciudad, estado_us, estado) values ('a','a','Bluebird Plumbing','Tampa','FL','nuevo')`);
  assert.equal((await investigar(p.ctx)).omitida, 'tope_captacion');
  assert.equal(p.peticiones.length, 0);
  assert.equal(await estadoLead(p, 'a'), 'nuevo');
  await p.cerrar();
});

test('apagada, con freno o sin configurar: ni compra datos ni envía', async () => {
  for (const [caso, motivo] of [[{ env: { CAPTACION_ACTIVA: 'no' } }, 'captacion_apagada'], [{ autorizado: false }, 'configuracion_incompleta'], [{ env: { DIRECCION_POSTAL: '' } }, 'configuracion_incompleta'],
    [{ env: { RAZON_SOCIAL: '' } }, 'configuracion_incompleta'], [{ env: { CORREO_VENTAS: 'Sam <sam@example.com>' } }, 'configuracion_incompleta'], [{ freno: 'freno_captacion' }, 'freno_captacion'], [{ freno: 'freno_general' }, 'freno_general']]) {
    const p = await montarCap(caso);
    if (caso.freno) await p.ctx.fijarAjuste(caso.freno, true);
    const { id } = await listo(p);
    assert.equal((await buscar(p.ctx)).omitida, motivo);
    assert.equal((await enviar(p.ctx)).omitida, motivo);
    assert.equal((await enviarUno(p.ctx, id)).bloqueado, motivo); // también en el último instante
    assert.equal(p.peticiones.length, 0);
    await p.cerrar();
  }
});

test('guardas del envío: cada una bloquea por sí sola', async () => {
  const p = await montarCap(), dia = 86400000, hace = (d) => new Date(p.ctx.ahora().getTime() - d * dia);
  const casos = {
    correo_no_verificado: { lead: { email_veredicto: 'catch_all' } }, verificacion_caducada: { lead: { email_verificado: hace(31) } }, correo_de_otro_dominio: { lead: { email: 'dana@other.example.org' } },
    fuera_de_horario: { lead: { zona_horaria: 'Pacific/Honolulu' } }, lead_fuera_de_secuencia: { lead: { estado: 'interesado' } }, sin_aprobacion_del_revisor: { envio: { huella: 'otra' } },
    'contenido:asunto_falso_re': { envio: { asunto: 'Re: your dispatcher post' } }, 'contenido:cifra_sin_hecho': { envio: { cuerpo: `${CUERPO} You lose 37 calls.` } },
  };
  for (const [codigo, c] of Object.entries(casos)) { const { id } = await listo(p, c); assert.equal((await enviarUno(p.ctx, id)).bloqueado, codigo); }
  const sinRevisar = await listo(p, { envio: { revision: JSON.stringify({ aprobado: false, hechos_usados: ['oferta'] }) } });
  assert.equal((await enviarUno(p.ctx, sinRevisar.id)).bloqueado, 'sin_aprobacion_del_revisor');
  const quinto = await listo(p, { paso: 5 });
  assert.equal((await enviarUno(p.ctx, quinto.id)).bloqueado, 'demasiados_toques');
  const cliente = await listo(p);
  await p.ctx.db.filas(`insert into clientes (id, nombre_negocio, email) values ('c1','X',$1)`, [`otra@${cliente.l.dominio}`]);
  assert.equal((await enviarUno(p.ctx, cliente.id)).bloqueado, 'ya_es_cliente');
  assert.equal(p.correos().length, 0);
  await p.cerrar();
});

test('fin de semana y noche: no se escribe', () => {
  const h = (d, z = 'America/New_York') => enHorario(new Date(d), z);
  assert.equal(h('2026-12-28T18:00:00Z'), true); assert.equal(h('2026-12-27T18:00:00Z'), false); assert.equal(h('2026-12-28T12:00:00Z'), false);
  assert.equal(h('2026-12-28T15:00:00Z', 'America/Los_Angeles'), false); assert.equal(h('2026-12-28T18:00:00Z', null), false);
});

test('supresión: correo, dominio y subdominio; los gratuitos no arrastran el dominio', async () => {
  const p = await montarCap();
  const a = await listo(p), b = await listo(p);
  await p.ctx.db.filas(`insert into supresion (valor, motivo) values ($1,'x'), ($2,'x')`, [a.l.email, b.l.dominio]);
  for (const x of [a, b]) assert.equal((await enviarUno(p.ctx, x.id)).bloqueado, 'suprimido');
  assert.equal(await suprimido(p.ctx.db, `x@mail.${b.l.dominio}`), true);
  assert.equal(await suprimir(p.ctx, 'gmail.com', 'x'), false);
  await suprimir(p.ctx, 'one@gmail.com', 'x');
  assert.equal(await suprimido(p.ctx.db, 'two@gmail.com'), false);
  await p.cerrar();
});

test('contenido: lo que el redactor no puede colar', async () => {
  const p = await montarCap(), { l } = await listo(p), hechos = hechosDe({ ...l, senal: JSON.parse(l.senal) });
  const r = (o) => revisarContenido({ asunto: 'An AI receptionist for your office', cuerpo: CUERPO, hechosUsados: ['oferta'], ...o }, { hechos, config: p.ctx.config, empresa: l.empresa });
  assert.deepEqual(r({}), []);
  assert.deepEqual(r({ cuerpo: `${CUERPO} It costs $297 a month after a 14-day trial.` }), []);
  const mal = { asunto_enganoso: { asunto: 'Your invoice from last week' }, estilo_spam: { asunto: 'Try our receptionist now!' }, cuerpo_longitud: { cuerpo: 'Hi Dana, Bluebird.' }, no_es_texto_plano: { cuerpo: `${CUERPO} <b>now</b>` },
    enlace_en_el_texto: { cuerpo: `${CUERPO} See www.example.com` }, telefono_en_el_texto: { cuerpo: `${CUERPO} Call 813-555-0142` }, hueco_sin_rellenar: { cuerpo: `${CUERPO} [Name]` }, promesa_o_prueba_inventada: { cuerpo: `${CUERPO} Trusted by many shops.` },
    experiencia_falsa: { cuerpo: `${CUERPO} I called your office yesterday.` }, cifra_sin_hecho: { cuerpo: `${CUERPO} Shops lose 62% of calls.` }, cantidad_sin_hecho: { cuerpo: `${CUERPO} Hundreds of shops use it.` }, sin_hecho_propio: { hechosUsados: ['inventado'] },
    no_nombra_a_la_empresa: { cuerpo: CUERPO.replace('Bluebird Plumbing', 'Your company') }, asunto_longitud: { asunto: 'A'.repeat(10) + ' word'.repeat(20) } };
  for (const [m, o] of Object.entries(mal)) assert.ok(r(o).includes(m), `${m}: ${r(o)}`);
  await p.cerrar();
});

test('un texto que falla vuelve al redactor con correcciones y a la tercera se abandona', async () => {
  const p = await montarCap(); let vistos = [];
  const { l } = await listo(p); await p.ctx.db.filas('delete from envios');
  await redactar(p.ctx);
  await trabajar(p.ctx, { redactor: (t) => { vistos.push(t.entrada.correcciones); return { asunto: 'Re: hello there', cuerpo: CUERPO, hechos_usados: ['oferta'] }; } });
  assert.equal(vistos.length, 3); assert.match(vistos[1][0], /asunto_falso_re/);
  assert.equal(await estadoLead(p, l.id), 'perdido');
  assert.equal(p.correos().length, 0);
  await p.cerrar();
});

test('el revisor puede rechazar y su rechazo impide el envío', async () => {
  const p = await montarCap(); await listo(p); await p.ctx.db.filas('delete from envios');
  await redactar(p.ctx);
  await trabajar(p.ctx, { revisor: () => ({ aprobado: false, motivos: ['Sounds like an application'] }) });
  assert.equal((await enviar(p.ctx)).enviados, 0);
  assert.equal(p.correos().length, 0);
  await p.cerrar();
});

test('rampa: 3 al día la primera semana, 5 la segunda, y nunca más del máximo', async () => {
  assert.deepEqual([0, 4, 5, 10, 15, 50].map((d) => topeDelDia(d, 15)), [3, 3, 5, 8, 12, 15]);
  assert.equal(topeDelDia(50, 10), 10); assert.equal(topeDelDia(0, 2), 2);
  const p = await montarCap();
  const ids = []; for (let i = 0; i < 4; i++) ids.push((await listo(p)).id);
  // A la vez, para comprobar que el cupo se cuenta bajo cerrojo.
  const r = await Promise.all(ids.map((id) => enviarUno(p.ctx, id)));
  assert.equal(r.filter((x) => x.enviado).length, 3); assert.equal(r.filter((x) => x.bloqueado === 'cupo_diario').length, 1);
  p.avanzar(1440);
  assert.equal((await cupoHoy(p.ctx)).libres, 3);
  await p.cerrar();
});

test('48 h entre toques y no se repite el mismo envío', async () => {
  const p = await montarCap(), { l, id } = await listo(p);
  assert.equal((await enviarUno(p.ctx, id)).enviado, true);
  assert.ok((await enviarUno(p.ctx, id)).bloqueado);
  const cuerpo = `${CUERPO} Second note.`, asunto = 'What it does on a call';
  await p.ctx.db.filas(`insert into envios (id, lead_id, paso, asunto, cuerpo, estado, revision, huella) values ('e2',$1,2,$2,$3,'aprobado','{"aprobado":true,"hechos_usados":["oferta"]}',$4)`, [l.id, asunto, cuerpo, huella(asunto, cuerpo)]);
  p.avanzar(47 * 60);
  assert.equal((await enviarUno(p.ctx, 'e2')).bloqueado, 'menos_de_48_h');
  p.avanzar(2 * 60);
  assert.equal((await enviarUno(p.ctx, 'e2')).enviado, true);
  assert.equal(p.correos().length, 2);
  await p.cerrar();
});

test('fallo al enviar: se repite solo si seguro que no salió; ante la duda, nunca', async () => {
  let n = 0;
  const p = await montarCap({ respuestas: { [RESEND]: () => { n++; if (n === 1) return { estado: 503 }; if (n === 3) throw new Error('conexión cortada'); if (n === 4) return { estado: 550 }; return { json: { id: 're_x' } }; } } });
  const a = await listo(p);
  assert.ok((await enviarUno(p.ctx, a.id)).error);
  assert.equal(await estadoEnvio(p, a.id), 'enviando');
  p.avanzar(15); await enviar(p.ctx);
  assert.deepEqual(p.correos()[0].cuerpo, p.correos()[1].cuerpo);
  assert.equal(await estadoEnvio(p, a.id), 'enviado');
  const b = await listo(p); await enviarUno(p.ctx, b.id);
  assert.equal(await estadoEnvio(p, b.id), 'fallido');
  const c = await listo(p); await enviarUno(p.ctx, c.id);
  assert.equal(await estadoEnvio(p, c.id), 'rebotado'); assert.ok(await suprimido(p.ctx.db, c.l.email));
  // Caída del proceso tras reservar: sin constancia de que no salió, no se repite.
  await p.ctx.db.filas(`update envios set estado='enviando', error=null where id=$1`, [a.id]);
  p.avanzar(15); await enviar(p.ctx);
  assert.equal(await estadoEnvio(p, a.id), 'fallido'); assert.equal(n, 4);
  await p.cerrar();
});

test('buzón: una respuesta para la secuencia, un rebote suprime y la posición avanza', async () => {
  const p = await montarCap(), a = await listo(p), b = await listo(p);
  await enviarUno(p.ctx, a.id); await enviarUno(p.ctx, b.id);
  const pid = (await p.ctx.db.una('select proveedor_id from envios where id=$1', [b.id])).proveedor_id;
  const base = { cabeceras: {}, autenticacion: {}, html: null, rebote: null };
  const vistos = [];
  p.ctx.buzon.leer = async (d) => { vistos.push(d); return { posicion: { validez: '1', uid: 9 }, mensajes: d ? [] : [
    { ...base, uid: 8, id: '<r1@x>', de: a.l.email, asunto: 'Re: hi', texto: 'How much is it?' },
    { ...base, uid: 9, id: '<r2@x>', de: 'mailer-daemon@x.net', asunto: 'Undelivered', texto: '', rebote: { para: b.l.email, permanente: true, original: pid } }] }; };
  await leerBuzon(p.ctx); p.avanzar(49 * 60); await leerBuzon(p.ctx);
  assert.deepEqual((await p.ctx.db.filas('select id from envios where entregado is not null')).map((x) => x.id), [a.id]);
  assert.deepEqual(vistos, [null, { validez: '1', uid: 9 }]);
  assert.equal(await estadoLead(p, a.l.id), 'respondio');
  assert.equal(await estadoEnvio(p, b.id), 'rebotado'); assert.ok(await suprimido(p.ctx.db, b.l.email));
  await p.cerrar();
});

test('baja: abrir el enlace no la hace, el botón y el POST de Gmail sí, y es definitiva', async () => {
  const p = await montarCap(), { l, id } = await listo(p), u = `/unsubscribe/${tokenBaja(p.ctx, l.id)}`;
  assert.match((await p.pedir('GET', u)).cuerpo, /<form method="post"/);
  assert.equal(await suprimido(p.ctx.db, l.email), false);
  const r = await p.pedir('POST', u, { cuerpo: 'List-Unsubscribe=One-Click' });
  assert.equal(r.estado, 200); assert.match(r.cuerpo, /unsubscribed/);
  assert.equal(await suprimido(p.ctx.db, `other@${l.dominio}`), true);
  assert.equal(await estadoLead(p, l.id), 'baja');
  assert.ok((await enviarUno(p.ctx, id)).bloqueado);
  assert.equal((await p.pedir('POST', u)).estado, 200); // repetir no falla
  assert.equal((await p.pedir('POST', `/unsubscribe/${l.id}.falso`)).estado, 404);
  assert.equal(await leadPorToken(p.ctx, l.token), null);
  await p.cerrar();
});

test('451: quien pidió no aparecer queda suprimido y no se prueba otro proveedor', async () => {
  const p = await montarCap();
  await buscar(p.ctx); await investigar(p.ctx); await trabajar(p.ctx);
  p.respuestas['treg.people.email.find:free'] = { estado: 451, cabeceras: { 'x-treg-error-code': 'opted_out' }, json: {} };
  const antes = p.peticiones.length, r = await contactar(p.ctx);
  assert.equal(r.baja_451, 3);
  assert.equal(p.peticiones.slice(antes).filter((x) => x.herramienta === 'treg.people.email.find').length, 0);
  assert.equal(await suprimido(p.ctx.db, 'dana@bluebird.example.com'), true);
  assert.equal((await p.ctx.db.filas(`select 1 as x from leads where estado='baja'`)).length, 3);
  await p.cerrar();
});

test('solo `valid`: un catch-all no pasa a contacto, y lo caducado se vuelve a verificar', async () => {
  const p = await montarCap();
  await buscar(p.ctx); await investigar(p.ctx); await trabajar(p.ctx); await contactar(p.ctx);
  assert.equal((await p.ctx.db.una(`select motivo_descarte as m from leads where empresa like 'Cactus%'`)).m, 'sin_correo_valido');
  const l = await p.ctx.db.una(`select * from leads where empresa like 'Bluebird%'`);
  assert.equal(l.estado, 'con_contacto'); assert.match(l.codigo_demo, /^\d{6}$/); assert.equal((await leadPorCodigo(p.ctx, l.codigo_demo)).id, l.id);
  assert.deepEqual(l.perfil_demo.servicios, ['Drain cleaning', 'Water heater repair']); // "Pool heating" no estaba en su web
  await p.ctx.db.filas('update leads set email_verificado=$1', [new Date('2026-11-01')]);
  p.respuestas['treg.people.email.verify:free'] = { json: { output: { status: 'invalid' } } };
  await reverificar(p.ctx);
  assert.equal(await estadoLead(p, l.id), 'perdido');
  await p.cerrar();
});

test('perfil: precios y horarios solo si la cita está en la web', () => {
  const lead = { empresa: 'X', oficio: 'hvac', sitio: { texto: 'Open Monday 8:00 AM to 5:00 PM. Service call $89.' } }, vacio = { servicios: [], ciudades: [], zips: ['33602'], politicas: [], emergencias: { atiende: true, cita: 'emergency day and night' }, espanol: { habla: false, cita: '' } };
  const p = perfilDesde({ ...vacio, tarifas: [{ servicio: 'Visit', texto: '$89', cita: 'Service call $89' }, { servicio: 'Visit', texto: '$49', cita: 'Service call $89' }], horario: [{ dia: 'lun', abre: '08:00', cierra: '17:00', cita: 'Monday 8:00 AM to 5:00 PM' }, { dia: 'sab', abre: '08:00', cierra: '12:00', cita: 'Saturday 8 to 12' }] }, lead);
  assert.equal(p.tarifas.length, 1); assert.deepEqual(p.horario.lun, [['08:00', '17:00']]); assert.deepEqual(p.horario.sab, []); assert.deepEqual(p.zona.zips, []); assert.equal(p.emergencias.atiende, false);
});

test('webhook: firma mala, vieja o repetida', async () => {
  const p = await montarCap(), e = { type: 'email.delivered', data: { email_id: 'x', to: ['a@b.example.com'] } };
  assert.equal((await webhook(p, e, { firma: 'mala' })).estado, 401);
  assert.equal((await webhook(p, e, { ts: Math.floor(p.ctx.ahora() / 1000) - 600 })).estado, 401);
  assert.equal((await p.pedir('POST', '/webhooks/resend', { cuerpo: e })).estado, 401);
  assert.equal((await webhook(p, e, { id: 'igual' })).estado, 200); assert.equal((await webhook(p, e, { id: 'igual' })).estado, 200);
  assert.equal((await p.ctx.db.filas(`select 1 as x from eventos_externos where origen='resend'`)).length, 1);
  await p.cerrar();
});

test('entregas, rebotes y quejas: suprimen y frenan solas', async () => {
  const p = await montarCap(), ev = (tipo, id, extra = {}) => webhook(p, { type: `email.${tipo}`, data: { email_id: id, ...extra } });
  const a = await listo(p), b = await listo(p), c = await listo(p);
  for (const x of [a, b, c]) await enviarUno(p.ctx, x.id);
  const prov = async (x) => (await p.ctx.db.una('select proveedor_id as i from envios where id=$1', [x.id])).i;
  await ev('delivered', await prov(a)); await ev('bounced', await prov(a), { bounce: { type: 'Transient' } });
  assert.equal(await estadoEnvio(p, a.id), 'enviado');
  await ev('bounced', await prov(a), { bounce: { type: 'Permanent' } });
  assert.equal(await estadoEnvio(p, a.id), 'rebotado'); assert.equal(await suprimido(p.ctx.db, a.l.email), true);
  assert.equal(await p.ctx.ajuste('freno_captacion', false), false); // uno solo puede ser azar
  await ev('bounced', await prov(b), { bounce: { type: 'Permanent' } });
  assert.equal(await p.ctx.ajuste('freno_captacion'), true);
  assert.equal((await p.ctx.ajuste('motivo_freno_captacion')).por, 'captacion');
  await p.ctx.fijarAjuste('freno_captacion', false);
  p.avanzar(1440); const d = await listo(p);
  assert.equal((await enviarUno(p.ctx, d.id)).bloqueado, 'salud_del_dominio'); // soltar el freno sin revisar no basta
  await p.ctx.fijarAjuste('captacion_salud_desde', p.ctx.ahora().toISOString());
  await p.ctx.fijarAjuste('motivo_freno_captacion', null);
  await ev('complained', await prov(c));
  assert.equal(await p.ctx.ajuste('freno_captacion'), true); assert.equal(await suprimido(p.ctx.db, `x@${c.l.dominio}`), true);
  assert.ok((await p.ctx.ajuste('alertas_operador')).length >= 2);
  await p.cerrar();
});

test('una respuesta para la secuencia antes de clasificarla', async () => {
  const p = await montarCap(), { l, id } = await listo(p);
  await enviarUno(p.ctx, id);
  assert.equal((await recibir(p, { de: l.email, texto: 'Who is this?\n\nOn Mon, Dec 28, 2026 at 1:00 PM Sam <sam@out.example.com> wrote:\n> Unsubscribe (we will not write again): https://x' })).estado, 200);
  assert.equal(await estadoLead(p, l.id), 'respondio');
  assert.equal(await suprimido(p.ctx.db, l.email), false); // el "Unsubscribe" citado es nuestro
  await trabajar(p.ctx, { respondedor: () => ({ clasificacion: 'question', respuesta: 'This is an automated email written with AI for Afterhours Desk, an AI phone receptionist for plumbing and HVAC companies.', volver: null, accion: 'ninguna' }) });
  const m = p.correos().at(-1).cuerpo;
  assert.match(m.subject, /^Re: /); assert.match(m.text, /\/demo\//); assert.match(m.text, /Unsubscribe: /); assert.ok(m.headers['In-Reply-To']);
  p.avanzar(4 * 1440); await p.ctx.db.filas(`update leads set estado='en_secuencia'`); // aunque alguien lo devuelva a mano
  const e = await p.ctx.db.una('select * from envios where id=$1', [id]);
  await p.ctx.db.filas(`insert into envios (id, lead_id, paso, asunto, cuerpo, estado, revision, huella) values ('e2',$1,2,$2,$3,'aprobado','{"aprobado":true,"hechos_usados":["oferta"]}',$4)`, [l.id, e.asunto, e.cuerpo, huella(e.asunto, e.cuerpo)]);
  assert.equal((await enviarUno(p.ctx, 'e2')).bloqueado, 'ya_respondio');
  await p.cerrar();
});

test('"stop" y amenazas legales: supresión inmediata, sin modelo y sin contestar', async () => {
  const p = await montarCap(), a = await listo(p), b = await listo(p);
  await recibir(p, { de: a.l.email, texto: 'Please remove me from your list.' });
  await recibir(p, { de: b.l.email, texto: 'My attorney will be in touch.' });
  for (const x of [a, b]) assert.equal(await suprimido(p.ctx.db, x.l.email, x.l.dominio), true);
  assert.equal((await p.ctx.db.filas('select 1 as x from tareas_agente')).length, 0); assert.equal(p.correos().length, 0);
  assert.equal((await p.ctx.ajuste('alertas_operador')).length, 1);
  assert.deepEqual((await p.ctx.db.filas('select estado from respuestas order by creado, clasificacion')).map((x) => x.estado).sort(), ['cerrada', 'escalada']);
  assert.equal(reglaRapida('STOP'), 'unsubscribe'); assert.equal(reglaRapida('Can it stop calls after 9?'), null);
  assert.equal(sinCita('Hi\nOn Mon, Dec 28 X wrote:\n> y'), 'Hi');
  await p.cerrar();
});

test('ausencia automática: ni para la secuencia para siempre ni recibe contestación', async () => {
  const p = await montarCap(), { l, id } = await listo(p); await enviarUno(p.ctx, id);
  await recibir(p, { de: l.email, texto: 'I am out until Monday. For legal questions call our attorney.', cabeceras: { 'Auto-Submitted': 'auto-replied' } });
  const x = await p.ctx.db.una('select * from leads where id=$1', [l.id]);
  assert.equal(x.estado, 'en_secuencia'); assert.ok(new Date(x.proxima_accion) - p.ctx.ahora() >= 7 * 86400000);
  assert.equal(p.correos().length, 1); assert.equal(await suprimido(p.ctx.db, l.email), false);
  await p.cerrar();
});

test('contestación automática: las guardas escalan lo que no está en la hoja', async () => {
  const p = await montarCap();
  for (const respuesta of ['We can give you a discount if you sign up this week, just tell us.', 'It works for shops with 83 trucks and saves plenty of time.', 'Of course, see https://malo.example.com for all the details.', null]) {
    const { l } = await listo(p); const antes = p.correos().length;
    await recibir(p, { de: l.email, texto: 'Is this a person or a bot?' });
    await trabajar(p.ctx, { respondedor: () => ({ clasificacion: 'question', respuesta, volver: null, accion: 'ninguna' }) });
    assert.equal(p.correos().length, antes); assert.equal((await p.ctx.db.una('select estado from respuestas where lead_id=$1', [l.id])).estado, 'escalada');
  }
  await p.cerrar();
});

test('soporte: el enlace de la cuenta va al correo registrado y un remitente falso no es cliente', async () => {
  const p = await montarCap();
  await p.ctx.db.filas(`insert into clientes (id, nombre_negocio, email, estado) values ('cli_1','Bluebird','owner@bird.example.net','activo')`);
  const r = () => ({ clasificacion: 'customer_support', respuesta: null, volver: null, accion: 'enlace_panel' });
  await recibir(p, { de: 'owner@bird.example.net', texto: 'How do I cancel?', asunto: 'Help' }); await trabajar(p.ctx, { respondedor: r });
  assert.deepEqual(p.correos()[0].cuerpo.to, ['owner@bird.example.net']); assert.match(p.correos()[0].cuerpo.text, /https:\/\/app\.example\.com\//);
  await recibir(p, { de: 'owner@bird.example.net', texto: 'Send me the link', asunto: 'Help', auth: { spf: 'fail', dkim: 'fail', dmarc: 'fail' } }); await trabajar(p.ctx, { respondedor: r });
  assert.equal(p.correos().length, 1);
  await p.cerrar();
});

test('webhook que falla al leer el cuerpo se guarda y la rutina lo repite una sola vez', async () => {
  const p = await montarCap(), { l } = await listo(p), k = 'GET api.resend.com/emails/receiving/in_z';
  p.respuestas[k] = { estado: 500 };
  await webhook(p, { type: 'email.received', data: { email_id: 'in_z', from: l.email, subject: 'x' } });
  assert.equal((await p.ctx.db.una(`select estado from eventos_externos`)).estado, 'error');
  p.respuestas[k] = { json: { from: l.email, subject: 'x', text: 'unsubscribe', headers: {} } };
  const { repetirEventos } = await import('../src/captacion/entrantes.js');
  await repetirEventos(p.ctx); await repetirEventos(p.ctx);
  assert.equal((await p.ctx.db.filas('select 1 as x from respuestas')).length, 1); assert.equal(await estadoLead(p, l.id), 'baja');
  await p.cerrar();
});

test('registrarInteres: un solo correo, para la secuencia y no sirve para bombardear', async () => {
  const p = await montarCap(), { l, id } = await listo(p);
  for (let i = 0; i < 2; i++) await registrarInteres(p.ctx, { leadId: l.id, email: l.email, nombre: 'Dana', origen: 'demo' });
  assert.equal(p.correos().length, 1); assert.match(p.correos()[0].cuerpo.text, new RegExp(l.token));
  assert.equal(await estadoLead(p, l.id), 'interesado'); assert.ok((await enviarUno(p.ctx, id)).bloqueado);
  const n = await registrarInteres(p.ctx, { email: 'new@shop.example.org', origen: 'llamada_demo' });
  assert.equal(n.registrado, true); assert.equal((await registrarInteres(p.ctx, {})).registrado, false);
  for (let i = 0; i < 65; i++) await registrarInteres(p.ctx, { email: `v${i}@shop.example.org` });
  assert.equal(p.correos().length, 60);
  await p.cerrar();
});

test('guías y socios: páginas públicas, fuentes y formulario', async () => {
  const p = await montarCap({ env: { SOCIOS_ACTIVO: 'si' } });
  assert.ok(!rutasSeo({}).includes('/partners'));
  assert.equal(rutasSeo(p.ctx.config).length, GUIAS.length + 2);
  for (const r of rutasSeo(p.ctx.config)) {
    const x = await p.pedir('GET', r); assert.equal(x.estado, 200, r); assert.match(x.cuerpo, /<h1>/); assert.doesNotMatch(x.cuerpo, /undefined|\{(mensual|marca|instalacion|minutos|prueba)\}|<script/);
  }
  for (const g of GUIAS) { assert.ok(g.fuentes.length || g.propio, g.slug); assert.ok(g.descripcion.length <= 170, g.slug); assert.ok(g.fuentes.every((f) => f.url.startsWith('https://') && f.cita)); }
  assert.equal((await p.pedir('GET', '/guides/nada')).estado, 404);
  assert.equal((await p.pedir('POST', '/partners', { cuerpo: 'name=A&email=mal&agency=B' })).estado, 422);
  assert.match((await p.pedir('POST', '/partners', { cuerpo: 'name=A&email=a%40agency.example.com&agency=B' })).cuerpo, /Thank you/);
  assert.match(p.correos()[0].cuerpo.text, /\/partners/);
  await p.pedir('POST', '/partners', { cuerpo: 'name=A&email=b%40agency.example.com&agency=B&url2=spam' });
  assert.equal(p.correos().length, 1);
  const pedirSocio = (n) => p.pedir('POST', '/partners', { cuerpo: `name=A&email=v${n}%40agency.example.com&agency=B` });
  for (let i = 0; i < 4; i++) assert.equal((await pedirSocio(i)).estado, 200);
  assert.equal((await pedirSocio(9)).estado, 429); assert.equal(p.correos().length, 5);
  await p.cerrar();
});

test('editor: una guía de la base solo se publica con citas reales y sin cifras nuevas', async () => {
  const p = await montarCap(), base = GUIAS.find((g) => g.slug === 'conditional-call-forwarding');
  const cita = 'Dial star seventy one and the number to forward', textos = Object.fromEntries(base.fuentes.map((f) => [f.url, `Help page. ${cita}. More text.`]));
  const completa = { ...base, fuentes: base.fuentes.map((f) => ({ ...f, cita })) };
  assert.deepEqual(revisarGuia(completa, { base, textos }), []);
  assert.ok(revisarGuia(base, { base, textos }).some((m) => m.startsWith('cita_no_encontrada')));
  const mala = { ...completa, entrada: `${base.entrada} It works in 93 percent of cases.` };
  assert.ok(revisarGuia(mala, { base, textos }).some((m) => m.startsWith('cifras_sin_fuente')));
  const tarea = (id) => ({ id, entrada: { guia: base, textos: Object.entries(textos).map(([url, texto]) => ({ url, texto })) } });
  p.avanzar(3 * 1440);
  await recibirGuia(p.ctx, tarea('t1'), { guia: mala });
  assert.equal((await guiaVigente(p.ctx, base.slug)).entrada, base.entrada);
  await recibirGuia(p.ctx, tarea('t2'), { guia: { ...completa, entrada: `${base.entrada} Checked again.` } });
  assert.match((await guiaVigente(p.ctx, base.slug)).entrada, /Checked again/);
  await p.cerrar();
});

test('decisiones: tabla, muestra mínima y cambio de señal', async () => {
  assert.equal(decidir({ entregados: 59, conversaciones: 0, demos: 0 }).accion, 'esperar');
  assert.equal(decidir({ entregados: 60, conversaciones: 5, demos: 3 }).accion, 'cambiar_senal');
  assert.equal(decidir({ entregados: 60, conversaciones: 8, demos: 0 }).accion, 'cambiar_muestra');
  assert.equal(decidir({ entregados: 60, conversaciones: 8, demos: 4, altas: 0, pagan: 0 }).accion, 'recomendar_oferta');
  const v = (variante, n, si) => ({ variante, n, si });
  assert.equal(comparar(v('A', 40, 10), v('B', 40, 0)).concluye, false); assert.equal(comparar(v('A', 200, 10), v('B', 200, 8)).concluye, false); assert.equal(comparar(v('A', 200, 24), v('B', 200, 6)).gana, 'A');
  const p = await montarCap();
  for (let i = 0; i < 60; i++) await listo(p, { envio: { estado: 'enviado', entregado: p.ctx.ahora(), variante: 'A' } });
  assert.equal((await aprender(p.ctx)).decision.accion, 'cambiar_senal');
  assert.equal(await p.ctx.ajuste('captacion_senal'), 'abierto_24h');
  assert.equal((await aprender(p.ctx)).decision.accion, 'esperar'); // la etapa nueva empieza de cero
  const e = await embudo(p.ctx);
  assert.equal(e.total.entregados, 60); assert.equal(e.porSenal[0].senal, 'oferta_empleo');
  await p.cerrar();
});

test('señal de reserva: fichas abiertas 24 horas', async () => {
  const p = await montarCap(); await p.ctx.fijarAjuste('captacion_senal', 'abierto_24h');
  p.respuestas['treg.google.serp.maps:free'] = { json: { output: { places: [{ name: 'Northside Heating & Cooling', category: 'HVAC contractor', city: 'Columbus', region: 'Ohio', country: 'US', website: 'https://northside.example.net', review_count: 90, hours: Object.fromEntries('abcdefg'.split('').map((d) => [d, 'Open 24 hours'])) }, { name: 'Dayshift Plumbing', category: 'Plumber', region: 'Ohio', country: 'US', website: 'https://day.example.net', review_count: 90, hours: { a: '8 AM to 5 PM' } }] } } };
  assert.equal((await buscar(p.ctx)).nuevos, 1);
  await investigar(p.ctx); await trabajar(p.ctx); await contactar(p.ctx);
  const l = await p.ctx.db.una('select * from leads');
  assert.equal(l.estado, 'con_contacto'); assert.ok(hechosDe(l).some((h) => h.id === 'abierto_24h'));
  await p.cerrar();
});

const correoDe = (uid, o) => ({ cabeceras: {}, autenticacion: {}, html: null, rebote: null, uid, id: `<m${uid}@x.example>`, asunto: 'Re: hello', ...o });
const conBuzon = (p, ms) => { p.ctx.buzon.leer = async (d) => ({ posicion: { validez: '1', uid: 99 }, mensajes: ms.filter((m) => m.uid > (d?.uid ?? 0)) }); };

test('baja desde otra dirección o por una lista: se reconoce y calla a la empresa', async () => {
  const p = await montarCap(), a = await listo(p), b = await listo(p);
  await enviarUno(p.ctx, a.id); await enviarUno(p.ctx, b.id);
  await p.ctx.db.filas(`update envios set proveedor_id='<orig@out.example.com>' where id=$1`, [a.id]);
  conBuzon(p, [correoDe(5, { de: 'dana.personal@gmail.com', texto: 'Unsubscribe me', cabeceras: { 'in-reply-to': '<orig@out.example.com>' } }),
    correoDe(6, { de: b.l.email, texto: 'Unsubscribe. Do not contact us again.', cabeceras: { precedence: 'list' } })]);
  await leerBuzon(p.ctx);
  for (const x of [a, b]) { assert.equal(await estadoLead(p, x.l.id), 'baja'); assert.ok(await suprimido(p.ctx.db, x.l.email)); }
  await p.cerrar();
});

test('buzón: un emoji cortado o un correo que falla no tapan las bajas; sin leer el buzón no se envía', async () => {
  const p = await montarCap(), { l, id } = await listo(p); await enviarUno(p.ctx, id);
  conBuzon(p, [correoDe(5, { de: 'x@someone.example', texto: `${'a'.repeat(3999)}\u{1F600} hola` }),
    { ...correoDe(6, { de: 'y@someone.example' }), get texto() { throw new Error('ilegible'); } }, correoDe(7, { de: l.email, texto: 'Unsubscribe' })]);
  await assert.rejects(leerBuzon(p.ctx)); await assert.rejects(leerBuzon(p.ctx)); await leerBuzon(p.ctx);
  assert.ok(await suprimido(p.ctx.db, l.email));
  await p.ctx.db.filas(`insert into rutinas (nombre, ultima, ultima_ok) values ('captacion-buzon',$1,$2)`, [p.ctx.ahora(), new Date(p.ctx.ahora().getTime() - 2 * 3600000)]);
  assert.equal((await enviar(p.ctx)).omitida, 'buzon_sin_leer');
  await p.cerrar();
});

test('contestación: si se cae tras enviar, no se manda dos veces', async () => {
  const p = await montarCap(), { l, id } = await listo(p); await enviarUno(p.ctx, id);
  conBuzon(p, [correoDe(5, { de: l.email, texto: 'How much is it?' })]); await leerBuzon(p.ctx);
  const f = await p.ctx.db.una('select * from respuestas'), r = { clasificacion: 'question', respuesta: 'Hi Dana, the setup is $299 and then $297 per month after a trial that asks for a card.', volver: null };
  const filas = p.ctx.db.filas; let roto = true;
  p.ctx.db.filas = async (q, v) => { if (roto && /set clasificacion=\$2, estado=\$3/.test(q)) { roto = false; throw new Error('conexión perdida'); } return filas(q, v); };
  const n = p.correos().length;
  await assert.rejects(aplicarRespuesta(p.ctx, f, r)); await aplicarRespuesta(p.ctx, f, r);
  assert.equal(p.correos().length, n + 1);
  await p.cerrar();
});
