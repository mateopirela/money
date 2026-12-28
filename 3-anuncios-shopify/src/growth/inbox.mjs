import tls from 'node:tls';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { db, now, logEvent, suppress } from '../core/db.mjs';
import { appSecret } from '../shop/settings.mjs';
import { parseUrl } from './smtp.mjs';
import { setProspect, getProspect } from './prospects.mjs';
import { kvGet, kvSet, daysAgo } from './store.mjs';

export const inboxUrl = () => process.env.OUTREACH_IMAP_URL || '';
export const inboxFresh = (at = Date.now()) => (kvGet('growth:inbox_checked_at') || '') > new Date(at - 24 * 3600e3).toISOString();
export const inboxSeen = () => kvSet('growth:inbox_checked_at', now());

/** Lo que pasa cuando alguien contesta, rebota o se queja. Acepta id de prospecto o email. */
export function markOutcome(ref, type) {
  if (!['reply', 'optout', 'bounce', 'complaint'].includes(type)) throw new Error('unknown outcome');
  const p = getProspect(ref) || getProspect(db().prepare('SELECT id FROM prospects WHERE contact_email=?').get(String(ref).toLowerCase())?.id ?? '');
  if (!p) return false;
  if (type === 'reply') {
    if (!['contacted', 'lost'].includes(p.stage)) return false;
    setProspect(p.id, { stage: 'replied' });
  } else {
    if (p.stage === 'suppressed' && type !== 'complaint') return false;
    const email = p.contact_email;
    if (email) suppress(email, type);
    if (type !== 'bounce') for (const d of [p.store_domain, p.signal.shop]) if (d) suppress(d, type);
    if (type === 'bounce') db().prepare("UPDATE messages SET status='bounced' WHERE id=(SELECT id FROM messages WHERE prospect_id=? AND channel='outreach' ORDER BY created_at DESC LIMIT 1)").run(p.id);
    setProspect(p.id, { stage: 'suppressed', reject_reason: type });
  }
  logEvent(`growth.${type}`, p.id);
  return true;
}

/** Aviso firmado desde fuera (otro lector de correo): HMAC de `growth|<ts>|<cuerpo>`; caduca a los 5 minutos. */
export const signInbound = (ts, body) => createHmac('sha256', appSecret()).update(`growth|${ts}|${body}`).digest('hex');
export function readInbound(ts, sig, body, at = Date.now()) {
  if (!/^\d{10}$/.test(ts || '') || Math.abs(at / 1000 - Number(ts)) > 300 || !/^[a-f0-9]{64}$/.test(sig || '')) return null;
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(signInbound(ts, body)))) return null;
  try { return JSON.parse(body); } catch { return null; }
}

/** Cliente IMAP mínimo y de solo lectura (EXAMINE). Los literales `{n}` se saltan enteros: un correo no puede fingir una respuesta del servidor. */
export async function imapSession(url, { connect = (o) => tls.connect(o), timeoutMs = 30_000 } = {}) {
  const { host, port, user, pass } = parseUrl(url, 'imaps');
  const sock = connect({ host, port: port || 993, servername: host });
  let buf = Buffer.alloc(0), dead = null, wake = null, n = 0;
  const kick = () => { wake?.(); wake = null; };
  sock.setTimeout(timeoutMs, () => sock.destroy(new Error('timeout')));
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); kick(); });
  sock.on('error', (e) => { dead = e; kick(); }); sock.on('close', () => { dead ||= new Error('closed'); kick(); });
  const need = async (ok) => { while (!ok()) { if (dead) throw dead; await new Promise((r) => { wake = r; }); } };
  const line = async () => { await need(() => buf.includes('\r\n')); const i = buf.indexOf('\r\n'); const s = buf.subarray(0, i).toString('utf8'); buf = buf.subarray(i + 2); return s; };
  const cmd = async (text) => {
    const tag = `G${++n}`, lines = [], literals = [];
    sock.write(`${tag} ${text}\r\n`);
    for (;;) {
      const l = await line(), lit = l.match(/\{(\d+)\}$/);
      if (lit) { const size = Number(lit[1]); if (size > 200_000) throw new Error('imap literal too large'); await need(() => buf.length >= size); literals.push(buf.subarray(0, size).toString('utf8')); buf = buf.subarray(size); }
      if (l.startsWith(`${tag} `)) { if (!l.startsWith(`${tag} OK`)) throw new Error(`imap ${text.split(' ')[0]} refused`); return { lines, literals }; }
      lines.push(l);
    }
  };
  const q = (s) => { if (/[\r\n\0]/.test(s)) throw new Error('imap argument'); return `"${s.replace(/[\\"]/g, '\\$&')}"`; };
  await line();
  await cmd(`LOGIN ${q(user)} ${q(pass)}`);
  await cmd('EXAMINE INBOX');
  return {
    async findReplyTo(messageId) {
      const r = await cmd(`UID SEARCH HEADER In-Reply-To ${q(messageId)}`);
      return (r.lines.find((l) => /^\* SEARCH/.test(l)) || '').split(' ').slice(2).filter(Boolean).map(Number);
    },
    async find(from, sinceIso) {
      const d = new Date(sinceIso), day = `${d.getUTCDate()}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}-${d.getUTCFullYear()}`;
      const r = await cmd(`UID SEARCH SINCE ${day} FROM ${q(from)}`);
      return (r.lines.find((l) => /^\* SEARCH/.test(l)) || '').split(' ').slice(2).filter(Boolean).map(Number);
    },
    /** Cabeceras y los primeros 6 KB del cuerpo. PEEK: no lo marca como leído. */
    async read(uid) { const r = await cmd(`UID FETCH ${uid} (BODY.PEEK[HEADER] BODY.PEEK[TEXT]<0.6000>)`); return { head: r.literals[0] || '', body: r.literals[1] || '' }; },
    async close() { try { await cmd('LOGOUT'); } catch { /* da igual cómo cierre */ } sock.end(); },
  };
}

const decode = (head, body) => {
  let t = body;
  if (/^content-transfer-encoding:\s*base64/im.test(head + body)) t += `\n${(body.match(/(?:^[A-Za-z0-9+/=]{40,}\r?\n?)+/gm) || []).map((b) => Buffer.from(b, 'base64').toString('utf8')).join('\n')}`;
  return t.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
};
const bytes = (s, enc) => (/base64/i.test(enc) ? Buffer.from(s.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('utf8')
  : /quoted-printable/i.test(enc) ? Buffer.from(s.replace(/[ \t]*=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/[\u0100-\uffff]/g, (c) => Buffer.from(c).toString('latin1')), 'latin1').toString('utf8') : s);
const strip = (html) => html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<blockquote\b[\s\S]*<\/blockquote>/i, '\n').replace(/<blockquote\b[\s\S]*$/i, '\n').replace(/<br\s*\/?>|<\/?(p|div|li|tr|h\d)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&(rsquo|apos|#39|#8217|#x27);/gi, "'").replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
/** Texto que lee una persona: decodifica cada parte con SU codificación y prefiere la de texto plano. El cuerpo llega cortado a 6 KB. */
export function readText(head, body, depth = 0) {
  const h = head.replace(/\r?\n[ \t]+/g, ' '), field = (n) => h.match(new RegExp(`^${n}:\\s*(.*)$`, 'im'))?.[1] || '';
  const type = field('content-type'), mark = /^multipart\//i.test(type) && type.match(/boundary="?([^";]+)"?/i)?.[1];
  if (mark && depth < 4) {
    const parts = body.split(`--${mark}`).slice(1).filter((x) => !x.startsWith('--')).map((x) => { const i = x.search(/\r?\n\r?\n/); return i < 0 ? { head: '', text: '' } : { head: x.slice(0, i), text: readText(x.slice(0, i), x.slice(i).replace(/^\s+/, ''), depth + 1) }; }).filter((x) => x.text.trim());
    return (parts.find((x) => !/^content-type:\s*text\/html/im.test(x.head)) || parts[0])?.text || '';
  }
  if (type && !/^(text|message)\//i.test(type)) return '';
  const t = bytes(body, field('content-transfer-encoding'));
  return /^text\/html/i.test(type) || /^\s*<(!doctype|html|body|div|p)\b/i.test(t) ? strip(t) : t;
}
const VERB = '(e-?mail(ing|s)?|contact(ing)?|messag(e|es|ing)|writ(e|ing)|send(ing)?|spam(ming)?|bother(ing)?|reach(ing)? out)';
const OPT_OUT = new RegExp(`\\b(${[
  'unsubscribe', 'opt(ing|ed)?[- ]?(me |us )?out', 'remove (me|us|this|our|my)', 'take (me|us|this|our|my)\\b.{0,40}\\boff', 'delete (me|us|my|our)',
  `(stop|quit|cease) (all |any |the |these |this |your |with )*${VERB}`, 'please,? (stop|cease|remove|quit)', 'stop (it|this|that|now|please)', 'cease and desist', 'leave (us|me) alone', 'go away',
  `never ${VERB}`, `(do not|don'?t|no longer|not to) (ever |please )?${VERB}`, `no more ${VERB}`, `(do not|don'?t|no longer) (want|wish|care)\\b.{0,40}\\b(${VERB}|hear|receive|mails?|this|these)`,
  '(not|no longer|zero|never) interest(ed)?', 'no interest', 'uninterested', 'no,? (thanks|thank you|thx)', 'not for us', "we('ll| will) pass(?! (it|this|on|along))", 'spam(mer|ming)?',
].join('|')})\\b`, 'i');
const SHORT_NO = /^(no|nope|nah|stop|remove|pass|never|enough|don'?t|not (now|for|at)|unsub)\b(?! (problem|worries|doubt))/i;
/** Fuera lo citado. Hay quien contesta debajo de la cita: si está marcada con `>`, se quitan esas líneas y se sigue leyendo. */
function ownText(text) {
  const t = text.replace(/\r/g, '').split(/^\s*(?:-{2,} ?Original Message|From: )/m)[0], intro = /^\s*On [^\n]*\d[^\n]*(?:\n[^\n]*)?wrote:/m;
  return (/^\s*>/m.test(t) ? t.replace(intro, '').replace(/^\s*>.*$/gm, '') : t.split(intro)[0]).trim();
}
/**
 * Las palabras de baja se miran ANTES que nada: una baja que llega con cabecera de respuesta automática sigue siendo una baja.
 * Se ignora la parte citada, porque nuestro propio pie lleva la palabra "Stop". Ante un no corto y ambiguo, baja.
 */
export function classifyReply(head, body) {
  const straight = (s) => s.replace(/[‘’´`]/g, "'");
  const own = ownText(straight(readText(head, body)));
  const subject = straight(head.replace(/\r?\n[ \t]+/g, ' ').match(/^subject:\s*(.*)$/im)?.[1] || ''), fresh = /^(re|fwd?|aw)\s*:/i.test(subject) ? '' : subject;
  const auto = /^auto-submitted:\s*(?!no\b)/im.test(head) || /^x-autoreply|^precedence:\s*(auto_reply|bulk)/im.test(head) || /automatic reply|auto[- ]?reply|out of (the )?office|we('ve| have)? received your/i.test(subject);
  if (OPT_OUT.test(own.replace(/\s+/g, ' ')) || OPT_OUT.test(fresh) || /^\s*(stop|remove|unsub)[.!]*\s*$/i.test(fresh)) return 'optout';
  if (auto) return 'auto';
  const line = own.split('\n').map((l) => l.trim()).find(Boolean) || '';
  return SHORT_NO.test(line) && line.split(/\s+/).length <= 6 && !line.includes('?') ? 'optout' : 'reply';
}
export async function checkInbox({ open = imapSession } = {}) {
  const since = db().prepare("SELECT * FROM prospects WHERE touches>0 AND stage IN ('contacted','replied') AND last_touch_at>? AND contact_email IS NOT NULL").all(daysAgo(30));
  const s = await open(inboxUrl()), out = { reply: 0, optout: 0, bounce: 0, complaint: 0, auto: 0 };
  try {
    const seen = new Set(kvGet('growth:inbox_uids') || []);
    const hit = (p, type) => { if (type !== 'auto' && !markOutcome(p.id, type)) return; out[type]++; };
    if (since.length) {
      const oldest = since.map((p) => p.last_touch_at).sort()[0];
      for (const sender of ['mailer-daemon', 'postmaster']) for (const uid of (await s.find(sender, oldest)).filter((u) => !seen.has(u)).slice(-50)) {
        const m = await s.read(uid), all = decode(m.head, m.head + m.body).toLowerCase(); seen.add(uid);
        const p = since.find((x) => all.includes(x.contact_email));
        if (p) hit(p, /feedback-type:\s*abuse/.test(all) ? 'complaint' : /\b4\.\d\.\d+\b/.test(all) && !/\b5\.\d\.\d+\b/.test(all) ? 'auto' : 'bounce');
      }
    }
    for (const p of since) {
      // también por In-Reply-To: a veces contestan desde un Gmail y no desde el dominio de la tienda
      const uids = await s.find(`@${p.store_domain}`, p.last_touch_at);
      for (const { provider_id: id } of db().prepare("SELECT provider_id FROM messages WHERE prospect_id=? AND channel='outreach' AND provider_id IS NOT NULL").all(p.id)) uids.push(...await s.findReplyTo(id));
      for (const uid of [...new Set(uids)].filter((u) => !seen.has(u)).slice(-10)) {
        const m = await s.read(uid); seen.add(uid);
        hit(p, classifyReply(m.head, m.body));
      }
    }
    kvSet('growth:inbox_uids', [...seen].slice(-3000));
  } finally { await s.close(); }
  inboxSeen();
  return out;
}
