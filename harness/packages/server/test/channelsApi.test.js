// Configuracion de los canales desde la consola: `/api/channels` con los tres
// canales, y el guardado de correo y WhatsApp (con la clave enmascarada).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

const json = { 'Content-Type': 'application/json' };

test('GET /api/channels trae telegram, email y whatsapp', async () => {
  const { instance, base } = await startServer();
  try {
    const data = await (await fetch(`${base}/api/channels`)).json();
    assert.equal(data.telegram.tokenSet, false);
    assert.equal(data.email.configured, false);
    assert.equal(data.email.folder, 'INBOX');
    assert.equal(data.email.running, false);
    assert.equal(data.whatsapp.tokenSet, false);
    assert.deepEqual(data.whatsapp.to, []);
  } finally {
    await instance.close();
  }
});

test('guarda el correo y no pisa la clave con la mascara', async () => {
  const { instance, base } = await startServer();
  try {
    let res = await fetch(`${base}/api/channels/email`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ user: 'bot@ejemplo.com', allowedFrom: 'jefe@ejemplo.com, ana@ejemplo.com' }),
    });
    let data = await res.json();
    assert.equal(data.email.user, 'bot@ejemplo.com');
    assert.deepEqual(data.email.allowedFrom, ['jefe@ejemplo.com', 'ana@ejemplo.com']);
    assert.equal(data.email.configured, false);

    res = await fetch(`${base}/api/channels/email`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({
        imapHost: '127.0.0.1',
        imapPort: 1,
        imapSecure: false,
        smtpHost: '127.0.0.1',
        smtpPort: 1,
        smtpSecure: false,
        password: 'claveDeAplicacion',
        pollSeconds: 3600,
      }),
    });
    data = await res.json();
    assert.equal(data.email.passwordSet, true);
    assert.equal(data.email.configured, true);
    assert.match(data.email.passwordHint, /cion$/);
    assert.doesNotMatch(JSON.stringify(data), /claveDeAplicacion/);

    // Mandar la mascara no pisa la clave real (igual que el token de Telegram).
    res = await fetch(`${base}/api/channels/email`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ password: data.email.passwordHint, folder: 'Facturas' }),
    });
    data = await res.json();
    assert.equal(data.email.passwordSet, true);
    assert.match(data.email.passwordHint, /cion$/);
    assert.equal(data.email.folder, 'Facturas');
  } finally {
    await instance.close();
  }
});

test('probar el correo sin configuracion responde el error, no revienta', async () => {
  const { instance, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/channels/email/test`, { method: 'POST', headers: json, body: JSON.stringify({}) });
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.match(data.error, /Faltan/);
  } finally {
    await instance.close();
  }
});

test('guarda WhatsApp con el token enmascarado', async () => {
  const { instance, base } = await startServer();
  try {
    let res = await fetch(`${base}/api/channels/whatsapp`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ token: 'EAAGtokenSecreto123', phoneNumberId: '1234567890', to: '+5491155550000, +5491122222222' }),
    });
    let data = await res.json();
    assert.equal(data.whatsapp.tokenSet, true);
    assert.match(data.whatsapp.tokenHint, /123$/);
    assert.doesNotMatch(JSON.stringify(data), /EAAGtokenSecreto/);
    assert.equal(data.whatsapp.phoneNumberId, '1234567890');
    assert.deepEqual(data.whatsapp.to, ['5491155550000', '5491122222222']);
    assert.equal(data.whatsapp.running, true);

    // La mascara no pisa el token real.
    res = await fetch(`${base}/api/channels/whatsapp`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ token: data.whatsapp.tokenHint, to: '5491111111111, 5491122222222' }),
    });
    data = await res.json();
    assert.equal(data.whatsapp.tokenSet, true);
    assert.match(data.whatsapp.tokenHint, /123$/);
    assert.deepEqual(data.whatsapp.to, ['5491111111111', '5491122222222']);
  } finally {
    await instance.close();
  }
});
