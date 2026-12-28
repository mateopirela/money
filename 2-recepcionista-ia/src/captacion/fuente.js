// De una señal pública a un lead con contacto verificado. Cada paso descarta con código antes de gastar en el siguiente.
import { nuevoId, e164, emailValido, hash } from '../nucleo/util.js';
import { DIA, norm, filtrarOferta, filtrarFicha, esFranquiciaWeb, oficioDe, dominioDe, dominioCorreo, siglaEstado, zonaDeEstado, diaLocal, lugar, parecido, VIGENCIA_VERIFICACION } from './reglas.js';
import { faltaParaEnviar } from './guardas.js';
import { alertar, comprar, gastoMesUsd, nuevoCodigo, nuevoToken, parada, recortar, suprimido, suprimir } from './comun.js';

// crawl4ai.jobs.search: pide solo puesto y lugar (lo que tenemos), 99,9 % de respuestas, $0,00015 por llamada con LinkedIn,
// Indeed y Glassdoor juntos. hirebase trae el dominio, pero cuesta $0,00175 por fila: es el respaldo si la primera cae.
export const BUSQUEDAS = ['hvac customer service representative', 'plumbing dispatcher', 'hvac dispatcher', 'plumbing customer service representative',
  'heating and air conditioning receptionist', 'plumbing office call taker', 'hvac call center representative', 'plumbing heating cooling csr'];
export const CIUDADES = ['Tampa, FL', 'Phoenix, AZ', 'Charlotte, NC', 'San Antonio, TX', 'Columbus, OH', 'Nashville, TN', 'Kansas City, MO', 'Denver, CO',
  'Atlanta, GA', 'Indianapolis, IN', 'Las Vegas, NV', 'Oklahoma City, OK', 'Raleigh, NC', 'Jacksonville, FL', 'Louisville, KY', 'Sacramento, CA'];
export const SENALES = ['oferta_empleo', 'abierto_24h'];

// Sin forma de enviar no se compra ni un dato.
const impide = async (ctx) => await parada(ctx) ?? ((await faltaParaEnviar(ctx)).length ? 'configuracion_incompleta' : null);
const diaDelAno = (d) => Math.floor(d.getTime() / DIA);

/** Una vez al día. No busca si hay leads de sobra esperando turno: los datos caducan y cuestan. */
export async function buscar(ctx) {
  const freno = await impide(ctx);
  if (freno) return { omitida: freno };
  const senal = await ctx.ajuste('captacion_senal', SENALES[0]);
  if (!SENALES.includes(senal)) return { omitida: 'sin_senal' };
  if (await gastoMesUsd(ctx) >= ctx.config.topeCaptacionMesUsd) return { omitida: 'tope_captacion' };
  const { n } = await ctx.db.una(`select count(*)::int as n from leads where estado in ('nuevo','calificado','con_contacto')`);
  if (n >= ctx.config.maxCorreosDia * 10) return { omitida: 'cola_llena', n };
  return senal === 'oferta_empleo' ? buscarOfertas(ctx) : buscarAbiertos(ctx);
}

async function buscarOfertas(ctx) {
  const ahora = ctx.ahora(), hoy = diaLocal(ahora), i = diaDelAno(ahora) * 2;
  const r = { vistas: 0, nuevos: 0, descartados: 0, errores: 0 };
  for (const q of [BUSQUEDAS[i % BUSQUEDAS.length], BUSQUEDAS[(i + 1) % BUSQUEDAS.length]]) {
    let filas = [];
    try { filas = await pedirOfertas(ctx, q, hoy); } catch (e) {
      if (e.codigo === 'tope_captacion' || e.codigo === 'tope_diario') return { ...r, omitida: e.codigo };
      r.errores++; r.error = e.message; continue;
    }
    for (const o of filas) { r.vistas++; const x = await guardarOferta(ctx, o); if (x) r[x]++; }
  }
  if (r.errores === 2) throw new Error(`Ninguna fuente de ofertas respondió: ${r.error}`);
  return r;
}

async function pedirOfertas(ctx, q, hoy) {
  try {
    const x = await comprar(ctx, 'crawl4ai.jobs.search', { gratis: false, maxUsd: 0.001, idem: `cap:of:${hoy}:${q}`,
      datos: { query: q, location: 'United States', posted: 'week', limit: 60 } });
    return (x.datos?.rows ?? []).map((f) => ({ empresa: f.company, titulo: f.title, lugar: f.location, fecha: f.posted, url: f.url, resumen: f.snippet, fuente: f.source }));
  } catch (e) {
    // Regla de treg: solo se cambia de proveedor si falló el proveedor (424, 429, 5xx), nunca si la petición era mala.
    if (!e.reintentable || e.codigo === 'sin_respuesta') throw e;
    const x = await comprar(ctx, 'hirebase.jobs.search', { gratis: false, maxUsd: 0.0176, idem: `cap:hb:${hoy}:${q}`,
      datos: { job_titles: ['dispatcher', 'customer service representative', 'receptionist', 'call taker'], keywords: [/plumb/.test(q) ? 'plumbing' : 'hvac'],
        geo_locations: [{ country: 'United States' }], days_ago: 14, sort_by: 'date_posted', limit: 10 } });
    return (x.datos?.jobs ?? []).map((f) => ({ empresa: f.company_name, titulo: f.job_title, lugar: f.location_raw, fecha: f.date_posted, url: f.application_link, fuente: 'hirebase',
      resumen: recortar(f.requirements_summary, 300), agencia: f.recruiter_agency === true, empleados: f.company_data?.size_range?.min, dominio: dominioDe(f.company_link ?? '') }));
  }
}

export async function guardarOferta(ctx, o) {
  const ahora = ctx.ahora(), f = filtrarOferta(o, ahora), l = lugar(o.lugar);
  const clave = `n:${norm(o.empresa)}:${l?.estado ?? '?'}`;
  if (!norm(o.empresa)) return null;
  const senal = { tipo: 'oferta_empleo', titulo: recortar(o.titulo, 140), fecha: String(o.fecha ?? '').slice(0, 10), lugar: recortar(o.lugar, 100), url: recortar(o.url, 500), fuente: o.fuente, dudoso: f.dudoso ?? false };
  const fila = await insertarLead(ctx, { clave, empresa: recortar(o.empresa, 120), ciudad: l?.ciudad, estado_us: l?.estado, oficio: f.oficio, senal, senal_fecha: f.motivo ? null : new Date(o.fecha), motivo: f.motivo });
  if (fila) return f.motivo ? 'descartados' : 'nuevos';
  // Vuelve a publicar: refresca la fecha si aún no se le ha escrito, o lo recupera si solo falló por antigua.
  if (!f.motivo) await ctx.db.filas(`update leads set senal=$2, senal_fecha=$3, ciudad=$4, estado_us=$5, oficio=$6, actualizado=$7,
      zona_horaria=$8, motivo_descarte=null, estado=case when estado='descartado' then 'nuevo' else estado end
    where clave=$1 and (estado in ('nuevo','calificado','con_contacto') or (estado='descartado' and motivo_descarte='oferta_antigua_o_sin_fecha')) and (senal_fecha is null or senal_fecha < $3)`,
  [clave, JSON.stringify(senal), new Date(o.fecha), l.ciudad, l.estado, f.oficio, ahora, zonaDeEstado(l.estado)]);
  return null;
}

function insertarLead(ctx, l) {
  return ctx.db.una(
    `insert into leads (id, clave, empresa, ciudad, estado_us, oficio, senal, senal_fecha, motivo_descarte, estado, zona_horaria, dominio, telefono, sitio, variante, muestra, creado, actualizado)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17) on conflict (clave) do nothing returning id`,
    [nuevoId('lead'), l.clave, l.empresa, l.ciudad ?? null, l.estado_us ?? null, l.oficio ?? null, JSON.stringify(l.senal), l.senal_fecha ?? null, l.motivo ?? null,
      l.motivo ? 'descartado' : 'nuevo', zonaDeEstado(l.estado_us), l.dominio ?? null, l.telefono ?? null, l.sitio ? JSON.stringify(l.sitio) : null,
      parseInt(hash(l.clave).slice(0, 4), 16) % 2 ? 'A' : 'B', l.muestra ?? 'web', ctx.ahora()]);
}

// Señal de reserva: su ficha pública dice "Open 24 hours". Es un hecho que ellos mismos publican.
async function buscarAbiertos(ctx) {
  const ahora = ctx.ahora(), i = diaDelAno(ahora), r = { vistas: 0, nuevos: 0, descartados: 0 };
  for (const [n, q] of [`plumber ${CIUDADES[i % CIUDADES.length]}`, `hvac contractor ${CIUDADES[(i + 7) % CIUDADES.length]}`].entries()) {
    const x = await comprar(ctx, 'treg.google.serp.maps', { datos: { q, country: 'us' }, maxUsd: 0.003, idem: `cap:24h:${diaLocal(ahora)}:${n}` });
    for (const p of x?.datos?.output?.places ?? []) {
      const f = ficha(p); r.vistas++;
      if (!f.abierto24h || f.resenas < 15 || !f.dominio || !f.estado) { r.descartados++; continue; }
      const m = filtrarFicha({ empresa: f.nombre, estado_us: f.estado }, f);
      const nuevo = await insertarLead(ctx, { clave: f.dominio, empresa: f.nombre, ciudad: f.ciudad, estado_us: f.estado, oficio: m.oficio, dominio: f.dominio, telefono: f.telefono,
        senal: { tipo: 'abierto_24h', url: f.url, fecha: ahora.toISOString().slice(0, 10), dudoso: m.dudoso ?? false }, senal_fecha: ahora, motivo: m.motivo, sitio: { ficha: f } });
      if (nuevo) r[m.motivo ? 'descartados' : 'nuevos']++;
    }
  }
  return r;
}

/** Los proveedores de Maps no usan los mismos nombres de campo: aquí se igualan. */
export function ficha(p) {
  const horas = Array.isArray(p.hours) ? p.hours.map((h) => h.hours) : Object.values(p.hours ?? {});
  return {
    nombre: recortar(p.name ?? p.title, 120), dominio: dominioDe(p.website ?? ''), telefono: e164(p.phone ?? p.phoneNumber), ciudad: p.city ?? null,
    estado: siglaEstado(p.region ?? p.state) ?? lugar(p.address)?.estado ?? null, pais: p.country ?? p.countryCode ?? null,
    categorias: [...new Set([p.category, ...(p.categories ?? [])].filter(Boolean))].slice(0, 12), resenas: Number(p.review_count ?? p.reviewsCount ?? p.ratingCount ?? 0),
    cerrado: p.permanentlyClosed === true || /closed/i.test(p.business_status ?? ''), url: p.url ?? null,
    abierto24h: horas.length >= 6 && horas.filter((h) => /24 hours/i.test(String(h))).length >= 6,
  };
}

const descartar = (ctx, id, motivo) => ctx.db.filas(`update leads set estado='descartado', motivo_descarte=$2, actualizado=$3 where id=$1 and estado in ('nuevo','calificado')`, [id, motivo, ctx.ahora()]);
// Sin saldo o sin cupo no es culpa del lead: se para la ronda y no se le cuenta el intento.
const PASAJERO = (e) => ['tope_captacion', 'tope_diario', 'tope_cliente', 'sin_credencial'].includes(e.codigo) || [402, 403, 429, 503].includes(e.estado);

/** Recorre leads y aísla los fallos: uno roto no para a los demás; a los 5 intentos se descarta. */
async function porLead(ctx, leads, fn) {
  const r = { leads: leads.length, errores: 0 }, inicio = Date.now();
  for (const l of leads) {
    if (Date.now() - inicio > 45000) return { ...r, seguira: true }; // la función del servidor tiene un tiempo máximo
    try { const x = await fn(l) ?? 'ok'; r[x] = (r[x] ?? 0) + 1; } catch (e) {
      if (PASAJERO(e)) return { ...r, omitida: e.codigo };
      if (e.estado === 451) { await optOut(ctx, l); r.baja_451 = (r.baja_451 ?? 0) + 1; continue; }
      r.errores++; r.error = recortar(e.message, 200);
      const f = await ctx.db.una('update leads set intentos=intentos+1, actualizado=$2 where id=$1 returning intentos', [l.id, ctx.ahora()]);
      if (f?.intentos >= 5) await descartar(ctx, l.id, 'proveedor_sin_respuesta');
    }
  }
  return r;
}
// La persona pidió a treg no aparecer. No se busca a otra de la misma empresa ni se prueba otro proveedor.
async function optOut(ctx, l) {
  if (l.dominio) await suprimir(ctx, l.dominio, 'opt_out_451');
  await ctx.db.filas(`update leads set estado='baja', motivo_descarte='opt_out_451', proxima_accion=null, actualizado=$2 where id=$1`, [l.id, ctx.ahora()]);
}

/** nuevo → calificado: ficha de Maps, web propia y encargo del perfil. */
export async function investigar(ctx) {
  const freno = await impide(ctx);
  if (freno) return { omitida: freno };
  const leads = await ctx.db.filas(`select * from leads where estado='nuevo' and not coalesce(sitio ? 'texto', false) order by intentos, senal_fecha desc nulls last limit 8`);
  return porLead(ctx, leads, async (l) => {
    let f = l.sitio?.ficha;
    if (!f) {
      const x = await comprar(ctx, 'treg.google.serp.maps', { datos: { q: `${l.empresa} ${l.ciudad}, ${l.estado_us}`, country: 'us' }, maxUsd: 0.003, idem: `cap:maps:${l.id}`,
        sirve: (d) => d?.output?.places?.length });
      const fichas = (x?.datos?.output?.places ?? []).slice(0, 5).map(ficha);
      f = fichas.sort((a, b) => parecido(l.empresa, b.nombre) - parecido(l.empresa, a.nombre))[0];
    }
    const m = filtrarFicha(l, f);
    if (m.motivo) { await descartar(ctx, l.id, m.motivo); return 'descartados'; }
    if (await suprimido(ctx.db, null, f.dominio)) { await descartar(ctx, l.id, 'suprimido'); return 'descartados'; }
    // Desde aquí la clave es el dominio: dos nombres de la misma empresa son un solo lead.
    const otro = await ctx.db.una('select id from leads where (clave=$1 or dominio=$1) and id<>$2', [f.dominio, l.id]);
    if (otro) { await descartar(ctx, l.id, 'duplicado'); return 'descartados'; }
    const w = await comprar(ctx, 'treg.web.extract', { datos: { url: `https://${f.dominio}/` }, maxUsd: 0.005, idem: `cap:web:${l.id}`, sirve: (d) => textoWeb(d).length > 300 });
    const texto = textoWeb(w?.datos);
    if (texto.length < 300) { await descartar(ctx, l.id, 'web_ilegible'); return 'descartados'; }
    if (esFranquiciaWeb(texto)) { await descartar(ctx, l.id, 'cadena_o_franquicia'); return 'descartados'; }
    const dudoso = l.senal?.dudoso || m.dudoso;
    await ctx.db.filas(`update leads set clave=$2, dominio=$2, telefono=coalesce($3,telefono), oficio=$4, sitio=$5, puntuacion=$6, estado=$7, calificado=case when $7='calificado' then $8::timestamptz end, actualizado=$8 where id=$1`,
      [l.id, f.dominio, f.telefono, m.oficio ?? oficioDe(texto) ?? l.oficio, JSON.stringify({ ficha: f, texto, url: `https://${f.dominio}/`, leido: ctx.ahora().toISOString() }),
        puntuar(l, f, ctx.ahora()), dudoso ? 'nuevo' : 'calificado', ctx.ahora()]);
    if (dudoso) await ctx.encargar({ rol: 'calificador', clave: `calificador:${l.id}`, prioridad: 6, entrada: { leadId: l.id, empresa: l.empresa, oferta: l.senal, ficha: f, web: texto.slice(0, 5000) } });
    else await pedirPerfil(ctx, l.id);
    return dudoso ? 'dudosos' : 'calificados';
  });
}
const puntuar = (l, f, ahora) => Math.round(50 - Math.min(14, (ahora - new Date(l.senal_fecha)) / DIA) * 2 + (f.abierto24h ? 20 : 0) + (f.resenas >= 30 && f.resenas <= 1500 ? 20 : 0));

/** Texto legible de la respuesta de treg.web.extract, sin las direcciones de los enlaces. */
export const textoWeb = (d) => recortar((d?.output?.pages ?? []).map((p) => p.markdown ?? p.text ?? p.content ?? '').join('\n')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n'), 12000).trim();

export async function pedirPerfil(ctx, leadId) {
  const l = await ctx.db.una('select * from leads where id=$1', [leadId]);
  await ctx.encargar({ rol: 'perfilador', clave: `perfilador:${l.id}`, prioridad: 6, entrada: { leadId: l.id, nombre: l.sitio.ficha?.nombre ?? l.empresa, oficio: l.oficio, web: l.sitio.texto } });
}

const CARGOS = [/\b(owner|co-?owner|founder|proprietor)\b/i, /\b(president|ceo|principal)\b/i, /\bgeneral manager\b/i, /\b(operations|office) manager\b|\bcoo\b/i, /\b(service|customer service|call center) manager\b/i];
export function elegirPersonas(personas, lead) {
  return (personas ?? []).filter((p) => p.name && /\s/.test(p.name.trim()) && dominioDe(p.company_domain ?? '') === lead.dominio)
    // En la prueba real aparecieron homónimos de otra empresa en otro estado: si dice dónde vive, tiene que cuadrar.
    .filter((p) => { const e = lugar(p.location)?.estado; return !e || e === lead.estado_us; })
    .map((p) => ({ nombre: recortar(p.name, 80).trim(), cargo: recortar(p.title, 80), linkedin: p.profile_url, rango: CARGOS.findIndex((c) => c.test(p.title ?? '')) }))
    .filter((p) => p.rango >= 0 && !/\b(former|ex-|retired|assistant to)\b/i.test(p.cargo)).sort((a, b) => a.rango - b.rango)
    .filter((p, i, t) => t.findIndex((x) => norm(x.nombre) === norm(p.nombre)) === i).slice(0, 2);
}

/** calificado → con_contacto: solo un correo `valid`, del dominio de la empresa. */
export async function contactar(ctx) {
  const freno = await impide(ctx);
  if (freno) return { omitida: freno };
  const { n } = await ctx.db.una(`select count(*)::int as n from leads where estado='con_contacto'`);
  if (n >= ctx.config.maxCorreosDia * 3) return { omitida: 'cola_llena' };
  const leads = await ctx.db.filas(`select * from leads where estado='calificado' and perfil_demo is not null and dominio is not null order by intentos, puntuacion desc limit 5`);
  return porLead(ctx, leads, async (l) => {
    if (await suprimido(ctx.db, null, l.dominio)) { await descartar(ctx, l.id, 'suprimido'); return 'descartados'; }
    const x = await comprar(ctx, 'treg.people.search', { maxUsd: 0.01, idem: `cap:gente:${l.id}`, sirve: (d) => d?.output?.people?.length,
      datos: { company_domain: l.dominio, title: ['Owner', 'President', 'General Manager', 'Operations Manager', 'Office Manager'], country: 'US', limit: 5 } });
    for (const p of elegirPersonas(x?.datos?.output?.people, l)) {
      const k = hash(p.nombre).slice(0, 10);
      const c = await comprar(ctx, 'treg.people.email.find', { maxUsd: 0.05, idem: `cap:correo:${l.id}:${k}`, sirve: (d) => d?.output?.email, datos: { full_name: p.nombre, domain: l.dominio } });
      const email = String(c?.datos?.output?.email ?? '').trim().toLowerCase();
      if (!emailValido(email) || dominioCorreo(email) !== l.dominio || await suprimido(ctx.db, email)) continue;
      const v = await verificar(ctx, email, `cap:ver:${l.id}:${k}`, c.datos?._treg?.verification?.verdict);
      if (v !== 'valid') continue;
      const r = await ctx.db.una(`update leads set estado='con_contacto', contacto_nombre=$2, contacto_cargo=$3, email=$4, email_veredicto='valid', email_verificado=$5,
          codigo_demo=coalesce(codigo_demo,$6), token=coalesce(token,$7), proxima_accion=$5, muestra=$8, actualizado=$5 where id=$1 and estado='calificado' returning id`,
      [l.id, p.nombre, p.cargo, email, ctx.ahora(), await codigoLibre(ctx), nuevoToken(), await ctx.ajuste('captacion_muestra', 'web')]);
      return r ? 'con_contacto' : 'ya_hecho';
    }
    await descartar(ctx, l.id, 'sin_correo_valido');
    return 'sin_correo_valido';
  });
}

/** Veredicto de treg. `catch_all`, `risky` y `unknown` no confirman nada. */
export async function verificar(ctx, email, idem, conocido = null) {
  if (conocido === 'valid' || conocido === 'invalid') return conocido;
  try {
    const v = await comprar(ctx, 'treg.people.email.verify', { maxUsd: 0.01, idem, sirve: (d) => ['valid', 'invalid', 'catch_all', 'accept_all'].includes(d?.output?.status), datos: { email } });
    return v?.datos?._treg?.verification?.verdict ?? v?.datos?.output?.status ?? 'unknown';
  } catch (e) {
    if (e.estado === 451) await suprimir(ctx, email, 'opt_out_451');
    throw e;
  }
}

/** Una verificación de más de 30 días ya no vale: se repite antes de escribir. */
export async function reverificar(ctx) {
  const freno = await impide(ctx);
  if (freno) return { omitida: freno };
  const limite = new Date(ctx.ahora().getTime() - VIGENCIA_VERIFICACION + DIA);
  const leads = await ctx.db.filas(`select * from leads where estado in ('con_contacto','en_secuencia') and email_verificado < $1 and proxima_accion is not null limit 10`, [limite]);
  return porLead(ctx, leads, async (l) => {
    const v = await verificar(ctx, l.email, `cap:rev:${l.id}:${diaLocal(ctx.ahora())}`);
    await ctx.db.filas(`update leads set email_veredicto=$2, email_verificado=$3, estado=case when $2='valid' then estado else 'perdido' end, actualizado=$3 where id=$1`, [l.id, v, ctx.ahora()]);
    return v;
  });
}

export async function codigoLibre(ctx) {
  for (let i = 0; i < 20; i++) {
    const c = nuevoCodigo();
    if (!await ctx.db.una('select 1 as x from leads where codigo_demo=$1', [c])) return c;
  }
  await alertar(ctx, { clave: 'codigos_demo', mensaje: 'No quedan códigos de demostración libres' });
  throw new Error('Sin códigos libres');
}
