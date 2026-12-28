// Toda la configuración sale del entorno. Lo que falta apaga una función, nunca rompe el resto.
export function loadConfig(env = process.env) {
  const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
  const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
  return {
    brand: env.BRAND_NAME || 'Rival Monday',
    baseUrl: (env.BASE_URL || 'http://localhost:8787').replace(/\/$/, ''),
    port: num(env.PORT, 8787),
    trustProxy: env.TRUST_PROXY === 'true', // solo server.mjs: creer X-Forwarded-For; apagado porque se puede falsificar
    appSecret: env.APP_SECRET || '', // firma los enlaces de gestión, baja y confirmación
    cronSecret: env.CRON_SECRET || '',
    postalAddress: env.POSTAL_ADDRESS || '', // obligatoria por CAN-SPAM en correo comercial
    store: {
      supabaseUrl: (env.SUPABASE_URL || '').replace(/\/$/, ''),
      supabaseKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
      sqlitePath: env.SQLITE_PATH || 'data/app.sqlite',
    },
    treg: {
      baseUrl: env.TREG_BASE_URL || 'https://treg.to',
      token: env.TREG_TOKEN || '', // en la nube de Claude lo inyecta el proxy
      maxCostPerCall: num(env.TREG_MAX_COST_PER_CALL, 0.005),
      dailyBudgetUsd: num(env.TREG_DAILY_BUDGET_USD, 2),
      perCustomerWeeklyUsd: num(env.TREG_CUSTOMER_WEEKLY_USD, 0.1),
    },
    email: {
      resendKey: env.RESEND_API_KEY || '',
      from: env.EMAIL_FROM || '',
      replyTo: env.EMAIL_REPLY_TO || '',
      inboundSecret: env.EMAIL_WEBHOOK_SECRET || '',
      ownerAlert: env.OWNER_ALERT_EMAIL || '',
    },
    stripe: {
      key: env.STRIPE_SECRET_KEY || '',
      webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
      priceStandard: env.STRIPE_PRICE_STANDARD || '', // $199/mes
      priceBundle: env.STRIPE_PRICE_BUNDLE || '', // $149/mes, clientes del producto 3
    },
    llm: { key: env.ANTHROPIC_API_KEY || '', model: env.LLM_MODEL || 'claude-opus-5-6', dailyBudgetUsd: num(env.LLM_DAILY_BUDGET_USD, 1) },
    outreach: {
      enabled: env.OUTREACH_ENABLED === 'true', // apagado hasta que Mateo lo apruebe
      dailyMax: Math.min(num(env.OUTREACH_DAILY_MAX, 5), 10),
      transport: null, // Resend prohíbe el correo en frío y aún no hay otro proveedor: el canal no puede enviar
      from: env.OUTREACH_FROM || '', // dominio aparte del que envía los informes
    },
    partnerCodes: list(env.PARTNER_CODES), // códigos del producto 3 con precio de $149
  };
}
