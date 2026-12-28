// Mundo simulado: reloj a mano, SQLite en memoria, Resend y Claude falsos. Nada sale a la red.
import { loadConfig } from '../../src/core/config.mjs';
import { sqliteStore } from '../../src/core/store.mjs';
import { confirmCustomer, confirmUrl, createPendingCustomer } from '../../src/web/customers.mjs';

export const ENV = {
  APP_SECRET: 'x'.repeat(40), BASE_URL: 'https://rm.example.com', POSTAL_ADDRESS: '1 Main St, Austin, TX 78701',
  RESEND_API_KEY: 're_test', EMAIL_FROM: 'Rival Monday <reports@rm.example.com>', EMAIL_REPLY_TO: 'help@rm.example.com',
  OWNER_ALERT_EMAIL: 'owner@example.com', STRIPE_SECRET_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: 'wh', STRIPE_PRICE_STANDARD: 'price_1',
};

export async function world({ env = {}, start = '2026-11-29T10:00:00Z', deps = {} } = {}) {
  let t = new Date(start).getTime();
  const mails = []; // lo que Resend entregó de verdad (una vez por clave de idempotencia)
  const requests = []; // cada petición recibida
  const accepted = new Map();
  const logs = [];
  const w = {
    mails, requests, logs, built: [], growth: [], balance: 50, resend: null, claude: null,
    set: (iso) => { t = new Date(iso).getTime(); },
    advance: (ms) => { t += ms; },
  };
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const store = await sqliteStore(':memory:');
  w.ctx = {
    config: loadConfig({ ...ENV, ...env }), store, now: () => new Date(t),
    log: (event, data = {}) => logs.push({ event, ...data }),
    fetch: async (url, init) => {
      const u = String(url?.url || url);
      if (u.startsWith('https://api.resend.com/')) {
        const key = init.headers['Idempotency-Key'];
        const body = JSON.parse(init.body);
        requests.push({ key, body });
        const forced = await w.resend?.({ key, body, n: requests.length });
        if (forced) return json(forced.status, forced.body || {}, forced.headers);
        if (!accepted.has(key)) { accepted.set(key, init.body); mails.push({ key, ...body, at: new Date(t).toISOString() }); }
        else if (accepted.get(key) !== init.body) return json(409, { name: 'invalid_idempotent_request' });
        return json(200, { id: 'em_1' });
      }
      if (u.startsWith('https://api.anthropic.com/')) return w.claude(JSON.parse(init.body), init);
      throw new Error(`red no permitida: ${u}`);
    },
    deps: {
      sleep: async () => {},
      tregBalanceUsd: async () => w.balance,
      buildReport: async (ctx, a) => {
        w.built.push(a);
        return {
          customerId: a.customerId, storeDomain: a.storeDomain, week: a.week, baseline: false, quiet: true, headline: 'A quiet week',
          rivals: a.rivals.map((r) => ({ ...r, isFirst: false, changes: [], stats: { products: 10 }, gaps: [] })), actions: [], costUsd: 0.02,
        };
      },
      renderReportEmail: (r, o) => ({ subject: `Report ${r.week}`, html: `<p>${r.headline}</p><a href="${o.manageUrl}">m</a>`, text: `${r.headline} ${r.rivals.flatMap((x) => x.gaps).join(' ')} ${o.upgradeUrl || ''}` }),
      renderReportPage: (r) => `<h1>${r.headline}</h1>`,
      runNicheWeek: async () => { w.growth.push('niche'); return { ok: 1 }; },
      runOutreachDay: async () => { w.growth.push('outreach'); return { ok: 1 }; },
      growthMetrics: async () => ({ visits: 0 }),
      ...deps,
    },
  };
  w.signup = async (email = 'ann@shop.com', confirm = true) => {
    const c = await createPendingCustomer(w.ctx, { email, storeDomain: 'shop.com', rivals: ['rival.com', 'other.com'], source: 'tool' });
    if (confirm) await confirmCustomer(w.ctx, new URL(confirmUrl(w.ctx, c.id)).searchParams.get('t'));
    return c.id;
  };
  w.customer = (id) => store.get('customers', id);
  w.patch = (id, p) => store.update('customers', id, (c) => ({ ...c, ...p }));
  w.to = (email) => mails.filter((m) => m.to[0] === email);
  return w;
}

export const claudeReply = (value, extra = {}) => new Response(JSON.stringify({
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  usage: { input_tokens: 1000, output_tokens: 100 }, ...extra,
}), { status: 200, headers: { 'content-type': 'application/json' } });
