// Piezas compartidas del módulo: secretos por línea, textos seguros, avisos al dueño y alertas internas.
import { hmac, hash, e164, escapar } from '../nucleo/util.js';

export const USD_MINUTO = 0.12;
export const secretoLinea = (ctx, lineaId) => hmac(ctx.config.secreto, `agentline:${lineaId}`);
export const idDe = (prefijo, ...partes) => `${prefijo}_${hash(partes.join('|')).slice(0, 24)}`;

// Texto ajeno en una sola línea, sin marcas que puedan parecer estructura del prompt.
export const limpiar = (v, max = 300) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>{}`]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// SMS en ASCII: un solo carácter fuera de GSM-7 multiplica las partes que se cobran.
export const sms = (t, max = 300) => t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .normalize('NFKD').replace(/[^\x20-\x7e\n]/g, '').slice(0, max);
export const html = (texto) => texto.split(/\n{2,}/).map((p) => `<p>${escapar(p).replace(/\n/g, '<br>')}</p>`).join('\n');
export const lista = (v) => (Array.isArray(v) ? v : []);

// Espera como mucho ms. Lo que no termine sigue guardado en la bandeja y lo reintenta la rutina.
export async function conLimite(promesa, ms, siTarda = null) {
  let t;
  promesa.catch(() => {});
  try { return await Promise.race([promesa, new Promise((r) => { t = setTimeout(r, ms, siTarda); })]); } finally { clearTimeout(t); }
}

// AgentLine solo transfiere a owner_phone. Si es el mismo teléfono que desvía hacia aquí, la llamada volvería en bucle.
export function telefonoTransferencia(cliente) {
  const dueno = e164(cliente?.telefono_dueno);
  return cliente?.perfil?.transferir_urgencias === true && dueno && dueno !== e164(cliente.telefono_negocio) ? dueno : null;
}

/** Avisa al dueño por correo y, si se da `textoSms`, también por SMS. Devuelve si algún aviso salió ya. */
export async function avisarDueno(ctx, cliente, { clave, asunto, texto, textoSms, urgente = false, lineaId = null }, ms = 20000) {
  const envios = [];
  const comun = { clienteId: cliente.id, lineaId, urgente };
  if (textoSms && e164(cliente.telefono_dueno)) {
    envios.push(ctx.avisar({ ...comun, clave: `${clave}:sms`, canal: 'sms', para: cliente.telefono_dueno, texto: sms(textoSms) }));
  }
  envios.push(ctx.avisar({ ...comun, clave: `${clave}:email`, canal: 'email', para: cliente.email, asunto: limpiar(asunto, 150), texto, html: html(texto) }));
  const r = await conLimite(Promise.allSettled(envios), ms, []);
  return { enviado: r.some((x) => x.value?.enviado) };
}

/** Lista `alertas_calidad` que lee el operador. No repite clave y guarda las 200 últimas. */
export async function alertar(ctx, { clave, tipo, gravedad = 'media', texto, clienteId = null, llamadaId = null, necesitaDueno = false }) {
  await ctx.db.tx(async (t) => {
    await t.filas(`insert into ajustes (clave, valor) values ('alertas_calidad','[]') on conflict do nothing`);
    const { valor } = await t.una(`select valor from ajustes where clave='alertas_calidad' for update`);
    if (lista(valor).some((a) => a.clave === clave)) return;
    const nueva = [...lista(valor), { clave, tipo, gravedad, texto: limpiar(texto, 500), clienteId, llamadaId, necesitaDueno, fecha: ctx.ahora().toISOString() }].slice(-200);
    await t.filas(`update ajustes set valor=$1, actualizado=$2 where clave='alertas_calidad'`, [JSON.stringify(nueva), ctx.ahora()]);
  });
}
export const anotarLinea = (ctx, id, detalle) => ctx.db.filas('update lineas set detalle = detalle || $2::jsonb where id=$1', [id, JSON.stringify(detalle)]);

export const obtenerCliente = (ctx, id) => ctx.db.una('select * from clientes where id=$1', [id]);
// Dirección fija, sin llave: los enlaces de acceso de web caducan a los 15 minutos y no sirven en estos correos.
export const urlPanel = (ctx) => `${ctx.config.urlPublica}/panel`;
