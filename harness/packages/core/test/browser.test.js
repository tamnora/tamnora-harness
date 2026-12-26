import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { browserCandidates, CdpConnection, findBrowserPath } from '../src/browser/index.js';

test('findBrowserPath respeta TAMNORA_BROWSER cuando el archivo existe', () => {
  const self = fileURLToPath(import.meta.url);
  assert.ok(existsSync(self));
  const previous = process.env.TAMNORA_BROWSER;
  process.env.TAMNORA_BROWSER = self;
  try {
    assert.equal(findBrowserPath(), self);
  } finally {
    if (previous === undefined) delete process.env.TAMNORA_BROWSER;
    else process.env.TAMNORA_BROWSER = previous;
  }
});

test('en Android busca el chromium de Termux', () => {
  // Sin candidatos para `android`, `screenshot`/`console_errors` no encontraban
  // navegador aunque estuviera instalado con `pkg install x11-repo chromium`.
  const candidatos = browserCandidates('android');
  assert.ok(candidatos.length > 0, 'android tiene candidatos');
  assert.ok(
    candidatos.some((ruta) => ruta.endsWith('/bin/chromium')),
    `candidatos: ${candidatos.join(', ')}`
  );
});

// WebSocket de mentira: anota lo enviado y contesta lo que le diga la prueba.
class FakeWs {
  constructor() {
    this.handlers = {};
    this.sent = [];
    this.reply = () => {};
  }

  addEventListener(type, fn) {
    (this.handlers[type] ??= []).push(fn);
  }

  send(data) {
    const message = JSON.parse(data);
    this.sent.push(message);
    this.reply(message);
  }

  emit(type, event) {
    for (const fn of this.handlers[type] ?? []) fn(event);
  }

  close() {}
}

test('CdpConnection.send rechaza si el navegador no contesta', async () => {
  const ws = new FakeWs();
  const conn = new CdpConnection(ws);
  await assert.rejects(conn.send('Page.enable', {}, undefined, 30), /no respondió a Page\.enable/);
  assert.equal(conn.pending.size, 0, 'el pedido vencido queda colgado en pending');
});

test('CdpConnection.send resuelve con la respuesta y limpia el pendiente', async () => {
  const ws = new FakeWs();
  ws.reply = (message) =>
    ws.emit('message', { data: JSON.stringify({ id: message.id, result: { ok: true } }) });
  const conn = new CdpConnection(ws);
  assert.deepEqual(await conn.send('Runtime.evaluate', { expression: '1' }, 's1'), { ok: true });
  assert.equal(ws.sent[0].sessionId, 's1');
  assert.equal(conn.pending.size, 0);
});

test('CdpConnection.send rechaza el error de CDP y el socket caido', async () => {
  const ws = new FakeWs();
  ws.reply = (message) =>
    ws.emit('message', { data: JSON.stringify({ id: message.id, error: { message: 'no existe' } }) });
  const conn = new CdpConnection(ws);
  await assert.rejects(conn.send('Page.navigate', {}, undefined, 1000), /no existe/);

  const roto = new FakeWs();
  roto.send = () => {
    throw new Error('socket cerrado');
  };
  const otro = new CdpConnection(roto);
  await assert.rejects(otro.send('Page.enable', {}, undefined, 1000), /socket cerrado/);
  assert.equal(otro.pending.size, 0);
});
