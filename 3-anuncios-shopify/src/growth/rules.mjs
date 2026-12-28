import { db, logEvent, now } from '../core/db.mjs';
import { NICHES } from './niches.mjs';
import { gdb, kvGet, kvSet, daysAgo } from './store.mjs';

const one = (sql, ...a) => gdb().prepare(sql).get(...a).n;
/** Desde la última pausa cumplida: sin esto, un rebote antiguo pararía el canal para siempre. */
export function outreachStats() {
  const since = kvGet('growth:outreach:since') || '';
  const ev = (kind) => one('SELECT COUNT(DISTINCT ref) n FROM events WHERE kind=? AND created_at>=?', kind, since);
  const sent = one("SELECT COUNT(*) n FROM messages WHERE channel='outreach' AND status IN ('sent','unknown','bounced') AND created_at>=?", since);
  return {
    since, sent, bounced: ev('growth.bounce'), complaints: ev('growth.complaint'), optouts: ev('growth.optout'),
    contacted: one('SELECT COUNT(*) n FROM prospects WHERE touches>0'), replied: one("SELECT COUNT(DISTINCT ref) n FROM events WHERE kind='growth.reply'"),
    paid: one("SELECT COUNT(*) n FROM prospects WHERE stage='won'"),
    smtpFails: one("SELECT COUNT(*) n FROM (SELECT status FROM messages WHERE channel='outreach' ORDER BY created_at DESC, rowid DESC LIMIT 3) WHERE status='failed'"),
  };
}
const rate = (a, b) => (b ? a / b : 0);

/** TODAS las decisiones automáticas de captación. Se evalúan en orden; `days: null` = parado hasta `cli.mjs resume`. */
export const RULES = [
  { id: 'complaint', when: 'Any spam complaint', test: (s) => s.complaints >= 1, days: null },
  { id: 'no_sales', when: '60 stores contacted and fewer than 2 paid', test: (s) => s.contacted >= 60 && s.paid < 2, days: null },
  { id: 'optouts', when: 'More than 5% opt out (at least 2)', test: (s) => s.optouts >= 2 && rate(s.optouts, s.sent) > 0.05, days: null },
  { id: 'bounces', when: 'More than 3% bounce; second time it stops for good', test: (s) => rate(s.bounced, s.sent) > 0.03, days: 7, repeatStops: true },
  { id: 'smtp', when: '3 sends in a row fail at our own mail server', test: (s) => s.smtpFails >= 3, days: 1 },
];
/** Pausa vigente, o null. Al cumplirse, la cuenta empieza de cero. */
export function outreachPause(at = Date.now()) {
  const p = kvGet('growth:outreach:pause');
  return p && (!p.until || p.until > new Date(at).toISOString()) ? p : null;
}
export function applyRules(at = Date.now()) {
  if (outreachPause(at)) return outreachPause(at);
  const old = kvGet('growth:outreach:pause');
  if (old) { kvSet('growth:outreach:since', old.until); kvSet('growth:outreach:pause', null); logEvent('growth.resumed', old.rule); }
  const stats = outreachStats(), r = RULES.find((x) => x.test(stats) && !(x.id === 'smtp' && old?.rule === 'smtp'));
  if (!r) return null;
  const again = r.repeatStops && one("SELECT COUNT(*) n FROM events WHERE kind='growth.paused' AND ref=?", r.id) > 0;
  const until = r.days && !again ? new Date(at + r.days * 86400e3).toISOString() : null;
  const pause = { rule: r.id, why: r.when, until, at: now() };
  kvSet('growth:outreach:pause', pause);
  logEvent('growth.paused', r.id, { until, stats });
  return pause;
}
export function resume() { kvSet('growth:outreach:since', now()); kvSet('growth:outreach:pause', null); logEvent('growth.resumed', 'manual'); }

/** Nicho que da mal resultado (menos de 2 válidos en los últimos 25 revisados) descansa 60 días. */
export const NICHE_RULE = { look: 25, min: 2, restDays: 60 };
export function pickNiche() {
  const stats = NICHES.map((n) => {
    const last = db().prepare(`SELECT stage, reject_reason r, updated_at u FROM prospects WHERE niche=? AND stage<>'found' ORDER BY updated_at DESC, rowid DESC LIMIT ?`).all(n.slug, NICHE_RULE.look);
    const good = last.filter((p) => p.stage !== 'rejected').length;
    const resting = last.length >= NICHE_RULE.look && good < NICHE_RULE.min && last[0].u > daysAgo(NICHE_RULE.restDays);
    const tried = db().prepare("SELECT MAX(created_at) t FROM events WHERE kind='growth.find' AND ref=?").get(n.slug).t || '';
    return { slug: n.slug, resting, tried };
  });
  return stats.filter((x) => !x.resting).sort((a, b) => a.tried.localeCompare(b.tried))[0]?.slug ?? null;
}
