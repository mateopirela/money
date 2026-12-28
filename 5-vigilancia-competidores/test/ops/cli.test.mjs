import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main, status } from '../../src/cli.mjs';
import { runTick } from '../../src/ops/tick.mjs';
import { ENV, world } from './helpers.mjs';

async function capture(fn) {
  const real = console.log; const out = [];
  console.log = (...a) => out.push(a.join(' '));
  try { return { code: await fn(), text: out.join('\n') }; } finally { console.log = real; }
}

test('status: cuentas correctas y ningún dato personal', async () => {
  const w = await world();
  await w.patch(await w.signup(), { status: 'active' });
  await w.patch(await w.signup('b@b.com'), { status: 'active', plan: 'bundle' });
  await runTick(w.ctx);
  const s = await status(w.ctx, 30);
  assert.equal(s.mrrUsd, 348);
  assert.equal(s.lastTick.late, false);
  const { text } = await capture(() => main(['status'], { ctx: w.ctx }));
  assert.doesNotMatch(text, /@|shop\.com|rival\.com/);
});

test('preflight: dice qué falta sin enseñar valores', async () => {
  const w = await world();
  const { code, text } = await capture(() => main(['preflight'], { ctx: w.ctx }));
  assert.equal(code, 1);
  assert.match(text, /FALTA TREG_TOKEN/);
  assert.match(text, /OK +POSTAL_ADDRESS/);
  for (const v of Object.values(ENV)) if (v !== 'wh') assert.ok(!text.includes(v));
});

test('demo: no gasta sin confirmar ni por debajo del máximo', async () => {
  const w = await world();
  const out = join(mkdtempSync(join(tmpdir(), 'demo-')), 'r.html');
  const args = ['demo', '--store', 'a.com', '--rivals', 'b.com,c.com', '--out', out];
  await capture(async () => {
    await assert.rejects(main(args, { ctx: w.ctx, confirm: async () => false }), /cancelado/);
    await assert.rejects(main([...args, '--max-usd', '0.01'], { ctx: w.ctx }), /max-usd/);
    assert.equal(w.built.length, 0);
    await main([...args, '--max-usd', '1'], { ctx: w.ctx });
  });
  assert.match(readFileSync(out, 'utf8'), /<h1>A quiet week/);
});

test('send-test solo escribe al dueño', async () => {
  const w = await world();
  assert.equal((await capture(() => main(['send-test'], { ctx: w.ctx }))).code, 0);
  assert.deepEqual(w.mails[0].to, ['owner@example.com']);
});
