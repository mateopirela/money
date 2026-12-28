// Pregunta a los motores lo mismo que un cliente, varias veces. Se puede cortar y seguir: solo repite lo que falta.
import { createHash, randomBytes } from 'node:crypto';
import { insert, update, get, all, logEvent } from '../db.mjs';
import { questionsFor } from '../questions.mjs';

export const ENGINES = {
  chatgpt: { endpoint: 'treg.ai-search.chatgpt.scrape', label: 'ChatGPT' },
  gemini: { endpoint: 'treg.ai-search.gemini.scrape', label: 'Gemini' },
};
const REPS = { city: 3, sample: 3, report: 10, monthly: 10 };
// Por debajo de esto los fallos podrían sesgar el resultado y no se hace informe.
export const MIN_SUCCESS = 0.8;
export const MIN_ENGINE_SUCCESS = 0.6;
const CONCURRENCY = 6;
const MAX_COST = 0.006;
const BREAKER = 10; // fallos seguidos de un motor antes de dejarlo por ahora
const UNKNOWN_LIMIT = 5; // tras tantas consultas sin saber el resultado, se da por perdida

export function createStudy(ctx, { kind, vertical, city, state, businessId = null, customer, engines = ['chatgpt', 'gemini'], reps, questions } = {}) {
  for (const [k, v] of Object.entries({ kind, vertical, city, state, customer })) if (!v) throw new TypeError(`createStudy: falta ${k}`);
  if (!engines.length || engines.some((e) => !ENGINES[e])) throw new TypeError('createStudy: motor desconocido');
  const n = reps ?? REPS[kind] ?? 3;
  if (!(Number.isInteger(n) && n > 0 && n <= 20)) throw new TypeError('createStudy: reps no válido');
  const params = { engines: [...new Set(engines)], reps: n, questions: questions || questionsFor({ vertical, city, state }), nonce: randomBytes(6).toString('hex') };
  return insert(ctx.db, 'studies', {
    kind, vertical, city, state, business_id: businessId, customer, params_json: JSON.stringify(params), status: 'pending', created_at: ctx.now().toISOString(),
  });
}

/** Cuántas respuestas hay de las pedidas y si bastan para un informe. */
export function studyCoverage(ctx, studyId) {
  const study = get(ctx.db, 'SELECT * FROM studies WHERE id=?', studyId);
  if (!study) throw new Error(`No existe el estudio ${studyId}`);
  const p = JSON.parse(study.params_json);
  const rows = all(ctx.db, 'SELECT engine, status, COUNT(*) AS n FROM probes WHERE study_id=? GROUP BY engine, status', studyId);
  const engines = p.engines || [...new Set(rows.map((r) => r.engine))];
  const count = (e, ok) => rows.filter((r) => r.engine === e && (r.status === 'ok') === ok).reduce((s, r) => s + Number(r.n), 0);
  const byEngine = engines.map((engine) => {
    const ok = count(engine, true), failed = count(engine, false);
    return { engine, ok, failed, asked: p.questions ? p.questions.length * p.reps : ok + failed };
  });
  const sum = (k) => byEngine.reduce((s, e) => s + e[k], 0);
  const asked = sum('asked'), ok = sum('ok'), failed = sum('failed');
  const reportable = asked > 0 && ok / asked >= MIN_SUCCESS && byEngine.every((e) => e.ok / e.asked >= MIN_ENGINE_SUCCESS);
  return { asked, ok, failed, missing: asked - ok - failed, byEngine, reportable };
}

function keyFor(study, params, t, attempt) {
  const seed = createHash('sha256').update(`${study.id}|${study.created_at}|${params.nonce || ''}`).digest('hex').slice(0, 12);
  return `study-${study.id}-${seed}-${t.engine}-${t.q}-${t.rep}-a${attempt}`;
}

const outOfMoney = (e) => ['total_budget', 'customer_budget'].includes(e.code) || e.status === 402 || /insufficient|balance|budget/i.test(String(e.code || ''));
const badAuth = (e) => e.status === 401 || e.status === 403;
// Sin respuesta, o respuesta pendiente: pudo cobrarse. Se vuelve a preguntar con la MISMA clave.
const isUnknown = (e) => ['network', 'pending'].includes(e.code) || (e.status == null && e.name !== 'EmptyAnswer');

const running = new Map();
/** Lanza lo que falte. Dos llamadas a la vez sobre el mismo estudio comparten el trabajo. */
export function runStudy(ctx, id) {
  const key = `${id}`;
  const mine = running.get(ctx.db) || new Map();
  running.set(ctx.db, mine);
  if (!mine.has(key)) mine.set(key, run(ctx, id).finally(() => { mine.delete(key); if (!mine.size) running.delete(ctx.db); }));
  return mine.get(key);
}

async function run(ctx, id) {
  const { db } = ctx;
  const study = get(db, 'SELECT * FROM studies WHERE id=?', id);
  if (!study) throw new Error(`No existe el estudio ${id}`);
  const params = JSON.parse(study.params_json);
  if (study.status === 'complete' || !params.questions) {
    const c = studyCoverage(ctx, id);
    return { status: study.status, done: c.ok, failed: c.failed };
  }
  update(db, 'studies', id, { status: 'running' });

  const state = new Map(all(db, 'SELECT engine, question_idx, rep, status, sources_json FROM probes WHERE study_id=?', id)
    .map((r) => [`${r.engine}|${r.question_idx}|${r.rep}`, r]));
  let queue = [];
  for (let rep = 0; rep < params.reps; rep++) for (let q = 0; q < params.questions.length; q++) for (const engine of params.engines) {
    const row = state.get(`${engine}|${q}|${rep}`);
    if (row?.status === 'ok') continue;
    const past = row ? JSON.parse(row.sources_json || '{}') : null;
    const lost = row?.status === 'unknown' && past.tries >= UNKNOWN_LIMIT;
    queue.push({ engine, q, rep, attempt: !row ? 0 : row.status === 'unknown' && !lost ? past.attempt || 0 : (past.attempt || 0) + 1, tries: row?.status === 'unknown' && !lost ? past.tries || 0 : 0 });
  }

  let stopped = null;
  const streak = Object.fromEntries(params.engines.map((e) => [e, 0]));
  const save = db.prepare(`INSERT INTO probes (study_id, engine, question_idx, question, rep, status, answer, sources_json, call_id, cost_micro, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(study_id, engine, question_idx, rep) DO UPDATE SET status=excluded.status, answer=excluded.answer,
    sources_json=excluded.sources_json, call_id=excluded.call_id, cost_micro=excluded.cost_micro, created_at=excluded.created_at WHERE probes.status<>'ok'`);
  const store = (t, r) => save.run(id, t.engine, t.q, params.questions[t.q], t.rep, r.status, r.answer ?? null, JSON.stringify(r.sources ?? null), r.callId ?? null, r.costMicro ?? null, ctx.now().toISOString());

  async function ask(t) {
    let callId = null, costMicro = null;
    try {
      const res = await ctx.treg.call(ENGINES[t.engine].endpoint, {
        body: { q: params.questions[t.q], country: 'US' }, fresh: true, maxCostUsd: MAX_COST, customer: study.customer, feature: 'probe', idempotencyKey: keyFor(study, params, t, t.attempt),
      });
      callId = res.callId; costMicro = res.costMicro;
      const out = res.data?.output || res.data || {};
      // El markdown conserva la estructura y los enlaces, que ayudan a distinguir nombres de frases.
      const answer = [out.markdown, out.answer].find((x) => typeof x === 'string' && x.trim().length >= 20);
      if (!answer) throw Object.assign(new Error('respuesta vacía'), { name: 'EmptyAnswer' });
      const sources = (Array.isArray(out.sources) ? out.sources : []).filter((s) => typeof s?.url === 'string').slice(0, 50)
        .map((s) => ({ url: s.url.slice(0, 1000), label: String(s.label || '').slice(0, 300) }));
      store(t, { status: 'ok', answer, sources, callId, costMicro });
      streak[t.engine] = 0;
      return true;
    } catch (err) {
      if (outOfMoney(err)) { stopped ||= 'budget'; return null; }
      if (badAuth(err)) { stopped ||= 'auth'; return null; }
      const unknown = isUnknown(err);
      store(t, { status: unknown ? 'unknown' : 'failed', callId, costMicro, sources: { attempt: t.attempt, tries: unknown ? t.tries + 1 : 0, error: String(err.code || err.name || 'error').slice(0, 80) } });
      streak[t.engine]++;
      return unknown ? null : false;
    }
  }

  for (let round = 0; round < 2 && queue.length && !stopped; round++) {
    const again = [];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      while (next < queue.length && !stopped) {
        const t = queue[next++];
        if (streak[t.engine] >= BREAKER) continue;
        // Un fallo definitivo se repite una vez en esta misma pasada, con clave nueva.
        if ((await ask(t)) === false) again.push({ ...t, attempt: t.attempt + 1, tries: 0 });
      }
    }));
    queue = again;
  }

  const c = studyCoverage(ctx, id);
  const attempted = c.missing === 0;
  const status = c.ok === c.asked ? 'complete' : c.reportable || stopped || !attempted ? 'partial' : 'failed';
  update(db, 'studies', id, { status, completed_at: c.reportable ? ctx.now().toISOString() : null });
  logEvent(ctx, 'study.run', `study:${id}`, { status, ok: c.ok, failed: c.failed, missing: c.missing, stopped });
  if (stopped) ctx.log(`Estudio ${id} detenido (${stopped}): ${c.ok} de ${c.asked} respuestas`);
  return { status, done: c.ok, failed: c.failed, missing: c.missing, reportable: c.reportable, ...(stopped ? { stopped } : {}) };
}
