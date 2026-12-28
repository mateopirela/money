// Buzón propio (SMTP para salir, IMAP para leer) solo para captación. Resend prohíbe el correo en frío.
import { createHash } from 'node:crypto';

const ANTES_DE_ENVIAR = new Set(['ECONNECTION', 'EDNS', 'EAUTH', 'ENOAUTH', 'ETLS', 'ECONNREFUSED']);

/** Clasifica un fallo de SMTP: solo se repite si es seguro que el mensaje no salió. */
export function clasificarFallo(e) {
  if (e.responseCode >= 500 && e.command === 'RCPT TO') return { rebote: true };
  if (e.responseCode >= 500) return { definitivo: true };
  if (e.responseCode >= 400 || ANTES_DE_ENVIAR.has(e.code) || ['connect', 'getaddrinfo'].includes(e.syscall)) return { noSalio: true };
  return { desconocido: true };
}

export function crearBuzon({ smtpUrl, imapUrl }) {
  return {
    async enviar({ de, para, asunto, texto, responderA, cabeceras, idem }) {
      const { default: nodemailer } = await import('nodemailer');
      const dominio = /@([^>\s]+)/.exec(de)[1];
      const id = `<${createHash('sha256').update(idem).digest('hex').slice(0, 32)}@${dominio}>`; // fijo: permite casar rebotes y respuestas
      const t = nodemailer.createTransport(smtpUrl, { requireTLS: true, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 });
      try {
        await t.sendMail({ from: de, to: para, subject: asunto, text: texto, replyTo: responderA, headers: cabeceras, messageId: id });
        return { simulado: false, id };
      } catch (e) { throw Object.assign(e, clasificarFallo(e)); } finally { t.close(); }
    },

    /** Entra en ambos servidores sin enviar ni leer nada. */
    async probar() {
      const { default: nodemailer } = await import('nodemailer');
      const t = nodemailer.createTransport(smtpUrl, { requireTLS: true, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 15000 });
      try { await t.verify(); } finally { t.close(); }
      await this.leer(null);
    },

    /** Mensajes con UID mayor que `desde.uid`. La primera vez solo toma la posición: no lee correo viejo. */
    async leer(desde) {
      const { ImapFlow } = await import('imapflow');
      const { simpleParser } = await import('mailparser');
      const u = new URL(imapUrl);
      const c = new ImapFlow({ host: u.hostname, port: Number(u.port || 993), secure: u.protocol === 'imaps:', logger: false,
        auth: { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) } });
      await c.connect();
      try {
        const cerrojo = await c.getMailboxLock('INBOX');
        try {
          const validez = String(c.mailbox.uidValidity), siguiente = Number(c.mailbox.uidNext);
          if (!desde || desde.validez !== validez) return { posicion: { validez, uid: siguiente - 1 }, mensajes: [], reiniciado: Boolean(desde) };
          const mensajes = []; let uid = desde.uid;
          if (siguiente - 1 > uid) {
            for await (const m of c.fetch(`${uid + 1}:*`, { uid: true, source: { maxLength: 500_000 } }, { uid: true })) {
              if (m.uid <= uid) continue; // "n:*" devuelve siempre al menos el último
              mensajes.push({ uid: m.uid, ...await desarmar(simpleParser, m.source) });
              if (mensajes.length >= 50) break;
            }
            mensajes.sort((a, b) => a.uid - b.uid);
            uid = mensajes.at(-1)?.uid ?? uid;
          }
          return { posicion: { validez, uid }, mensajes };
        } finally { cerrojo.release(); }
      } finally { await c.logout().catch(() => c.close()); }
    },
  };
}

export async function desarmar(simpleParser, fuente) {
  const p = await simpleParser(fuente), crudo = fuente.toString('latin1');
  const cabeceras = {};
  // La primera Authentication-Results es la que puso nuestro servidor; las demás las puede escribir el remitente.
  for (const { key, line } of p.headerLines) cabeceras[key] ??= line.slice(line.indexOf(':') + 1).replace(/\s+/g, ' ').trim();
  const de = p.from?.value?.[0]?.address ?? '', ct = cabeceras['content-type'] ?? '';
  let rebote = null;
  if (/report-type="?delivery-status/i.test(ct) || (/^(mailer-daemon|postmaster)@/i.test(de) && /final-recipient:/i.test(crudo))) {
    const estado = /^status:\s*(\d)\.\d+\.\d+/im.exec(crudo)?.[1];
    const ids = [...crudo.matchAll(/^message-id:\s*(<[^>\s]+>)/gim)].map((x) => x[1]).filter((x) => x !== p.messageId);
    rebote = { para: /final-recipient:[^;\r\n]*;\s*<?([^\s>]+)/i.exec(crudo)?.[1] ?? null, permanente: estado === '5', temporal: estado === '4', original: ids.at(-1) ?? null };
  }
  const aut = cabeceras['authentication-results'] ?? '', de_aut = (k) => new RegExp(`\\b${k}=(\\w+)`, 'i').exec(aut)?.[1]?.toLowerCase() ?? null;
  return { id: p.messageId ?? null, de, asunto: p.subject ?? '', texto: p.text ?? '', html: p.html || null, cabeceras, rebote,
    autenticacion: { spf: de_aut('spf'), dkim: de_aut('dkim'), dmarc: de_aut('dmarc') } };
}
