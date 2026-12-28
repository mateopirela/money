import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

Object.assign(process.env, { DATA_DIR: mkdtempSync(join(tmpdir(), 'sandbox-')), ANTHROPIC_API_KEY: 'k', STRIPE_SECRET_KEY: 'k', STRIPE_WEBHOOK_SECRET: 'k', RESEND_API_KEY: 'k', MAIL_FROM: 'a@example.com', MAIL_DRY_RUN: '' });
const { openStudio, checkStudio } = await import('../../src/creative/render.mjs');
const { switches } = await import('../../src/shop/settings.mjs');
const { problems } = await import('../../src/ops.mjs');

test('without a sandbox, production draws and sells nothing unless the owner says so', async (t) => {
  t.after(() => { delete process.env.NODE_ENV; delete process.env.ALLOW_CHROMIUM_WITHOUT_SANDBOX; });
  const tried = []; let works = false;
  t.mock.method(chromium, 'launch', async (o) => { tried.push(o.chromiumSandbox); if (o.chromiumSandbox && !works) throw new Error('Chromium sandboxing failed!\nCall log:\n  - x'); return { close: async () => {} }; });
  process.env.NODE_ENV = 'production';
  await assert.rejects(openStudio(), { code: 'no_sandbox' }); assert.deepEqual(tried, [true]);
  assert.equal((await checkStudio()).ok, false);
  const off = switches(); assert.equal(off.payments.on, false); assert.equal(off.samples.on, false); assert.match(off.payments.reason, /sandbox/);
  assert.equal(off.payments.keys, true, 'orders already paid are still reconciled');
  assert.ok(problems(null).some((p) => p.code === 'cannot_draw' && p.level === 'critical'));
  works = true; await checkStudio(); assert.equal(switches().payments.on, true);
  works = false; process.env.ALLOW_CHROMIUM_WITHOUT_SANDBOX = 'true'; assert.equal((await checkStudio()).ok, true); assert.equal(tried.at(-1), false);
});
