import { randomBytes } from 'node:crypto';
import { newId, now, logEvent, tx } from '../core/db.mjs';
import { storeDomain } from '../core/net.mjs';
import { signToken, readToken } from '../shop/security.mjs';
import { refundsOf } from '../shop/stripe.mjs';
import { config } from '../core/config.mjs';
import { gdb } from './store.mjs';
import { rootDomain as base } from './domains.mjs';

export const RATE = 0.2, MONTHS = 6, HOLD_DAYS = 30;
const FREEMAIL = /^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|aol|proton|protonmail|gmx|zoho)\./;
const EMAIL = /^[^\s@<>",;:]{1,64}@([a-z0-9-]+\.)+[a-z]{2,}$/;
const bad = (code) => Object.assign(new Error(code), { code });
const one = (sql, ...a) => gdb().prepare(sql).get(...a);

export const partnerByCode = (code) => (/^[a-z0-9]{8}$/.test(code || '') ? one("SELECT * FROM growth_partners WHERE code=? AND status='active'", code) : undefined);
export const dashboardUrl = (p) => `${config().publicUrl}/partners/me/${signToken('partner', p.id)}`;
export const partnerByToken = (t) => { const r = readToken('partner', t); return r && one('SELECT * FROM growth_partners WHERE id=?', r.id); };

/** Alta: queda pendiente hasta que abre el enlace del correo que acaba de pedir. */
export async function register({ name, email, website, terms }, sendMail) {
  email = String(email || '').trim().toLowerCase(); name = String(name || '').replace(/[\r\n<>]/g, ' ').trim().slice(0, 80);
  if (!name) throw bad('name'); if (!EMAIL.test(email)) throw bad('email'); if (!terms) throw bad('terms');
  let site; try { site = storeDomain(String(website || '')); } catch { throw bad('website'); }
  let p = one('SELECT * FROM growth_partners WHERE email=?', email);
  if (p?.status === 'blocked' || (p && p.confirm_sent_at > new Date(Date.now() - 10 * 60e3).toISOString())) return p; // misma respuesta: no revela quién está dado de alta
  if (!p) {
    p = { id: newId('ptn'), code: [...randomBytes(8)].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('') };
    gdb().prepare('INSERT INTO growth_partners VALUES(?,?,?,?,?,?,?,?,?)').run(p.id, p.code, name, email, site, 'pending', now(), null, now());
    p = one('SELECT * FROM growth_partners WHERE id=?', p.id);
  }
  const text = `Hi ${p.name},\n\nThis is your private partner page. Opening it confirms your email and shows your referral link:\n\n${dashboardUrl(p)}\n\nKeep the link to yourself: anyone who has it can see your balance.\n\nIf you did not sign up, ignore this email and nothing will happen.`;
  await sendMail({ to: email, subject: 'Your partner page', text, html: `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`, kind: 'partner', orderId: null });
  gdb().prepare('UPDATE growth_partners SET confirm_sent_at=? WHERE id=?').run(now(), p.id);
  logEvent('growth.partner_signup', p.id);
  return p;
}
export function confirmPartner(p) {
  if (p.status !== 'pending') return p;
  gdb().prepare("UPDATE growth_partners SET status='active' WHERE id=?").run(p.id);
  logEvent('growth.partner_active', p.id);
  return { ...p, status: 'active' };
}

/** Motivo por el que una venta es del propio socio, o null. */
export function selfReferral(partner, customer) {
  const pe = partner.email, ce = customer.email.toLowerCase(), pd = pe.split('@')[1], cd = ce.split('@')[1];
  const plain = (e) => { const [u, d] = e.split('@'); return `${u.split('+')[0].replace(/\./g, '')}@${d}`; };
  if (plain(pe) === plain(ce)) return 'same_email';
  if (pd === cd && !FREEMAIL.test(pd)) return 'same_email_domain';
  if (base(partner.website) === base(customer.store_domain)) return 'own_store';
  if (base(pd) === base(customer.store_domain)) return 'own_store';
  return null;
}
const addMonths = (iso, n) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString(); };

const referralOf = (c) => c?.referral_code || /^ref[:_-]([a-z0-9]{8})$/.exec(c?.source || '')?.[1];

/** La llama la tienda con cada pago confirmado (también cada renovación). Repetirla no duplica. */
export function onReferralPaid(order) {
  const o = one('SELECT * FROM orders WHERE id=?', order.id) || order;
  const c = one('SELECT * FROM customers WHERE id=?', o.customer_id);
  const p = partnerByCode(referralOf(c));
  if (!p || !(o.amount_usd > 0) || o.status === 'refunded') return null;
  const self = selfReferral(p, c);
  if (self) {
    if (!one("SELECT 1 FROM events WHERE kind='growth.self_referral' AND ref=?", o.id)) logEvent('growth.self_referral', o.id, { partner: p.id, reason: self });
    return null;
  }
  const first = one('SELECT MIN(created_at) t FROM orders WHERE customer_id=? AND amount_usd>0', c.id)?.t || o.created_at;
  if (o.created_at >= addMonths(first, MONTHS)) return null;
  const cents = commission(o);
  if (cents <= 0) return null;
  const r = gdb().prepare('INSERT OR IGNORE INTO growth_ledger VALUES(?,?,?,?,?,?,?,?)')
    .run(newId('led'), p.id, 'earn', o.id, c.id, cents, new Date(Date.now() + HOLD_DAYS * 86400e3).toISOString(), now());
  if (r.changes) logEvent('growth.commission', o.id, { partner: p.id, cents });
  return r.changes ? { partnerId: p.id, cents } : null;
}
/** 20 % de lo que la tienda pagó de verdad, ya descontadas las devoluciones. */
const commission = (o) => (o.status === 'refunded' ? 0
  : Math.max(0, Math.round((o.amount_usd * 100 - refundsOf(o.id).reduce((s, r) => s + r.cents, 0)) * RATE)));
/** Baja la comisión hasta lo que corresponde tras una devolución total o parcial. Si ya se pagó, queda saldo negativo. */
export function onReferralRefunded(order) {
  const o = one('SELECT * FROM orders WHERE id=?', order.id);
  return tx(() => {
    const e = one("SELECT * FROM growth_ledger WHERE kind='earn' AND ref=?", o.id);
    if (!e) return null;
    const has = one("SELECT SUM(cents) c FROM growth_ledger WHERE ref=? OR ref GLOB ?", o.id, `${o.id}:*`).c, target = commission(o);
    if (target >= has) return null;
    gdb().prepare('INSERT INTO growth_ledger VALUES(?,?,?,?,?,?,?,?)').run(newId('led'), e.partner_id, 'reversal', `${o.id}:${target}`, e.customer_id, target - has, e.available_at, now());
    logEvent('growth.commission_reversed', o.id, { partner: e.partner_id, cents: target - has });
    return { partnerId: e.partner_id, cents: target - has };
  });
}
/** Red de seguridad: si la tienda no avisó de un pago o una devolución, aquí se corrige. */
export function reconcile() {
  let paid = 0, refunded = 0;
  for (const o of gdb().prepare(`SELECT o.* FROM orders o JOIN customers c ON c.id=o.customer_id WHERE (c.referral_code IS NOT NULL OR c.source GLOB 'ref[:_-]*') AND o.amount_usd>0
    AND o.status IN ('paid','queued','running','delivered','needs_input')
    AND NOT EXISTS(SELECT 1 FROM growth_ledger l WHERE l.kind='earn' AND l.ref=o.id)`).all()) if (onReferralPaid(o)) paid++;
  for (const o of gdb().prepare("SELECT o.* FROM orders o JOIN growth_ledger l ON l.ref=o.id AND l.kind='earn'").all()) if (onReferralRefunded(o)) refunded++;
  return { paid, refunded };
}
export function balance(partnerId) {
  const r = one(`SELECT COALESCE(SUM(cents),0) total, COALESCE(SUM(CASE WHEN available_at<=? OR kind<>'earn' THEN cents ELSE 0 END),0) due,
    COUNT(DISTINCT CASE WHEN kind='earn' THEN customer_id END) stores,
    COALESCE(SUM(CASE WHEN kind='payout' THEN -cents ELSE 0 END),0) paid FROM growth_ledger WHERE partner_id=?`, now(), partnerId);
  // una devolución dentro del plazo resta de lo pendiente, no de lo ya exigible
  const early = one(`SELECT COALESCE(SUM(cents),0) c FROM growth_ledger WHERE partner_id=? AND kind='reversal' AND available_at>?`, partnerId, now()).c;
  return { owedCents: r.due - early, pendingCents: r.total - r.due + early, paidCents: r.paid, stores: r.stores };
}
export const entries = (partnerId) => gdb().prepare('SELECT kind,cents,available_at,created_at FROM growth_ledger WHERE partner_id=? ORDER BY created_at DESC, rowid DESC LIMIT 50').all(partnerId);
/** Lo que se debe. Pagar es mover dinero y no está automatizado. */
export const payoutsOwed = () => gdb().prepare("SELECT * FROM growth_partners WHERE status<>'pending'").all()
  .map((p) => ({ id: p.id, name: p.name, email: p.email, ...balance(p.id) })).filter((p) => p.owedCents > 0);
export function recordPayout(partnerId, cents, ref) {
  if (!Number.isInteger(cents) || cents <= 0 || !ref) throw bad('payout');
  if (cents > balance(partnerId).owedCents) throw bad('more_than_owed');
  const r = gdb().prepare('INSERT OR IGNORE INTO growth_ledger VALUES(?,?,?,?,?,?,?,?)').run(newId('led'), partnerId, 'payout', ref, null, -cents, now(), now());
  if (!r.changes) throw bad('payout_ref_used');
  logEvent('growth.payout_recorded', partnerId, { cents, ref });
}
export function blockPartner(id) {
  const r = gdb().prepare("UPDATE growth_partners SET status='blocked' WHERE id=?").run(id);
  if (r.changes) logEvent('growth.partner_blocked', id);
  return r.changes > 0;
}
