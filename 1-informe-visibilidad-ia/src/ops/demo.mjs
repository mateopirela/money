// Mundo simulado: una ciudad con clínicas inventadas, un treg, un Stripe y un buzón falsos. El resto es el código real.
// Lo usan `npm run demo` y la prueba de extremo a extremo.
import { openDb } from '../db.mjs';
import { loadConfig } from '../config.mjs';
import { createTreg } from '../treg.mjs';
import { signPayload, verifySignature } from '../web/stripe.mjs';

const CLINICS = [
  // nombre, dominio, reseñas, nota, probabilidad de salir en una respuesta
  ['Harbor Implant Center', 'harborimplant.example', 1840, 4.9, 0.08],
  ['Palmetto Periodontics & Implant Dentistry', 'palmettoperio.example', 310, 5, 0.92],
  ['Bayside Oral Surgery', 'baysideoral.example', 420, 4.8, 0.7],
  ['Ybor Family Dental Implants', 'yborfamily.example', 960, 4.7, 0.12],
  ['Seminole Smile Studio', 'seminolesmile.example', 1210, 4.8, 0.05],
  ['Davis Islands Prosthodontics', 'davisprostho.example', 145, 4.9, 0.55],
  ['Gulfport Denture & Implant Clinic', 'gulfportdenture.example', 720, 4.5, 0.15],
  ['Tiny Tooth Office', 'tinytooth.example', 9, 5, 0.02],
];

// Azar repetible, para que la demostración dé siempre lo mismo.
function random(seed) {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const page = ([name, domain, , , ], n) => `# ${name}\n\nDental implants in Tampa, FL. Our office places single implants and full arch restorations.\n\n[Contact](https://${domain}/contact) · [Dental implants](https://${domain}/dental-implants)\n\nEmail: office@${domain}\n\nPhone: (813) 555-01${String(n).padStart(2, '0')}\n\n${n} Example Ave, Tampa, FL 33602\n`;

export function createWorld({ at = '2027-01-12T15:00:00Z', dbPath = ':memory:', baseUrl = 'https://demo.example', env = {} } = {}) {
  let time = new Date(at);
  const rnd = random(7);
  const inbox = [], sent = [], spend = [];
  const config = loadConfig({
    DB_PATH: dbPath, BASE_URL: baseUrl, BRAND_NAME: 'AI Visibility Report', SENDER_NAME: 'Sam Example', POSTAL_ADDRESS: '1 Example St, Tampa, FL 33602',
    MAIL_FROM: 'sam@mail.example', IMAP_URL: 'imaps://demo:demo@mail.example', SUPPORT_EMAIL: 'help@mail.example', OWNER_EMAIL: 'owner@mail.example', OUTREACH_ENABLED: 'true',
    MARKET_CITIES: 'Tampa,FL', TREG_TOKEN: 'demo', STRIPE_SECRET_KEY: 'sk_test_demo', STRIPE_WEBHOOK_SECRET: 'whsec_demo', ENCRYPTION_KEY: 'ab'.repeat(32), ...env,
  });
  const now = () => new Date(time);
  const db = openDb(dbPath);

  const answer = () => {
    const named = CLINICS.filter((c) => rnd() < c[4]);
    const markdown = named.length ? `Here are clinics to consider in Tampa:\n\n${named.map((c, i) => `${i + 1}. **${c[0]}** – offers implant treatment ([site](https://${c[1]}/)).`).join('\n')}\n\nAsk each one for a full written quote.` : 'Ask your dentist for a referral and compare written quotes.';
    return { answer: markdown.replace(/\*\*/g, ''), markdown, sources: named.map((c, i) => ({ position: i + 1, url: `https://${c[1]}/`, title: c[0] })) };
  };
  const tools = {
    'treg.google.serp.maps': (b) => ({ places: /seo|marketing/i.test(b.q) ? [] : CLINICS.map(([name, domain, reviews, rating], i) => ({ name, website: `https://${domain}/`, place_id: `demo-${i}`, cid: `${i}`, city: 'Tampa', region: 'Florida', country: 'US', street: `${i} Example Ave`, address: `${i} Example Ave, Tampa, FL 33602`, phone: `+1 813-555-01${String(i).padStart(2, '0')}`, rating, review_count: reviews, category: 'Dental implants provider', categories: ['Dental implants provider'], business_status: 'operational' })) }),
    'treg.ai-search.chatgpt.scrape': answer, 'treg.ai-search.gemini.scrape': answer,
    'treg.web.extract': (b) => { const i = CLINICS.findIndex((c) => b.url.includes(c[1])); return { pages: [{ url: b.url, final_url: b.url, status_code: 200, markdown: i < 0 ? '' : page(CLINICS[i], i) }] }; },
    'treg.people.search': () => ({ people: [], count: 0, next_cursor: null }),
    'treg.people.email.verify': () => ({ valid: true, status: 'valid' }),
  };
  const COST = { 'treg.ai-search.chatgpt.scrape': 2000, 'treg.ai-search.gemini.scrape': 1600, 'treg.google.serp.maps': 280, 'treg.web.extract': 380, 'treg.people.email.verify': 750 };
  const json = (o, headers) => new Response(JSON.stringify(o), { status: 200, headers });
  const tregFetch = async (url, init) => {
    if (new URL(url).pathname === '/home') return json({ balance_micro: 9_000_000 });
    const id = new URL(url).pathname.replace('/call/', '');
    if (!tools[id]) return new Response('{"error":"unknown_tool"}', { status: 404 });
    spend.push(id);
    return json({ output: tools[id](JSON.parse(init.body)), _treg: { outcome: 'hit' } }, { 'x-treg-call-id': `demo_${spend.length}`, 'x-treg-cost-micro': String(COST[id] || 0) });
  };

  const stripeCalls = [];
  const ctx = {
    config, db, now, log: () => {}, llm: null,
    fetch: async (url) => { throw new Error(`sin red en la demostración: ${new URL(url).host}`); },
    treg: createTreg({ db, config, now, fetch: tregFetch, sleep: async () => {} }),
    mailer: {
      send: async (m) => { const messageId = m.messageId || `<x${sent.length}@mail.example>`; sent.push({ ...m, messageId, at: now() }); return { messageId }; },
      fetchNew: async () => inbox.filter((m) => !m.seen), markSeen: async (uid) => { inbox.find((m) => m.uid === uid).seen = true; },
    },
    stripe: {
      request: async (method, path, params) => { stripeCalls.push({ method, path, params }); return path === '/v1/checkout/sessions' ? { id: `cs_${stripeCalls.length}`, url: `${baseUrl}/thanks` } : { id: `obj_${stripeCalls.length}`, status: 'succeeded', data: [] }; },
      verifyWebhook: (raw, header) => verifySignature(raw, header, config.stripe.webhookSecret, { nowMs: +now() }),
    },
  };
  return {
    ctx, sent, inbox, spend, stripeCalls,
    advance: (hours) => { time = new Date(+time + hours * 3.6e6); },
    reply: (to, text) => inbox.push({ uid: inbox.length + 1, messageId: `<r${inbox.length}@${to.to.split('@')[1]}>`, inReplyTo: to.messageId, references: [to.messageId], from: to.to, to: 'sam@mail.example', subject: `Re: ${to.subject}`, text, headers: {}, date: now() }),
    /** Evento de Stripe firmado como lo firma Stripe. */
    signed: (event) => { const raw = JSON.stringify(event); const t = Math.floor(+now() / 1000); return { raw, header: `t=${t},v1=${signPayload(raw, config.stripe.webhookSecret, t)}` }; },
  };
}
