import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../../core/src/index.js';
import { createApprovalBroker } from '../src/lib/approvals.js';
import { startTelegramChannel } from '../src/lib/channels/telegram.js';
import { toTelegramHtml } from '../src/lib/channels/telegram/text.js';

const reply = (data) => ({ ok: true, json: async () => data });

function installFetchMock() {
  const sent = [];
  const updates = [];
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const method = String(url).split('/').pop();
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (method === 'getUpdates') {
      const out = updates.splice(0, updates.length);
      if (!out.length) await new Promise((resolve) => setTimeout(resolve, 20));
      return reply({ ok: true, result: out });
    }
    if (method === 'sendMessage' || method === 'editMessageText') {
      sent.push(body);
      return reply({ ok: true, result: { message_id: sent.length } });
    }
    return reply({ ok: true, result: true });
  };
  return { sent, updates, restore: () => { global.fetch = original; } };
}

function makeCtx(cwd) {
  const store = new Store(':memory:');
  const provider = {
    id: 'fake',
    async streamChat(_config, { onEvent }) {
      onEvent?.({ type: 'text', delta: 'listo', full: 'listo' });
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };
  return {
    cwd,
    config: { maxRounds: 2, permissions: {}, telegram: {} },
    app: {},
    store,
    approvals: createApprovalBroker({ timeoutMs: 1000 }),
    effectiveProviderId: () => 'fake',
    effectiveModel: () => 'm',
    effectiveMode: () => 'agent',
    effectiveMcpMode: () => 'auto',
    effectiveMcpPinned: () => [],
    providerSettings: () => ({ baseUrl: 'http://127.0.0.1:1', apiKey: '' }),
    apiKeyFor: () => '',
    customProviderDefs: () => [],
    resolveProvider: () => ({ provider, config: {} }),
    getMcp: async () => null,
    systemPromptFor: async () => 'sys',
    agentTools: { definitions: [], handles: () => false, execute: async () => '' },
  };
}

async function waitFor(fn, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timeout esperando la condición');
}

/** Deja un proyecto ya elegido (sin pasar por el selector). */
function preselect(ctx, cwd, chatId = '7') {
  const sessionId = ctx.store.createSession({ title: 'test', provider: 'fake', model: 'm', cwd });
  ctx.store.setSetting(`telegram:chat:${chatId}`, sessionId);
  return sessionId;
}

test('el canal de Telegram cierra el turno y muestra el panel', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  const ctx = makeCtx(cwd);
  preselect(ctx, cwd);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: 'hola' } });
    await waitFor(() => mock.sent.some((m) => /✓ terminado/.test(m.text ?? '')));
    const completion = mock.sent.find((m) => /✓ terminado/.test(m.text ?? ''));
    assert.match(completion.text, /listo/);
    assert.match(completion.text, /1 ronda/);
    // El cierre dice en qué carpeta corrió: el chat puede apuntar a varias.
    assert.match(completion.text, new RegExp(`\\[${path.basename(cwd)}\\] ✓ terminado`));

    mock.updates.push({ update_id: 2, message: { chat: { id: 7 }, text: '/menu' } });
    await waitFor(() => mock.sent.some((m) => m.text?.startsWith('⚙ Panel')));
    const menu = mock.sent.find((m) => m.text?.startsWith('⚙ Panel'));
    assert.match(menu.text, /proyecto:/);
    const datas = menu.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(datas.includes('mode:plan'));
    assert.ok(datas.includes('menu:models'));
    assert.ok(datas.includes('menu:stop'));
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('sin proyecto elegido, el bot pregunta en qué proyecto trabajar', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  const ctx = makeCtx(cwd);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: 'hola' } });
    await waitFor(() => mock.sent.some((m) => /En qué proyecto/.test(m.text ?? '')));
    const picker = mock.sent.find((m) => /En qué proyecto/.test(m.text ?? ''));
    const datas = picker.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(datas.includes('proj:root'));

    // Al elegir el proyecto corre el mensaje que había quedado pendiente.
    mock.updates.push({
      update_id: 2,
      callback_query: { id: 'cb1', message: { chat: { id: 7 }, message_id: 1 }, data: 'proj:root' },
    });
    await waitFor(() => mock.sent.some((m) => /✓ terminado/.test(m.text ?? '')));
    assert.ok(ctx.store.getSetting('telegram:chat:7'));
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('el turno de Telegram inyecta el resumen de compactación de la sesión', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  const ctx = makeCtx(cwd);
  const sessionId = preselect(ctx, cwd);
  // Estado que deja `/compact`: resumen + cursor, sin el historial viejo.
  ctx.store.addMessage(sessionId, { role: 'assistant', name: 'compact', mode: 'compact', content: '## Estado\nresumen viejo' });
  ctx.store.touchSession(sessionId, { meta: { summary: 'resumen viejo', summaryCursor: 1 } });

  const capturado = [];
  ctx.resolveProvider = () => ({
    provider: {
      id: 'fake',
      async streamChat(_config, opts) {
        capturado.push(opts.messages);
        return { content: 'ok', reasoning: '', toolCalls: [] };
      },
    },
    config: {},
  });

  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: 'hola' } });
    await waitFor(() => mock.sent.some((m) => /✓ terminado/.test(m.text ?? '')));
    const messages = capturado.flat();
    const resumen = messages.find((m) => m.role === 'system' && /Resumen de la conversación anterior/.test(m.content));
    assert.ok(resumen, 'el resumen de compactación tiene que viajar en el prompt');
    assert.match(resumen.content, /resumen viejo/);
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('toTelegramHtml convierte el markdown y escapa lo peligroso', () => {
  assert.equal(toTelegramHtml('**hola**'), '<b>hola</b>');
  assert.equal(toTelegramHtml('usa `npm test`'), 'usa <code>npm test</code>');
  assert.equal(toTelegramHtml('```\nconst a = 1 < 2;\n```'), '<pre>const a = 1 &lt; 2;</pre>');
  // Lo que viene del modelo no puede inyectar etiquetas.
  assert.equal(toTelegramHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  // El markdown adentro de un bloque de codigo no se convierte.
  assert.match(toTelegramHtml('```\n**no** es negrita\n```'), /<pre>\*\*no\*\* es negrita<\/pre>/);
  // Texto sin markdown queda igual (y sin romper el HTML).
  assert.equal(toTelegramHtml('1 < 2 y 3 > 2'), '1 &lt; 2 y 3 &gt; 2');
  assert.equal(toTelegramHtml(''), '');
  assert.equal(toTelegramHtml(null), '');
});

test('un aviso de la consola vincula el chat a esa sesion', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-link-'));
  const ctx = makeCtx(cwd);
  // El chat tiene su propia sesion (la del selector de proyecto).
  const propia = preselect(ctx, cwd);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, {
    token: 'x',
    allowedChatIds: ['7'],
    notify: { enabled: true, done: true },
    log: () => {},
  });
  try {
    // Una sesion de la consola (otra, con su propio historial) y con el proyecto
    // abierto en la consola: es la condicion real para que llegue el aviso.
    const consola = ctx.store.createSession({ title: 'de la consola', provider: 'fake', model: 'm', cwd });
    ctx.store.addMessage(consola, { role: 'user', content: 'trabajá en el readme' });
    ctx.presence = { ids: () => [consola] };

    channel.notify(consola, { type: 'done', data: { content: 'Listo, quedó el **readme**.' } });
    await waitFor(() => mock.sent.length > 0);

    const aviso = mock.sent.find((m) => /Sesión terminada/.test(m.text ?? ''));
    assert.ok(aviso, 'el aviso salió');
    // Lo que fallaba: el chat seguia en su sesion propia.
    assert.equal(ctx.store.getSetting('telegram:chat:7'), consola, 'responder continua la sesion del aviso');
    assert.equal(ctx.store.getSetting(`telegram:session:${consola}`), '7');
    assert.notEqual(ctx.store.getSetting('telegram:chat:7'), propia);
    // El markdown ya no viaja crudo y el aviso dice que se puede responder.
    assert.match(aviso.text, /<b>readme<\/b>/);
    assert.equal(aviso.parse_mode, 'HTML');
    assert.match(aviso.text, /Respondé acá/);
  } finally {
    channel.stop();
    mock.restore();
  }
});

test('si Telegram rechaza el HTML el aviso se reenvia sin formato', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-html-'));
  const ctx = makeCtx(cwd);
  preselect(ctx, cwd);
  const sent = [];
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const method = String(url).split('/').pop();
    if (method === 'getUpdates') {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { ok: true, json: async () => ({ ok: true, result: [] }) };
    }
    if (method === 'sendMessage') {
      const body = JSON.parse(opts.body);
      // Rechaza como Telegram cuando el HTML no le gusta.
      if (body.parse_mode) return { ok: true, json: async () => ({ ok: false, description: 'Bad Request: can\'t parse entities' }) };
      sent.push(body);
      return { ok: true, json: async () => ({ ok: true, result: { message_id: 1 } }) };
    }
    return { ok: true, json: async () => ({ ok: true, result: true }) };
  };

  const channel = startTelegramChannel(ctx, {
    token: 'x',
    allowedChatIds: ['7'],
    notify: { enabled: true, done: true },
    log: () => {},
  });
  try {
    const consola = ctx.store.createSession({ title: 'consola', provider: 'fake', model: 'm', cwd });
    ctx.presence = { ids: () => [consola] };
    channel.notify(consola, { type: 'done', data: { content: 'con **negrita**' } });
    await waitFor(() => sent.length > 0);
    assert.equal(sent.length, 1, 'se reenvia una sola vez, sin formato');
    assert.equal(sent[0].parse_mode, undefined);
    assert.match(sent[0].text, /con negrita/, 'el texto llega legible, sin etiquetas');
    assert.doesNotMatch(sent[0].text, /<b>/);
  } finally {
    channel.stop();
    global.fetch = original;
  }
});

test('lo que se escribe por Telegram queda marcado como telegram', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-origen-'));
  const ctx = makeCtx(cwd);
  const sessionId = preselect(ctx, cwd);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: 'hola' } });
    await waitFor(() => mock.sent.some((m) => /✓ terminado/.test(m.text ?? '')));

    const messages = ctx.store.getMessages(sessionId);
    const delUsuario = messages.find((m) => m.role === 'user');
    const respuesta = messages.find((m) => m.role === 'assistant');
    assert.ok(delUsuario, 'se guardo el mensaje del usuario');
    assert.equal(delUsuario.channel, 'telegram', 'el mensaje del usuario dice de donde vino');
    assert.equal(respuesta.channel, 'telegram', 'la respuesta tambien');
  } finally {
    channel.stop();
    mock.restore();
  }
});
