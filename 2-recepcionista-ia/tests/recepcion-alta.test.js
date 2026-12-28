import test from 'node:test';
import assert from 'node:assert/strict';
import { montarLinea, PERFIL } from './recepcion-ayuda.js';
import { tick } from '../src/nucleo/rutinas.js';
import { aprovisionarCliente, asegurarLineaDemo, liberarCliente, numeroDemo, sincronizarPerfil } from '../src/recepcion/index.js';

test('alta: corte antes y después de cada llamada, sin comprar ni pagar dos veces', async () => {
  const p = await montarLinea();
  await aprovisionarCliente(p.ctx, await p.crearCliente());
  const pasos = p.f.n; assert.ok(pasos > 10);
  for (let i = 0; i < pasos; i++) for (const modo of ['antes', 'despues']) {
    const id = await p.crearCliente(), antes = { a: p.f.agentes.length, n: p.f.numeros.length, correos: p.f.correos.length };
    p.f.n = 0; p.f.corte = { i, modo };
    await assert.rejects(aprovisionarCliente(p.ctx, id), /corte|Sin respuesta/, `${i} ${modo}`);
    p.f.corte = null;
    const r = await aprovisionarCliente(p.ctx, id);
    assert.equal(r.estado, 'activa');
    assert.equal(p.f.agentes.length - antes.a, 1, `agentes ${i} ${modo}`);
    assert.equal(p.f.numeros.length - antes.n, 1, `números ${i} ${modo}`);
    assert.equal(p.f.credito[p.f.numeros.at(-1).id], 2, `crédito ${i} ${modo}`);
    assert.equal(p.f.correos.length - antes.correos, 1);
    await aprovisionarCliente(p.ctx, id);
    assert.equal(p.f.numeros.length - antes.n, 1);
  }
  await p.cerrar();
});

test('alta: corte entre pagar el crédito y anotarlo, y dos altas a la vez', async () => {
  const p = await montarLinea(); const id = await p.crearCliente();
  const r = await Promise.all([aprovisionarCliente(p.ctx, id), aprovisionarCliente(p.ctx, id)]);
  assert.equal(r.filter((x) => x.ocupada).length, 1); assert.equal(p.f.numeros.length, 1);
  await p.sql(`update lineas set detalle = detalle - 'credito_alta'`);
  await aprovisionarCliente(p.ctx, id);
  assert.equal(p.f.credito.num_1, 2);
  await p.cerrar();
});

test('alta: prefijo del negocio, cambio a cualquiera solo con rechazo claro, transferencia y avisos', async () => {
  const p = await montarLinea(); const id = await p.crearCliente();
  const buy = p.respuestas['agentline.numbers.buy'];
  p.respuestas['agentline.numbers.buy'] = () => ({ estado: 402 });
  await assert.rejects(aprovisionarCliente(p.ctx, id), { estado: 402 });
  assert.equal(p.peticiones.filter((x) => x.herramienta === 'agentline.numbers.buy').length, 1); // sin saldo no se insiste con otra zona
  p.respuestas['agentline.numbers.buy'] = buy; p.f.sinZona = true;
  await tick(p.ctx, { solo: 'aprovisionar-pendientes' });
  assert.equal(p.f.numeros[0].area, null);
  const a = p.f.agentes[0];
  assert.equal(a.owner_phone, '+18135550101');
  assert.equal(p.f.webhook.url, `https://app.example.com/webhooks/agentline/${(await p.sql('select id from lineas'))[0].id}`);
  assert.equal(p.f.habilidades.mode, 'on');
  assert.match(p.f.correos[0].text, /\*71/); assert.match(p.f.sms[0].body, /\(813\) 555-1000/);
  // Mismo teléfono para negocio y dueño: transferir volvería en bucle.
  p.f.sinZona = false; await aprovisionarCliente(p.ctx, await p.crearCliente({ telefono_dueno: '+18135550100' }));
  assert.equal(p.f.agentes[1].owner_phone, null); assert.equal(p.f.numeros[1].area, '813');
  await p.cerrar();
});

test('perfil: solo publica si cambia y pisa la tarifa retirada; baja y regreso', async () => {
  const p = await montarLinea(); const id = await p.crearCliente(); await aprovisionarCliente(p.ctx, id);
  assert.equal((await sincronizarPerfil(p.ctx, id)).cambios, false);
  await p.sql('update clientes set perfil=$2 where id=$1', [id, JSON.stringify({ ...PERFIL, tarifas: [] })]);
  await tick(p.ctx, { solo: 'aprovisionar-pendientes' });
  assert.match(p.f.saber.rates, /No rates are published/); assert.doesNotMatch(p.f.agentes[0].system_prompt, /\$89/);
  await p.sql(`update clientes set estado='cancelado' where id=$1`, [id]);
  await liberarCliente(p.ctx, id); await liberarCliente(p.ctx, id);
  assert.equal(p.f.numeros[0].status, 'released'); assert.match(p.f.correos.at(-1).subject, /turn off call forwarding/);
  await p.sql(`update clientes set estado='activo' where id=$1`, [id]);
  assert.equal((await aprovisionarCliente(p.ctx, id)).numero, '+18135551001');
  assert.equal(p.f.agentes.length, 1); assert.equal(p.f.credito.num_2, 2);
  await p.cerrar();
});

test('crédito: repone por uso, se detiene en la prueba y cubre hasta el 150 % a quien paga', async () => {
  const p = await montarLinea(); const a = await p.crearLinea();
  const correr = async () => { p.avanzar(16); return tick(p.ctx, { solo: 'credito-lineas' }); };
  const gastar = (l, min) => p.sql(`insert into llamadas (id, linea_id, cliente_id, duracion_s, estado, creado) values ($1,$2,$3,$4,'completada',$5)`, [`g${Math.random()}`, l.id, l.clienteId, min * 60, p.ctx.ahora()]);
  await correr(); assert.equal(p.f.credito.num_1, 2); // de sobra: no compra
  p.f.gastado = 1.9; await gastar(a, 16); await correr();
  assert.ok(p.f.credito.num_1 > 2);
  await gastar(a, 33); await correr(); // 49 de 60
  assert.match(p.f.correos.at(-1).subject, /80% of your trial/);
  await gastar(a, 12); const tenia = p.f.credito.num_1; p.f.gastado = tenia; await correr(); await correr();
  assert.equal(p.f.credito.num_1, tenia); assert.match(p.f.correos.at(-1).subject, /trial minutes are used up/);
  assert.equal(p.f.correos.length, 2);

  await p.sql(`update clientes set estado='activo', prueba_hasta=$1`, [p.ctx.ahora()]); p.avanzar(1);
  await correr(); assert.ok(p.f.credito.num_1 > tenia); // los minutos de la prueba no cuentan
  await gastar(a, 505); p.f.gastado = p.f.credito.num_1; let antes = p.f.credito.num_1; await correr();
  assert.ok(p.f.credito.num_1 > antes); assert.match(p.f.correos.at(-1).text, /up to 750 minutes/);
  await gastar(a, 250); p.f.gastado = antes = p.f.credito.num_1; await correr();
  assert.equal(p.f.credito.num_1, antes); assert.match(p.f.correos.at(-1).subject, /pausing until the 1st/);
  assert.equal((await p.ctx.ajuste('alertas_calidad'))[0].tipo, 'tope_minutos');
  await p.cerrar();
});

test('crédito: una compra cortada se repite sin pagar dos veces; un tope deja alerta', async () => {
  const p = await montarLinea({ env: { TREG_TOPE_DIARIO_USD: '1' } }); await p.crearLinea({ estado: 'activo' });
  const correr = async () => { p.avanzar(16); return tick(p.ctx, { solo: 'credito-lineas' }); };
  p.f.gastado = 1.9; p.f.n = 0; p.f.corte = { i: 1, modo: 'despues' };
  assert.match((await correr())['credito-lineas'].error, /fallaron/);
  assert.equal((await p.ctx.ajuste('alertas_calidad'))[0].tipo, 'credito_linea'); // objetivo 3 USD, tope 1
  p.ctx.config.topeTregDiarioUsd = 50; p.f.n = 0;
  await correr(); const uno = p.f.credito.num_1; assert.ok(uno > 2);
  p.f.corte = null; await correr();
  assert.equal(p.f.credito.num_1, uno); assert.equal(p.f.claves.size, 1);
  await p.cerrar();
});

test('renovación, recordatorio de desvío y resumen semanal', async () => {
  const p = await montarLinea({ fecha: '2027-01-20T18:00:00Z' }); const a = await p.crearLinea(); const baja = await p.crearLinea({ estado: 'pausado' });
  await tick(p.ctx, { solo: 'renovar-numeros' }); assert.equal(p.f.renovaciones, undefined);
  p.avanzar(5 * 1440); await tick(p.ctx, { solo: 'renovar-numeros' }); await tick(p.ctx, { solo: 'renovar-numeros', forzar: true });
  assert.equal(p.f.renovaciones, 1); assert.equal(p.f.numeros[1].renews_at, '2027-01-27T18:00:00Z');
  await tick(p.ctx, { solo: 'recordatorio-desvio' }); await tick(p.ctx, { solo: 'recordatorio-desvio', forzar: true });
  assert.equal(p.f.correos.filter((c) => /not received a call/.test(c.subject)).length, 1);
  await p.sql('update lineas set desvio_verificado=$1', [p.ctx.ahora()]);
  await p.sql(`insert into llamadas (id, linea_id, cliente_id, duracion_s, estado, creado, auditoria) values ('x',$1,$2,120,'completada',$3,'{"preguntas_sugeridas":["Do you install heaters?"]}')`, [a.id, a.clienteId, p.ctx.ahora()]);
  await tick(p.ctx, { solo: 'resumen-semanal' }); // 25 de enero de 2027: lunes
  p.avanzar(120); await tick(p.ctx, { solo: 'resumen-semanal' });
  const r = p.f.correos.filter((c) => /^Your week/.test(c.subject));
  assert.equal(r.length, 1); assert.match(r[0].text, /Calls answered: 1\nMinutes: 2/); assert.match(r[0].text, /install heaters/);
  assert.ok(baja.id);
  await p.cerrar();
});

test('línea demo: solo con el ajuste encendido y una sola compra', async () => {
  const p = await montarLinea();
  assert.equal(await asegurarLineaDemo(p.ctx), null); assert.equal(await numeroDemo(p.ctx), null); assert.equal(p.peticiones.length, 0);
  await p.ctx.fijarAjuste('demo_activa', true);
  await asegurarLineaDemo(p.ctx); await asegurarLineaDemo(p.ctx);
  assert.equal(p.f.numeros.length, 1); assert.deepEqual(await numeroDemo(p.ctx), { numero: '+18135551000' });
  assert.deepEqual(p.f.habilidades.abilities.map((h) => h.name), ['load_demo', 'register_interest']);
  assert.equal(p.f.sms.length, 0);
  await p.cerrar();
});

test('número vencido que AgentLine ya no tiene: se compra otro y se avisa', async () => {
  const p = await montarLinea(), l = await p.crearLinea({ estado: 'activo', prueba_hasta: null }), viejo = p.f.numeros[0];
  await p.sql(`update lineas set numero='+18135559999' where id=$1`, [l.id]);
  viejo.status = 'released'; p.respuestas['agentline.numbers.get'] = { estado: 404 };
  p.avanzar(40 * 1440); await tick(p.ctx, { solo: 'renovar-numeros', forzar: true });
  delete p.respuestas['agentline.numbers.get'];
  await tick(p.ctx, { solo: 'aprovisionar-pendientes', forzar: true });
  const [x] = await p.sql('select * from lineas where id=$1', [l.id]);
  assert.equal(x.estado, 'activa'); assert.notEqual(x.numero_id, viejo.id);
  assert.match((await p.sql(`select texto from avisos where clave=$1`, [`alta:${x.numero_id}:email`]))[0].texto, /It replaces .* no longer works/);
  await p.cerrar();
});
