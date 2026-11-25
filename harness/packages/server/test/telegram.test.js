import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../../core/src/index.js';
import { createApprovalBroker } from '../src/lib/approvals.js';
import { startTelegramChannel } from '../src/lib/channels/telegram.js';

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
