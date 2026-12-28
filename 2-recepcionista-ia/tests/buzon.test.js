import test from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { clasificarFallo, desarmar } from '../src/nucleo/buzon.js';

const correo = (l) => Buffer.from(l.join('\r\n'));

test('fallos de SMTP: solo se repite lo que seguro no salió', () => {
  assert.deepEqual(clasificarFallo({ responseCode: 550, command: 'RCPT TO' }), { rebote: true });
  assert.deepEqual(clasificarFallo({ responseCode: 554, command: 'DATA' }), { definitivo: true });
  assert.deepEqual(clasificarFallo({ responseCode: 451 }), { noSalio: true });
  assert.deepEqual(clasificarFallo({ code: 'EAUTH' }), { noSalio: true });
  assert.deepEqual(clasificarFallo({ code: 'ESOCKET', syscall: 'connect' }), { noSalio: true });
  assert.deepEqual(clasificarFallo({ code: 'ETIMEDOUT' }), { desconocido: true });
});

test('rebote: destinatario, tipo e id del original', async () => {
  const m = await desarmar(simpleParser, correo(['From: Mail Delivery <MAILER-DAEMON@mx.example.net>', 'To: sam@out.example.com', 'Subject: Undelivered', 'Message-ID: <dsn1@mx>',
    'MIME-Version: 1.0', 'Content-Type: multipart/report; report-type=delivery-status; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'Failed', '--b', 'Content-Type: message/delivery-status', '',
    'Reporting-MTA: dns; mx', '', 'Final-Recipient: rfc822; dana@shop.example.net', 'Action: failed', 'Status: 5.1.1', '', '--b', 'Content-Type: message/rfc822', '', 'Message-ID: <orig@out.example.com>', 'Subject: x', '', 'hi', '--b--', '']));
  assert.deepEqual(m.rebote, { para: 'dana@shop.example.net', permanente: true, temporal: false, original: '<orig@out.example.com>' });
});

test('autenticación: manda la cabecera de nuestro servidor, no la que añada el remitente', async () => {
  const m = await desarmar(simpleParser, correo(['Authentication-Results: mx.nuestro; dkim=fail; spf=fail; dmarc=fail', 'Authentication-Results: falso; dkim=pass; spf=pass; dmarc=pass',
    'From: Dana <dana@example.net>', 'Subject: hi', 'Message-ID: <a@b>', '', 'Hello']));
  assert.equal(m.rebote, null); assert.equal(m.de, 'dana@example.net'); assert.equal(m.texto.trim(), 'Hello');
  assert.deepEqual(m.autenticacion, { spf: 'fail', dkim: 'fail', dmarc: 'fail' });
});
