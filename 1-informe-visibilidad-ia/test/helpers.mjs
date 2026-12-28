// Contexto falso para pruebas: sin red, sin gasto y con la hora fija. Los negocios son inventados.
import { openDb, insert } from '../src/db.mjs';
import { loadConfig } from '../src/config.mjs';
import { setSetting } from '../src/acquire/util.mjs';

export const BUSINESSES = [
  { place_id: 'p1', name: 'Harbor Implant Center', domain: 'harborimplant.example', website: 'https://harborimplant.example/', rating: 4.9, reviews: 1840 },
  { place_id: 'p2', name: 'Palmetto Periodontics & Implant Dentistry', domain: 'palmettoperio.example', website: 'https://palmettoperio.example/', rating: 5, reviews: 310 },
  { place_id: 'p3', name: 'Tampa Dental Implants', domain: 'tdi.example', website: 'https://tdi.example/', rating: 4.7, reviews: 190 },
  { place_id: 'p4', name: 'Gulf Smiles', domain: 'gulfsmiles.example', website: 'https://gulfsmiles.example/', rating: 4.6, reviews: 22 },
];

export function makeCtx({ env = {}, treg = {}, mail = [], llm = null, at = '2027-01-12T15:00:00Z' } = {}) {
  let time = new Date(at);
  const config = loadConfig({
    BASE_URL: 'https://app.example', BRAND_NAME: 'Test Brand', SENDER_NAME: 'Sam Test', POSTAL_ADDRESS: '1 Test St, Tampa, FL 33602',
    MAIL_FROM: 'sam@mail.example', IMAP_URL: 'imaps://u:p@mail.example', SUPPORT_EMAIL: 'help@mail.example', OUTREACH_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_test', ENCRYPTION_KEY: '00'.repeat(32), ...env,
  });
  const sent = [], calls = [], stripeCalls = [], logs = [];
  const ctx = {
    db: openDb(':memory:'), config, now: () => new Date(time), llm,
    log: (t) => logs.push(t),
    fetch: async (url) => { throw new Error(`red no permitida en pruebas: ${url}`); },
    treg: {
      // treg: { 'endpoint.id': (opts) => data }
      call: async (id, opts) => {
        calls.push({ id, opts });
        if (!(opts?.maxCostUsd > 0) || !opts.customer) throw new TypeError('faltan maxCostUsd o customer');
        if (!treg[id]) throw new Error(`endpoint sin simular: ${id}`);
        return { data: await treg[id](opts), callId: `call_${calls.length}`, costMicro: 1000, servedBy: 'fake' };
      },
      balanceUsd: async () => 5, spentUsd: () => calls.length / 1000,
    },
    mailer: {
      send: async (m) => { sent.push(m); return { messageId: m.messageId || `<m${sent.length}@mail.example>` }; },
      fetchNew: async () => mail.splice(0), markSeen: async () => {},
    },
    stripe: {
      request: async (method, path, params, opts) => { stripeCalls.push({ method, path, params, opts }); return { id: `obj_${stripeCalls.length}`, url: 'https://checkout.stripe.example/x' }; },
      verifyWebhook: (raw) => JSON.parse(raw),
    },
  };
  // El buzón se lee cada pocos minutos salvo que la prueba lo apague.
  const inbox = { alive: true };
  const readInbox = () => { if (inbox.alive) setSetting(ctx, 'inbox.lastRead', ctx.now().toISOString()); };
  readInbox();
  return { ctx, sent, calls, stripeCalls, logs, inbox, advance: (hours) => { time = new Date(time.getTime() + hours * 3.6e6); readInbox(); } };
}

export function seedBusinesses(ctx) {
  return BUSINESSES.map((b, i) => insert(ctx.db, 'businesses', { ...b, city: 'Tampa', state: 'FL', vertical: 'dental implants', phone: `+1 813-555-010${i}`, address: `${i + 1} Main St`, created_at: ctx.now().toISOString() }));
}

/** Estudio terminado: por defecto Harbor sale poco y Palmetto siempre. */
export function seedStudy(ctx, { ids = seedBusinesses(ctx), engines = ['chatgpt', 'gemini'], questions = 2, reps = 5, text } = {}) {
  const at = ctx.now().toISOString();
  const studyId = insert(ctx.db, 'studies', { kind: 'city', vertical: 'dental implants', city: 'Tampa', state: 'FL', customer: 'house', params_json: JSON.stringify({ engines, reps }), status: 'complete', created_at: at, completed_at: at });
  let n = 0;
  for (const engine of engines) for (let q = 0; q < questions; q++) for (let r = 0; r < reps; r++) {
    const answer = text?.(n) ?? `Consider **Palmetto Periodontics & Implant Dentistry**${n % 10 === 0 ? ' or Harbor Implant Center' : ''} in Tampa.`;
    insert(ctx.db, 'probes', { study_id: studyId, engine, question_idx: q, question: `Question ${q}?`, rep: r, status: 'ok', answer, sources_json: '[]', call_id: `c${n}`, cost_micro: 2000, created_at: at });
    n++;
  }
  return { studyId, ids };
}
