// Los tres huecos que quedaron a la vista al aprobar permisos desde Telegram:
//
//  1. vínculo: `notify` llamaba a `link()` en CADA evento (incluidos los parciales
//     de texto), así que el chat saltaba de sesión según cuál emitiera último. Con
//     11 vínculos inversos viejos apuntando al mismo chat, el salto era constante
//     y "no guardaba la sesión activa".
//  2. run paralelo: Telegram corre `runAgent` por su cuenta y no consulta
//     `ctx.runs.isActive()`, así que un turno de la consola y uno de Telegram
//     podían escribir el historial de la misma sesión a la vez.
//  3. vínculos viejos: al revincular no se borraba el `telegram:session:<vieja>`,
//     y un `telegram:chat:<id>` apuntando a una sesión borrada quedaba para
//     siempre (el bot volvía a preguntar el proyecto).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../../core/src/index.js';
import { createApprovalBroker } from '../src/lib/approvals.js';
import { startTelegramChannel } from '../src/lib/channels/telegram.js';
import { run } from '../src/lib/channels/telegram/run.js';

const reply = (data) => ({ ok: true, json: async () => data });

function installFetchMock() {
  const sent = [];
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const method = String(url).split('/').pop();
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (method === 'getUpdates') {
      await new Promise((r) => setTimeout(r, 20));
      return reply({ ok: true, result: [] });
    }
    if (method === 'sendMessage' || method === 'editMessageText') {
      sent.push(body);
      return reply({ ok: true, result: { message_id: sent.length } });
    }
    return reply({ ok: true, result: true });
  };
  return { sent, restore: () => { global.fetch = original; } };
}

function makeCtx(cwd, { runs = null, presence = null } = {}) {
  const store = new Store(':memory:');
  const provider = {
    id: 'fake',
    llamadas: 0,
    async streamChat() {
      this.llamadas++;
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };
  return {
    provider,
    cwd,
    config: { maxRounds: 2, permissions: {}, telegram: {} },
    app: {},
    store,
    runs,
    presence,
    approvals: createApprovalBroker({ timeoutMs: 1000 }),
    effectiveProviderId: () => 'fake',
    effectiveModel: () => 'm',
    effectiveMode: () => 'agent',
    effectiveEffort: () => '',
    effectiveMcpMode: () => 'auto',
    effectiveMcpPinned: () => [],
    effectivePermissions: () => ({}),
    providerSettings: () => ({ baseUrl: 'http://127.0.0.1:1', apiKey: '' }),
    apiKeyFor: () => '',
    customProviderDefs: () => [],
    resolveProvider: () => ({ provider, config: {} }),
    getMcp: async () => null,
    getPlugins: async () => null,
    systemPromptFor: async () => 'sys',
    secretExtra: () => [],
    agentTools: { definitions: [], handles: () => false, execute: async () => '' },
  };
}

function makeT(ctx, cwd) {
  return {
    ctx,
    token: 'x',
    root: cwd,
    log: () => {},
    controllers: new Map(),
    ownSessions: new Set(),
    askSessions: new Map(),
    modelChoices: new Map(),
    projectChoices: new Map(),
    pendingInputs: new Map(),
    authorized: () => true,
    sessionKey: (chatId) => `telegram:chat:${chatId}`,
    reverseKey: (sessionId) => `telegram:session:${sessionId}`,
    run: () => {},
  };
}

const nuevaSesion = (ctx, cwd, title = 'test') =>
  ctx.store.createSession({ title, provider: 'fake', model: 'm', cwd });

test('un turno en curso en la consola frena el turno de Telegram', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  // `runs.isActive` dice que la consola ya tiene un turno en esa sesión.
  const ctx = makeCtx(cwd, { runs: { isActive: () => true, start: () => null, finish: () => {} } });
  const sessionId = nuevaSesion(ctx, cwd);
  ctx.store.setSetting('telegram:chat:7', sessionId);
  const mock = installFetchMock();
  try {
    await run(makeT(ctx, cwd), '7', 'hacé otra cosa');

    assert.equal(ctx.provider.llamadas, 0, 'no puede arrancar un segundo runAgent sobre la misma sesión');
    assert.equal(ctx.store.getMessages(sessionId).length, 0, 'ni escribir historial');
    const aviso = mock.sent.find((m) => /turno en curso/i.test(m.text ?? ''));
    assert.ok(aviso, `tiene que avisar por qué no corre (enviados: ${JSON.stringify(mock.sent.map((m) => m.text))})`);
  } finally {
    mock.restore();
    ctx.store.close();
  }
});

test('si el turno se registra justo antes, Telegram no corre igual (puerta atomica)', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  // `isActive` dijo que no, pero para cuando llega el registro la consola ya arrancó.
  const ctx = makeCtx(cwd, { runs: { isActive: () => false, start: () => null, finish: () => {} } });
  const sessionId = nuevaSesion(ctx, cwd);
  ctx.store.setSetting('telegram:chat:7', sessionId);
  const mock = installFetchMock();
  try {
    await run(makeT(ctx, cwd), '7', 'hacé otra cosa');
    assert.equal(ctx.provider.llamadas, 0, 'no puede correr un segundo turno');
    assert.equal(ctx.store.getMessages(sessionId).length, 0);
    const aviso = mock.sent.find((m) => /turno en curso/i.test(m.text ?? ''));
    assert.ok(aviso, `tiene que avisar (enviados: ${JSON.stringify(mock.sent.map((m) => m.text))})`);
  } finally {
    mock.restore();
    ctx.store.close();
  }
});

test('el turno de Telegram cierra el run que registro', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  let abiertos = 0;
  let cerrados = 0;
  const ctx = makeCtx(cwd, {
    runs: {
      isActive: () => false,
      start: () => {
        abiertos++;
        return { sessionId: 'x' };
      },
      finish: () => {
        cerrados++;
      },
    },
  });
  const sessionId = nuevaSesion(ctx, cwd);
  ctx.store.setSetting('telegram:chat:7', sessionId);
  const mock = installFetchMock();
  try {
    await run(makeT(ctx, cwd), '7', 'hola');
    assert.equal(abiertos, 1, 'registra el turno');
    assert.equal(cerrados, 1, 'y lo cierra: si no, la sesion queda "corriendo" para siempre');
  } finally {
    mock.restore();
    ctx.store.close();
  }
});

test('el vínculo del chat no salta con cada parcial de texto', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  const ctx = makeCtx(cwd, { presence: { ids: () => [] } });
  const a = nuevaSesion(ctx, cwd, 'A');
  const b = nuevaSesion(ctx, cwd, 'B');
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], notify: { enabled: true }, root: cwd, log: () => {} });
  try {
    // El chat está siguiendo la sesión B; la sesión A tiene un vínculo inverso viejo.
    ctx.store.setSetting('telegram:chat:7', b);
    ctx.store.setSetting('telegram:session:' + a, '7');

    // Un parcial de texto de A no puede robar el vínculo.
    channel.notify(a, { type: 'text', data: { full: 'escribiendo…' } });
    assert.equal(ctx.store.getSetting('telegram:chat:7'), b, 'un parcial de texto no cambia a qué sesión responde el chat');

    // Un cierre sí: es lo que invita a "respondé acá para seguir esta sesión".
    channel.notify(a, { type: 'done', data: { content: 'terminé' } });
    assert.equal(ctx.store.getSetting('telegram:chat:7'), a, 'el cierre sí vincula el chat a esa sesión');
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('al revincular el chat no quedan vínculos inversos viejos', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  const presence = { ids: () => [] };
  const ctx = makeCtx(cwd, { presence });
  const a = nuevaSesion(ctx, cwd, 'A');
  const b = nuevaSesion(ctx, cwd, 'B');
  // El proyecto está abierto en la consola: ambas sesiones son destino de aviso.
  presence.ids = () => [b];
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], notify: { enabled: true }, root: cwd, log: () => {} });
  try {
    ctx.store.setSetting('telegram:chat:7', b);
    ctx.store.setSetting('telegram:session:' + b, '7');

    channel.notify(a, { type: 'done', data: { content: 'terminé' } });

    assert.equal(ctx.store.getSetting('telegram:chat:7'), a);
    assert.equal(
      ctx.store.getSetting('telegram:session:' + b),
      null,
      'el vínculo inverso de la sesión anterior tiene que borrarse'
    );
    assert.equal(ctx.store.getSetting('telegram:session:' + a), '7');
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('un vínculo a una sesión borrada se limpia al escribir', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  const ctx = makeCtx(cwd);
  // La sesión ya no existe (borrada desde la consola).
  ctx.store.setSetting('telegram:chat:7', 'sesion-que-ya-no-existe');
  const T = makeT(ctx, cwd);
  const mock = installFetchMock();
  try {
    // Sin sesión activa, `run` deja el mensaje pendiente y pide proyecto.
    await run(T, '7', 'hola');

    assert.equal(ctx.store.getSetting('telegram:chat:7'), null, 'el vínculo muerto no puede quedar guardado');
    const picker = mock.sent.find((m) => /En qué proyecto/.test(m.text ?? ''));
    assert.ok(picker, 'pide proyecto de nuevo (la sesión desapareció)');
  } finally {
    mock.restore();
    ctx.store.close();
  }
});

test('al arrancar el canal se limpian los vínculos de sesiones que ya no existen', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  const ctx = makeCtx(cwd);
  const viva = nuevaSesion(ctx, cwd, 'viva');
  ctx.store.setSetting('telegram:session:' + viva, '7');
  ctx.store.setSetting('telegram:session:borrada-1', '7');
  ctx.store.setSetting('telegram:session:borrada-2', '7');
  ctx.store.setSetting('telegram:chat:7', 'borrada-1');
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], notify: { enabled: true }, root: cwd, log: () => {} });
  try {
    assert.equal(ctx.store.getSetting('telegram:session:borrada-1'), null);
    assert.equal(ctx.store.getSetting('telegram:session:borrada-2'), null);
    assert.equal(ctx.store.getSetting('telegram:session:' + viva), '7', 'la sesión viva conserva su vínculo');
    assert.equal(ctx.store.getSetting('telegram:chat:7'), null, 'el chat apuntaba a una sesión borrada');
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});
