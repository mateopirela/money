import { mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const envFile = resolve(ROOT, '.env');
if (existsSync(envFile) && !process.env.NODE_TEST_CONTEXT) process.loadEnvFile(envFile);

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

/** Se lee en cada llamada para que las pruebas puedan cambiar process.env. */
export function config() {
  const e = process.env;
  const dataDir = resolve(ROOT, e.DATA_DIR || './data');
  mkdirSync(dataDir, { recursive: true });
  return {
    dataDir,
    port: num(e.PORT, 8080),
    publicUrl: (e.PUBLIC_URL || `http://localhost:${num(e.PORT, 8080)}`).replace(/\/$/, ''),
    appSecret: e.APP_SECRET || '',
    treg: {
      token: e.TREG_TOKEN || '',
      maxCostPerCall: num(e.TREG_MAX_COST_PER_CALL, 0.01),
      dailyCapUsd: num(e.TREG_DAILY_CAP_USD, 0.5),
      customerDailyCapUsd: num(e.TREG_CUSTOMER_DAILY_CAP_USD, 0.1),
    },
    anthropic: { apiKey: e.ANTHROPIC_API_KEY || '', model: e.ANTHROPIC_MODEL || 'claude-sonnet-5-6' },
    stripe: {
      secretKey: e.STRIPE_SECRET_KEY || '',
      webhookSecret: e.STRIPE_WEBHOOK_SECRET || '',
      pricePack10: e.STRIPE_PRICE_PACK10 || '',
      priceMonthly20: e.STRIPE_PRICE_MONTHLY20 || '',
    },
    mail: { resendKey: e.RESEND_API_KEY || '', from: e.MAIL_FROM || '' },
    outreach: {
      enabled: e.OUTREACH_ENABLED === 'true',
      dailyMax: Math.min(num(e.OUTREACH_DAILY_MAX, 5), 15),
      smtpUrl: e.OUTREACH_SMTP_URL || '',
      from: e.OUTREACH_FROM || '',
    },
    business: { name: e.BUSINESS_NAME || '', postalAddress: e.POSTAL_ADDRESS || '' },
    chromiumPath: e.CHROMIUM_PATH || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : ''),
  };
}

export const PLANS = {
  sample: { ads: 2, usd: 0, label: '2 free ads' },
  pack10: { ads: 10, usd: 149, label: '10 static ads', mode: 'payment' },
  monthly20: { ads: 20, usd: 399, label: '20 static ads every month', mode: 'subscription' },
};
