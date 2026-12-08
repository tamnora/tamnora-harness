// Repro: tocar el boton de un permiso que ya no existe.
//
// El broker (`approvals.decide`) devuelve `false` cuando el permiso expiro o ya
// se resolvio, pero el callback de Telegram ignora el retorno y siempre contesta
// "Permitido". El usuario cree que autorizo y el server no cambio nada: es el
// sintoma de "autorice desde Telegram y la consola no respondio".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApprovalBroker } from '../src/lib/approvals.js';
import { handleCallback } from '../src/lib/channels/telegram/commands.js';

function mockFetch() {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    calls.push({ method: String(url).split('/').pop(), body: opts.body ? JSON.parse(opts.body) : {} });
    return { ok: true, json: async () => ({ ok: true, result: true }) };
  };
  return { calls, restore: () => { global.fetch = original; } };
}

function makeT() {
  const approvals = createApprovalBroker({ timeoutMs: 50 });
  const autoApprove = [];
  return {
    approvals,
    autoApprove,
    T: {
      token: 'T',
      ctx: { approvals, setAutoApprove: (sessionId, value) => autoApprove.push([sessionId, value]) },
      askSessions: new Map(),
    },
  };
}

const query = (data) => ({
  id: 'cb1',
  data,
  message: { chat: { id: 42 }, message_id: 7 },
});

test('un permiso ya resuelto no contesta "Permitido"', async () => {
  const { calls, restore } = mockFetch();
  const { approvals, autoApprove, T } = makeT();
  try {
    // Un permiso que existe y se gana antes de que el usuario toque el boton.
    const pendiente = approvals.ask('ask-1', { sessionId: 's1', name: 'bash', args: {} });
    assert.equal(approvals.decide('ask-1', true), true);
    assert.equal(await pendiente, true);

    // Ahora el boton viejo se toca de nuevo: el askId ya no esta en el broker.
    await handleCallback(T, query('perm:ask-1:allow'));

    const toast = calls.find((c) => c.method === 'answerCallbackQuery')?.body?.text;
    assert.notEqual(toast, 'Permitido', `el boton de un permiso vencido no puede decir "Permitido" (dijo: ${toast})`);
    assert.match(String(toast), /ya no|expir|vencid|resuelto/i, `el toast tiene que explicar que ya no aplica: ${toast}`);
    // Y no toca el auto-approve de la sesion con un askId que no existe.
    assert.deepEqual(autoApprove, [], 'sin permiso vigente no se activa el auto-approve');
  } finally {
    restore();
  }
});

test('un permiso inexistente nunca existio tampoco dice "Permitido"', async () => {
  const { calls, restore } = mockFetch();
  const { T } = makeT();
  try {
    await handleCallback(T, query('perm:no-existe:allow'));
    const toast = calls.find((c) => c.method === 'answerCallbackQuery')?.body?.text;
    assert.notEqual(toast, 'Permitido', `dijo: ${toast}`);
  } finally {
    restore();
  }
});

test('"Permitir todo" tampoco activa el auto-approve de un permiso vencido', async () => {
  const { calls, restore } = mockFetch();
  const { autoApprove, T } = makeT();
  try {
    T.askSessions.set('ask-viejo', 's1');
    await handleCallback(T, query('perm:ask-viejo:all'));
    const toast = calls.find((c) => c.method === 'answerCallbackQuery')?.body?.text;
    assert.notEqual(toast, 'Permitidos todos', `dijo: ${toast}`);
    assert.deepEqual(autoApprove, [], 'no puede autorizar toda la sesion por un permiso que ya no existe');
  } finally {
    restore();
  }
});
