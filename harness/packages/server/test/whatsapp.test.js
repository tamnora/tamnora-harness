// WhatsApp: lo unico que hace es avisar por la Cloud API. Se prueba el cuerpo
// que viaja a Meta y que el canal no arranque sin configuracion.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../core/src/index.js';
import { normalizeWhatsAppNumber, sendWhatsAppText, startWhatsAppChannel } from '../src/lib/channels/whatsapp.js';

function stubFetch() {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method, headers: opts.headers, body: JSON.parse(opts.body) });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.1' }] }) };
  };
  return { calls, restore: () => { global.fetch = original; } };
}

test('manda el texto con el formato que espera la Cloud API', async () => {
  const mock = stubFetch();
  try {
    await sendWhatsAppText({
      token: 'EAAGtoken',
      phoneNumberId: '1234567890',
      to: '+54 9 11 5555-0000',
      body: 'aviso de prueba',
    });
    assert.equal(mock.calls.length, 1);
    const call = mock.calls[0];
    assert.equal(call.url, 'https://graph.facebook.com/v21.0/1234567890/messages');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.Authorization, 'Bearer EAAGtoken');
    assert.deepEqual(call.body, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '5491155550000',
      type: 'text',
      text: { body: 'aviso de prueba', preview_url: false },
    });
  } finally {
    mock.restore();
  }
});

test('el canal avisa el fin de turno con el nombre del proyecto', async () => {
  const mock = stubFetch();
  const store = new Store(':memory:');
  const sessionId = store.createSession({ title: 't', provider: 'fake', model: 'm', cwd: '/proyectos/academia' });
  const channel = startWhatsAppChannel(
    { store },
    { token: 'EAAG', phoneNumberId: '1', to: '5491100000000', notify: { enabled: true }, log: () => {} }
  );
  try {
    assert.ok(channel, 'el canal tiene que arrancar con token, id y destinatario');
    channel.notify(sessionId, { type: 'done', data: { content: 'listo el informe' } });
    channel.notify(sessionId, { type: 'permission', data: { name: 'bash', args: { command: 'pnpm test' } } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(mock.calls.length, 2);
    assert.match(mock.calls[0].body.text.body, /^\[academia\] ✓ Sesión terminada/);
    assert.match(mock.calls[0].body.text.body, /listo el informe/);
    assert.match(mock.calls[1].body.text.body, /Permiso:.*bash.*pnpm test/);
  } finally {
    mock.restore();
    store.close();
  }
});

test('sin token, numero o destinatario el canal no arranca', () => {
  const store = new Store(':memory:');
  assert.equal(startWhatsAppChannel({ store }, { token: '', phoneNumberId: '1', to: ['1'] }), null);
  assert.equal(startWhatsAppChannel({ store }, { token: 'x', phoneNumberId: '', to: ['1'] }), null);
  assert.equal(startWhatsAppChannel({ store }, { token: 'x', phoneNumberId: '1', to: [] }), null);
  store.close();
});

test('normaliza el numero a digitos', () => {
  assert.equal(normalizeWhatsAppNumber('+54 9 11-5555-0000'), '5491155550000');
});
