import { db, tx, now, newId } from './db.mjs';

export const MAX_ATTEMPTS = 4;
const plus = (sec) => new Date(Date.now() + sec * 1000).toISOString();

/** Encola una vez por dedupeKey: repetir un webhook no duplica trabajo. */
export function enqueue(kind, payload, { dedupeKey = null, delaySec = 0 } = {}) {
  const id = newId('job');
  const r = db().prepare('INSERT OR IGNORE INTO jobs(id,kind,payload,dedupe_key,run_after,created_at) VALUES(?,?,?,?,?,?)')
    .run(id, kind, JSON.stringify(payload), dedupeKey, plus(delaySec), now());
  return r.changes ? id : null;
}
export function claim(leaseSec = 900) {
  return tx((d) => {
    const j = d.prepare(`SELECT * FROM jobs WHERE (status='queued' AND run_after<=?) OR (status='running' AND locked_until<?)
      ORDER BY run_after LIMIT 1`).get(now(), now());
    if (!j) return null;
    d.prepare("UPDATE jobs SET status='running', attempts=attempts+1, locked_until=? WHERE id=?").run(plus(leaseSec), j.id);
    return { ...j, attempts: j.attempts + 1, payload: JSON.parse(j.payload) };
  });
}
export const complete = (id) => db().prepare("UPDATE jobs SET status='done', locked_until=NULL WHERE id=?").run(id);
/** Devuelve true si ya no habrá más intentos. */
export function fail(job, err) {
  const dead = err?.permanent === true || job.attempts >= MAX_ATTEMPTS;
  db().prepare('UPDATE jobs SET status=?, run_after=?, locked_until=NULL, last_error=? WHERE id=?')
    .run(dead ? 'dead' : 'queued', plus(60 * 4 ** (job.attempts - 1)), String(err?.message || err).slice(0, 500), job.id);
  return dead;
}
