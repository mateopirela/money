import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeWithClaude } from '../../src/ops/llm.mjs';
import { claudeReply, world } from './helpers.mjs';

const schema = { type: 'object', additionalProperties: false, required: ['t'], properties: { t: { type: 'string', maxLength: 5 } } };
const ask = (w, x = {}) => writeWithClaude(w.ctx, { system: 'S', input: { a: 1 }, schema, maxTokens: 100, ...x });
const on = (claude, env = {}) => world({ env: { ANTHROPIC_API_KEY: 'sk', ...env } }).then((w) => { w.claude = claude; return w; });

test('sin clave devuelve null sin llamar', async () => {
  assert.equal(await ask(await world()), null);
});

test('la petición cumple lo que exige Opus 5.6 y el coste se anota', async () => {
  let body; let headers;
  const w = await on((b, init) => { body = b; headers = new Headers(init.headers); return claudeReply({ t: 'ok' }); });
  assert.deepEqual(await ask(w), { t: 'ok' });
  assert.equal(body.model, 'claude-opus-5-6');
  assert.equal(body.thinking, undefined);
  assert.equal(body.fallbacks, 'default');
  assert.match(headers.get('anthropic-beta'), /server-side-fallback-2026-07-01/);
  assert.equal(body.output_config.effort, 'low');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.output_config.format.schema.properties.t.maxLength, undefined);
  const [u] = await w.ctx.store.list('llmUsage');
  assert.ok(Math.abs(u.costUsd - 0.006) < 1e-9);
});

test('cualquier respuesta no usable es null', async () => {
  for (const r of [
    () => claudeReply('', { stop_reason: 'refusal', content: [] }),
    () => claudeReply('{"t":', { stop_reason: 'schema_enforcement_failed' }),
    () => claudeReply({ t: 'ok' }, { stop_reason: 'max_tokens' }),
    () => claudeReply('no es json'),
    () => claudeReply({ t: 'demasiado largo' }),
    () => new Response('{}', { status: 400 }),
    () => { throw new Error('red'); },
  ]) assert.equal(await ask(await on(r)), null);
});

test('tope diario y clave rechazada', async () => {
  let calls = 0;
  const w = await on(() => { calls += 1; return claudeReply({ t: 'ok' }); });
  w.ctx.config.llm.dailyBudgetUsd = 0.01;
  assert.equal(await ask(w), null);
  assert.equal(calls, 0);
  const v = await on(() => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'x' } }), { status: 401 }));
  await ask(v);
  assert.equal((await v.ctx.store.get('alerts', 'llm-account')).needsOwner, true);
  assert.equal((await v.ctx.store.list('llmUsage'))[0].costUsd, 0);
});
