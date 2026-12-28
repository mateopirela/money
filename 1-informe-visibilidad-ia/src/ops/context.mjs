import { loadConfig } from '../config.mjs';
import { openDb } from '../db.mjs';
import { createTreg } from '../treg.mjs';
import { createMailer } from '../mail/mailer.mjs';
import { createLlm } from '../mail/llm.mjs';
import { createStripe } from '../web/stripe.mjs';

export function createContext(env = process.env) {
  const config = loadConfig(env);
  const now = () => new Date();
  const db = openDb(config.dbPath);
  return {
    config, db, now, fetch: globalThis.fetch, log: (t) => console.log(`${now().toISOString()} ${t}`),
    treg: createTreg({ db, config, now }), mailer: createMailer(config), llm: createLlm(config),
    stripe: createStripe(config, globalThis.fetch, { now }),
  };
}

/** Qué falta para cada parte. 'web' impide arrancar; lo demás apaga solo su función. */
export function missing(c) {
  const out = [];
  const need = (part, ok, name, why) => { if (!ok) out.push({ part, name, why }); };
  need('web', /^https:\/\//.test(c.baseUrl), 'BASE_URL', 'dirección pública con https');
  need('web', /^[0-9a-f]{64}$/i.test(c.encryptionKey), 'ENCRYPTION_KEY', '32 bytes en hex; firma enlaces y cifra credenciales');
  need('medición', c.treg.token || c.treg.viaProxy, 'TREG_TOKEN', 'token de equipo de treg');
  need('cobros', c.stripe.secretKey, 'STRIPE_SECRET_KEY', 'crear pagos');
  need('cobros', c.stripe.webhookSecret, 'STRIPE_WEBHOOK_SECRET', 'enterarse de los pagos');
  need('correo', c.mail.smtpUrl && c.mail.from, 'SMTP_URL y MAIL_FROM', 'entregar informes');
  need('correo', c.mail.imapUrl, 'IMAP_URL', 'leer respuestas y bajas');
  need('captación', c.brand.postalAddress && c.brand.senderName, 'POSTAL_ADDRESS y SENDER_NAME', 'lo exige la ley de correo de EE. UU.');
  need('captación', c.mail.imapUrl, 'IMAP_URL', 'sin leer las bajas no se escribe a nadie');
  need('captación', c.outreach.enabled, 'OUTREACH_ENABLED=true', 'interruptor de los correos a prospectos');
  // Una web con https tiene delante el proxy del hosting. Sin contarlo, todos los visitantes comparten los límites de uso.
  need('web pública', c.trustedProxies > 0 || !/^https:/.test(c.baseUrl), 'TRUSTED_PROXIES', 'cuántos proxies hay delante; en Railway, Render o Fly, 1');
  need('opcional', c.llm.apiKey, 'ANTHROPIC_API_KEY', 'mejores textos y respuestas; sin ella se usan plantillas');
  need('opcional', !c.mail.imapUrl || c.mail.authServer, 'MAIL_AUTH_SERVER', 'tramitar devoluciones y cancelaciones por correo; sin él se envía el enlace a la cuenta');
  need('opcional', c.ownerEmail, 'OWNER_EMAIL', 'resumen semanal y avisos');
  return out;
}
