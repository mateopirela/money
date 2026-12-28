// Toda la configuración sale del entorno. Nunca se escriben claves en el repo.
const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
const si = (v) => ['si', 'sí', 'true', '1', 'yes'].includes(String(v ?? '').toLowerCase());

export function leerConfig(env = process.env) {
  return {
    marca: env.MARCA || 'Afterhours Desk',
    urlPublica: (env.URL_PUBLICA || 'http://localhost:3000').replace(/\/$/, ''),
    databaseUrl: env.DATABASE_URL || '',
    secreto: env.SECRETO_APP || '',            // deriva firmas y secretos por línea
    cronSecret: env.CRON_SECRET || '',
    operadorToken: env.OPERADOR_TOKEN || '',
    // treg
    tregToken: env.TREG_TOKEN || '',
    tregPorProxy: si(env.TREG_POR_PROXY),      // entorno que inyecta el token en la red
    topeTregDiarioUsd: num(env.TREG_TOPE_DIARIO_USD, 25),
    topeTregClienteMesUsd: num(env.TREG_TOPE_CLIENTE_MES_USD, 110),
    // Claude
    anthropicKey: env.ANTHROPIC_API_KEY || '',
    modelo: env.MODELO_CLAUDE || 'claude-opus-5-6',
    topeIaDiarioUsd: num(env.IA_TOPE_DIARIO_USD, 3),
    // Correo (Resend)
    resendKey: env.RESEND_API_KEY || '',
    resendWebhookSecret: env.RESEND_WEBHOOK_SECRET || '',
    correoServicio: env.CORREO_SERVICIO || '', // p. ej. "Afterhours Desk <hello@dominio>"
    correoDueno: env.CORREO_DUENO || '',       // informe diario
    // Captación por correo: buzón propio en un dominio aparte, de un proveedor que acepte correo comercial en frío.
    correoVentas: env.CORREO_VENTAS || '',
    ventasSmtp: env.VENTAS_SMTP_URL || '',     // smtps://usuario:clave@servidor:465
    ventasImap: env.VENTAS_IMAP_URL || '',     // imaps://usuario:clave@servidor:993
    correoFrioAutorizado: si(env.CORREO_FRIO_AUTORIZADO), // el dueño confirma que su proveedor lo permite
    direccionPostal: env.DIRECCION_POSTAL || '',
    razonSocial: env.RAZON_SOCIAL || '',
    // Stripe
    stripeKey: env.STRIPE_SECRET_KEY || '',
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    // Oferta
    precioMensualUsd: num(env.PRECIO_MENSUAL_USD, 297),
    precioInstalacionUsd: num(env.PRECIO_INSTALACION_USD, 299),
    diasPrueba: num(env.DIAS_PRUEBA, 14),
    minutosPrueba: num(env.MINUTOS_PRUEBA, 60),
    minutosMes: num(env.MINUTOS_MES, 500),
    // Captación: apagada hasta que Mateo la encienda una vez.
    captacionActiva: si(env.CAPTACION_ACTIVA),
    sociosActivo: si(env.SOCIOS_ACTIVO),         // promete comisiones que se pagan a mano: apagado salvo decisión del dueño
    maxCorreosDia: Math.min(num(env.MAX_CORREOS_DIA, 10), 15),
    topeCaptacionMesUsd: num(env.TOPE_CAPTACION_MES_USD, 12),
  };
}

// Qué falta para funcionar de verdad. Lo usan /salud y el operador.
export function faltantes(c) {
  const f = [];
  const falta = (cond, nombre, para) => { if (!cond) f.push({ nombre, para }); };
  falta(c.databaseUrl, 'DATABASE_URL', 'guardar datos');
  falta(c.secreto.length >= 32, 'SECRETO_APP', 'firmar enlaces y webhooks (32 caracteres o más)');
  falta(c.cronSecret, 'CRON_SECRET', 'que el reloj ejecute las rutinas');
  falta(c.tregToken || c.tregPorProxy, 'TREG_TOKEN', 'teléfono y datos');
  falta(c.anthropicKey || c.operadorToken, 'ANTHROPIC_API_KEY', 'las tareas con criterio');
  falta(c.resendKey && c.correoServicio, 'RESEND_API_KEY y CORREO_SERVICIO', 'enviar correo');
  falta(c.stripeKey && c.stripeWebhookSecret, 'STRIPE_SECRET_KEY y STRIPE_WEBHOOK_SECRET', 'cobrar');
  falta(c.resendWebhookSecret, 'RESEND_WEBHOOK_SECRET', 'recibir correo de clientes');
  falta(c.correoDueno, 'CORREO_DUENO', 'mandarte el informe con resultados');
  if (c.captacionActiva) {
    falta(c.correoVentas && c.ventasSmtp && c.ventasImap, 'CORREO_VENTAS, VENTAS_SMTP_URL y VENTAS_IMAP_URL', 'escribir a posibles clientes y leer sus respuestas');
    falta(c.correoFrioAutorizado, 'CORREO_FRIO_AUTORIZADO', 'confirmar que el proveedor del buzón acepta correo comercial en frío');
    falta(c.direccionPostal && c.razonSocial, 'DIRECCION_POSTAL y RAZON_SOCIAL', 'cumplir CAN-SPAM');
  }
  return f;
}
