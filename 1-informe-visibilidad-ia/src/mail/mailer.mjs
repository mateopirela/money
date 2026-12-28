// SMTP para enviar e IMAP para leer. TLS obligatorio en los dos y certificado siempre comprobado.
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { bareId } from './address.mjs';

const MAX_MESSAGES = 50;
const MAX_BYTES = 3_000_000;
// Fallos anteriores a que el servidor acepte el mensaje: seguro que no salió y se puede repetir.
const NOT_SENT = new Set(['EDNS', 'ETLS', 'EAUTH', 'ENOAUTH', 'EOAUTH2', 'ECONFIG', 'EENVELOPE', 'EPROXY']);

export function endpoint(raw, { implicit, starttls, implicitPort, starttlsPort, name }) {
  let u;
  try { u = new URL(raw); } catch { throw new Error(`${name} no es una URL válida`); }
  if (![implicit, starttls].includes(u.protocol)) throw new Error(`${name} debe empezar por ${implicit}// o ${starttls}//`);
  const port = Number(u.port) || (u.protocol === implicit ? implicitPort : starttlsPort);
  return { host: u.hostname, port, secure: u.protocol === implicit || port === implicitPort, auth: { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) } };
}

/** Opciones solo para pruebas: tls (p. ej. una CA propia). */
export function createMailer(config, { tls = {} } = {}) {
  if (!config.mail.smtpUrl || !config.mail.from) return null;
  const safeTls = { ...tls, rejectUnauthorized: true, minVersion: 'TLSv1.2' };
  const smtp = endpoint(config.mail.smtpUrl, { implicit: 'smtps:', starttls: 'smtp:', implicitPort: 465, starttlsPort: 587, name: 'SMTP_URL' });
  const imap = config.mail.imapUrl ? endpoint(config.mail.imapUrl, { implicit: 'imaps:', starttls: 'imap:', implicitPort: 993, starttlsPort: 143, name: 'IMAP_URL' }) : null;
  const transport = nodemailer.createTransport({
    ...smtp, auth: smtp.auth.user ? smtp.auth : undefined, requireTLS: true, tls: safeTls, disableFileAccess: true, disableUrlAccess: true,
    connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000,
  });
  const defaultFrom = config.mail.from.includes('<') || !config.brand.senderName ? config.mail.from : { name: config.brand.senderName, address: config.mail.from };

  async function withInbox(fn) {
    const client = new ImapFlow({ ...imap, doSTARTTLS: imap.secure ? undefined : true, tls: safeTls, logger: false, disableAutoIdle: true, connectionTimeout: 20_000, socketTimeout: 60_000 });
    client.on('error', () => {}); // el fallo llega también por la promesa en curso
    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try { return await fn(client); } finally { lock.release(); }
    } finally {
      await client.logout().catch(() => client.close());
    }
  }

  return {
    async send({ from, to, subject, text, html, headers, inReplyTo, references, replyTo, messageId }) {
      try {
        const info = await transport.sendMail({ from: from || defaultFrom, to, subject: String(subject || '').replace(/[\r\n]+/g, ' '), text, html, headers, inReplyTo, references: references || inReplyTo, replyTo, messageId });
        return { messageId: info.messageId };
      } catch (err) {
        err.notSent = NOT_SENT.has(err.code) || err.syscall === 'connect' || err.responseCode >= 400
          || /^(connection timeout|greeting never received)/i.test(err.message);
        err.permanent = err.responseCode >= 500 && err.code !== 'EAUTH';
        throw err;
      }
    },

    async fetchNew() {
      if (!imap) return [];
      return withInbox(async (client) => {
        const uids = (await client.search({ seen: false }, { uid: true })) || [];
        const out = [];
        for (const uid of uids.slice(0, MAX_MESSAGES)) {
          const m = await client.fetchOne(String(uid), { uid: true, internalDate: true, source: { maxLength: MAX_BYTES } }, { uid: true });
          if (m?.source) out.push(await parseRaw(m.source, uid, m.internalDate));
        }
        return out;
      });
    },

    async markSeen(uid) {
      const list = [uid].flat().filter(Boolean);
      if (!imap || !list.length) return;
      await withInbox((client) => client.messageFlagsAdd(list.join(','), ['\\Seen'], { uid: true }));
    },

    close: () => transport.close(),
  };
}

/** Correo en bruto → objeto del contrato. originalMessageId viene en los rebotes que devuelven el original. */
export async function parseRaw(source, uid, fallbackDate) {
  let mail;
  try {
    mail = await simpleParser(source, { skipTextToHtml: true, skipImageLinks: true, maxHtmlLengthToParse: 1_000_000, checksumAlgo: false });
  } catch {
    // Un mensaje ilegible no puede atascar el buzón.
    return { messageId: '', inReplyTo: '', references: [], from: '', to: '', subject: '', text: '', headers: { 'x-unparseable': 'yes' }, date: new Date(fallbackDate || 0), uid };
  }
  const headers = {};
  for (const { key, line } of mail.headerLines || []) {
    const value = line.slice(line.indexOf(':') + 1).replace(/\r?\n\s+/g, ' ').trim();
    headers[key] = headers[key] ? `${headers[key]}\n${value}` : value;
  }
  let originalMessageId = '';
  for (const a of mail.attachments || []) {
    if (!/^(message\/rfc822|text\/rfc822-headers|message\/global)/i.test(a.contentType || '')) continue;
    originalMessageId ||= a.content?.toString('latin1').match(/^message-id:\s*(<[^>\s]+>)/im)?.[1] || '';
  }
  const addresses = (x) => [x].flat().filter(Boolean).flatMap((a) => a.value || []).filter((a) => a.address);
  const sender = addresses(mail.from)[0];
  return {
    messageId: mail.messageId || '', inReplyTo: mail.inReplyTo || '', references: [mail.references || []].flat(),
    from: sender ? (sender.name ? `"${sender.name.replace(/["\r\n\\<>]/g, '')}" <${sender.address}>` : sender.address) : '',
    to: addresses(mail.to).map((a) => a.address).join(', '), subject: mail.subject || '', text: mail.text || '', headers,
    date: mail.date || new Date(fallbackDate || 0), uid, originalMessageId: originalMessageId && `<${bareId(originalMessageId)}>`,
  };
}
