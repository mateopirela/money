// Revisión previa: una consulta gratis y de solo lectura por servicio. No imprime ninguna clave.
import { leerConfig, faltantes } from '../nucleo/config.js';
import { crearTreg } from '../nucleo/treg.js';
import { crearBuzon } from '../nucleo/buzon.js';

const dominio = (remitente) => (/@([^>\s]+)>?\s*$/.exec(remitente)?.[1] ?? '').toLowerCase();

export async function comprobar({ env = process.env, fetch: f = globalThis.fetch, buzon = (c) => crearBuzon({ smtpUrl: c.ventasSmtp, imapUrl: c.ventasImap }) } = {}) {
  const c = leerConfig(env);
  const lineas = [];
  const bien = (t) => lineas.push({ ok: true, texto: t });
  const mal = (t, opcional = false) => lineas.push({ ok: false, opcional, texto: t });
  const pedir = async (url, clave) => {
    const r = await f(url, { headers: { authorization: `Bearer ${clave}` }, signal: AbortSignal.timeout(15000) });
    return { estado: r.status, ok: r.ok, json: await r.json().catch(() => ({})) };
  };
  const probar = async (nombre, fn) => { try { await fn(); } catch (e) { mal(`${nombre}: no respondió (${e.name}).`); } };

  // Secretos propios
  for (const [nombre, valor, min] of [['SECRETO_APP', c.secreto, 32], ['CRON_SECRET', c.cronSecret, 32], ['OPERADOR_TOKEN', c.operadorToken, 32]]) {
    if (valor.length >= min) bien(`${nombre}: puesto.`);
    else mal(`${nombre}: ${valor ? `tiene ${valor.length} caracteres` : 'falta'}. Genera uno con: openssl rand -hex 32`);
  }
  if (/^https:\/\//.test(c.urlPublica)) bien(`URL_PUBLICA: ${c.urlPublica}`);
  else mal('URL_PUBLICA: debe ser la dirección https de la aplicación.');

  // Base de datos
  if (!c.databaseUrl) mal('Base de datos: falta DATABASE_URL (Postgres).');
  else await probar('Base de datos', async () => {
    const { crearDb } = await import('../nucleo/db.js');
    const db = await crearDb({ url: c.databaseUrl });
    try {
      const t = await db.una(`select to_regclass('alertas') is not null as lista`);
      if (t.lista) bien('Base de datos: responde y tiene las tablas.');
      else mal('Base de datos: responde, pero faltan tablas. Ejecuta: npm run migrar');
    } finally { await db.cerrar(); }
  });

  // treg
  if (!c.tregToken && !c.tregPorProxy) mal('treg: falta TREG_TOKEN.');
  else await probar('treg', async () => {
    const saldo = await crearTreg({ config: c, fetch: f }).saldoUsd();
    if (!Number.isFinite(saldo)) mal('treg: responde, pero no da un saldo legible.');
    else if (saldo < 10) mal(`treg: funciona, pero el saldo es $${saldo.toFixed(2)}. Recarga al menos $10 para dar línea a los primeros clientes.`);
    else bien(`treg: saldo $${saldo.toFixed(2)}.`);
  });

  // Stripe
  if (!c.stripeKey) mal('Stripe: falta STRIPE_SECRET_KEY.');
  else await probar('Stripe', async () => {
    const r = await pedir('https://api.stripe.com/v1/balance', c.stripeKey);
    if (!r.ok) return mal(`Stripe: la clave no sirve (HTTP ${r.estado}).`);
    if (r.json.livemode) bien('Stripe: clave real, puede cobrar.');
    else mal('Stripe: la clave es de prueba. Para cobrar hace falta la clave real (sk_live_ o rk_live_).');
    const w = await pedir('https://api.stripe.com/v1/webhook_endpoints?limit=100', c.stripeKey);
    const destino = `${c.urlPublica}/webhooks/stripe`;
    if (!w.ok) mal('Stripe: esta clave no puede leer los webhooks; no se comprobó que el aviso de pago llegue.', true);
    else if ((w.json.data ?? []).some((x) => x.url === destino && x.status === 'enabled')) bien('Stripe: el webhook apunta a esta aplicación.');
    else mal(`Stripe: crea un webhook que apunte a ${destino}`);
  });
  if (!c.stripeWebhookSecret) mal('Stripe: falta STRIPE_WEBHOOK_SECRET (sale al crear el webhook).');

  // Resend
  if (!c.resendKey) mal('Resend: falta RESEND_API_KEY.');
  else await probar('Resend', async () => {
    const r = await pedir('https://api.resend.com/domains', c.resendKey);
    if (!r.ok) return mal(`Resend: no se pudieron leer los dominios (HTTP ${r.estado}). La clave no sirve o solo permite enviar.`);
    const listos = (r.json.data ?? []).filter((d) => d.status === 'verified').map((d) => d.name.toLowerCase());
    for (const [nombre, valor, opcional] of [['CORREO_SERVICIO', c.correoServicio, false]]) {
      if (!valor) mal(`Resend: falta ${nombre}.`, opcional);
      else if (listos.includes(dominio(valor))) bien(`Resend: el dominio de ${nombre} está verificado.`);
      else mal(`Resend: el dominio ${dominio(valor) || '(ilegible)'} de ${nombre} no está verificado. Añade sus registros DNS en Resend.`, opcional);
    }
  });

  // Claude: opcional, porque un agente externo puede resolver las tareas.
  if (!c.anthropicKey) mal('Claude: sin ANTHROPIC_API_KEY las tareas las resuelve la sesión programada de Claude Code (operador/LEEME.md).', true);
  else await probar('Claude', async () => {
    const r = await f(`https://api.anthropic.com/v1/models/${encodeURIComponent(c.modelo)}`, {
      headers: { 'x-api-key': c.anthropicKey, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(15000) });
    if (r.ok) bien(`Claude: la clave funciona y el modelo ${c.modelo} está disponible.`);
    else mal(`Claude: HTTP ${r.status}. Revisa ANTHROPIC_API_KEY y MODELO_CLAUDE.`);
  });

  if (!c.correoDueno) mal('CORREO_DUENO: falta; sin él no sale el informe con resultados.', true);
  if (c.ventasSmtp && c.ventasImap) await probar('Buzón de ventas', async () => {
    try { await buzon(c).probar(); bien('Buzón de ventas: SMTP e IMAP aceptan la clave.'); } catch (e) { mal(`Buzón de ventas: no se pudo entrar (${e.code ?? e.name}).`, !c.captacionActiva); }
  });
  if (c.captacionActiva) for (const x of faltantes(c).filter((y) => /POSTAL|VENTAS|AUTORIZADO/.test(y.nombre))) mal(`${x.nombre}: falta para ${x.para}.`);
  else mal('Captación apagada (CAPTACION_ACTIVA). Enciéndela cuando lo demás esté listo.', true);
  return { listo: lineas.every((l) => l.ok || l.opcional), lineas };
}

export function pintar({ listo, lineas }) {
  const parte = (titulo, xs) => (xs.length ? [titulo, ...xs.map((l) => `  - ${l.texto}`), ''] : []);
  return [
    ...parte('Listo:', lineas.filter((l) => l.ok)),
    ...parte('Falta:', lineas.filter((l) => !l.ok && !l.opcional)),
    ...parte('Opcional:', lineas.filter((l) => !l.ok && l.opcional)),
    listo ? 'Se puede abrir al público.' : 'Todavía no se puede abrir al público.',
  ].join('\n');
}
