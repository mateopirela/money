import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { makeServer } from '../../src/server.mjs';
import { LIMITS } from '../../src/web/app.mjs';
import { makeCtx } from './helpers.mjs';

/** Pide enlaces por encima del tope, cada vez con una X-Forwarded-For distinta; devuelve el último estado. */
async function lastStatus(env) {
  const ctx = await makeCtx({ env });
  const server = makeServer(ctx).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    let status;
    for (let i = 0; i <= LIMITS.linkPerVisitor; i++) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/manage/link`, {
        method: 'POST', body: new URLSearchParams({ email: 'nadie@shop.com' }), headers: { 'x-forwarded-for': `10.0.0.${i}`, 'sec-fetch-site': 'same-origin' },
      });
      await res.arrayBuffer();
      status = res.status;
    }
    return { status, warnings: ctx.calls.log.filter((l) => l.event === 'server.proxy_not_trusted').length };
  } finally { server.closeAllConnections(); server.close(); }
}

test('por defecto X-Forwarded-For no cambia la identidad del visitante, y se avisa una vez', async () => {
  assert.deepEqual(await lastStatus({}), { status: 429, warnings: 1 });
});

test('con TRUST_PROXY=true el límite cuenta por la dirección que añade el proxy', async () => {
  assert.deepEqual(await lastStatus({ TRUST_PROXY: 'true' }), { status: 200, warnings: 0 });
});
