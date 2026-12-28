// Toda la configuración sale de variables de entorno. Nada secreto vive en el repo.
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const bool = (v) => ['1', 'true', 'yes'].includes(String(v ?? '').toLowerCase());

export function loadConfig(env = process.env) {
  return {
    dbPath: env.DB_PATH || 'data/app.sqlite',
    port: num(env.PORT, 8080),
    baseUrl: (env.BASE_URL || 'http://localhost:8080').replace(/\/$/, ''),
    brand: {
      name: env.BRAND_NAME || 'AI Visibility Report',
      senderName: env.SENDER_NAME || '',
      postalAddress: env.POSTAL_ADDRESS || '',
      supportEmail: env.SUPPORT_EMAIL || env.MAIL_FROM || '',
    },
    // Interruptor general. Sin OUTREACH_ENABLED=true no sale ningún correo a prospectos.
    outreach: {
      enabled: bool(env.OUTREACH_ENABLED),
      maxPerDay: Math.min(num(env.OUTREACH_MAX_PER_DAY, 10), 15),
      maxTouches: Math.min(num(env.OUTREACH_MAX_TOUCHES, 3), 4),
      minHoursBetweenTouches: Math.max(num(env.OUTREACH_MIN_HOURS, 96), 48),
      maxProspects: num(env.OUTREACH_MAX_PROSPECTS, 60),
      timezone: env.OUTREACH_TIMEZONE || 'America/New_York',
    },
    market: {
      vertical: env.MARKET_VERTICAL || 'dental implants',
      // Se abren en orden, una a una. Formato: "Tampa,FL;Orlando,FL".
      cities: (env.MARKET_CITIES || 'Tampa,FL;Orlando,FL;Jacksonville,FL;Sarasota,FL;Fort Lauderdale,FL;Charlotte,NC;Raleigh,NC;San Antonio,TX')
        .split(';').map((c) => c.split(',').map((x) => x.trim())).filter((c) => c[0] && c[1]).map(([city, state]) => ({ city, state })),
      minReviews: num(env.MARKET_MIN_REVIEWS, 50),
    },
    treg: {
      baseUrl: env.TREG_BASE_URL || 'https://treg.to',
      token: env.TREG_TOKEN || '',
      // En un entorno cuyo proxy añade la credencial no hace falta token.
      viaProxy: bool(env.TREG_VIA_PROXY),
      // Topes en USD. El total es para toda la vida de la base de datos.
      totalBudget: num(env.TREG_TOTAL_BUDGET_USD, 5),
      // Parte del total que pueden gastar al mes las comprobaciones gratis, para que no dejen sin saldo a la captación.
      checkBudget: num(env.TREG_CHECK_BUDGET_USD, 1.5),
      // Cada pedido cobrado añade margen solo para clientes: la captación nunca puede dejar sin saldo a quien pagó.
      perPaidOrder: num(env.TREG_PER_ORDER_BUDGET_USD, 1.5),
      customerDailyBudget: num(env.TREG_CUSTOMER_DAILY_BUDGET_USD, 1),
      lowBalance: num(env.TREG_LOW_BALANCE_USD, 1),
    },
    stripe: {
      secretKey: env.STRIPE_SECRET_KEY || '',
      webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
      baseUrl: env.STRIPE_BASE_URL || 'https://api.stripe.com',
    },
    mail: {
      from: env.MAIL_FROM || '',
      smtpUrl: env.SMTP_URL || '',
      imapUrl: env.IMAP_URL || '',
      // Nombre con el que nuestro servidor firma Authentication-Results. Sin él, nada que mueva dinero se hace por correo.
      authServer: (env.MAIL_AUTH_SERVER || (/@imap\.gmail\.com(:|\/|$)/i.test(env.IMAP_URL || '') ? 'mx.google.com' : '')).toLowerCase(),
    },
    llm: { apiKey: env.ANTHROPIC_API_KEY || '', model: env.ANTHROPIC_MODEL || 'claude-opus-5-6' },
    // Clave de 32 bytes en hex para cifrar credenciales que entregue un cliente.
    encryptionKey: env.ENCRYPTION_KEY || '',
    // Cuántos proxies propios hay delante (Railway, Render o Fly: 1).
    trustedProxies: num(env.TRUSTED_PROXIES, 0),
    ownerEmail: env.OWNER_EMAIL || '',
  };
}

export const PRICES = {
  report: { cents: 14900, name: 'AI Visibility Report', mode: 'payment' },
  monthly: { cents: 39900, name: 'AI Visibility Plan (monthly report and fixes)', mode: 'subscription' },
  whitelabel: { cents: 9900, name: 'White-label AI Visibility Report', mode: 'payment' },
};
